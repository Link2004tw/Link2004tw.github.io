// Verifies that local href/src links resolve, and blocks private fields.
// Private values are never stored in this public repo: detection uses patterns,
// plus optional extra literals supplied at run time via FORBIDDEN_FIELDS.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, dirname, resolve, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['.git', '.github', 'node_modules', '_site', '.next']);
const TEXT_EXT = new Set(['.html', '.css', '.js', '.mjs', '.json', '.md', '.yml', '.yaml']);
const FORBIDDEN_PATTERNS = [
  { name: 'phone number', re: /(?<!\d)(?:\+?20|0)1[0125][ -]?\d{4}[ -]?\d{4}(?!\d)/g },
  { name: 'national ID', re: /(?<!\d)\d{14}(?!\d)/g },
  { name: 'private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
];
const extraForbidden = (process.env.FORBIDDEN_FIELDS || '')
  .split(',').map((s) => s.trim()).filter(Boolean);

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full));
    else out.push(full);
  }
  return out;
}

const errors = [];
const files = await walk(root);

for (const file of files) {
  if (!TEXT_EXT.has(extname(file))) continue;
  const text = await readFile(file, 'utf8');
  for (const { name, re } of FORBIDDEN_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(text)) {
      errors.push(relative(root, file) + ': contains a forbidden field (' + name + ')');
    }
  }
  for (const value of extraForbidden) {
    if (text.includes(value)) {
      errors.push(relative(root, file) + ': contains a forbidden field (FORBIDDEN_FIELDS)');
    }
  }
}

const htmlFiles = files.filter((f) => f.endsWith('.html'));
for (const file of htmlFiles) {
  const text = await readFile(file, 'utf8');
  const attrs = [...text.matchAll(/(?:href|src)\s*=\s*"([^"]+)"/g)];
  for (const [, raw] of attrs) {
    const value = raw.trim();
    if (!value || value.startsWith('#') || value.startsWith('http:') ||
        value.startsWith('https:') || value.startsWith('mailto:') ||
        value.startsWith('data:') || value.startsWith('//')) continue;
    const clean = value.split('#')[0].split('?')[0];
    if (!clean) continue;
    const target = resolve(dirname(file), decodeURIComponent(clean));
    try {
      const info = await stat(target);
      if (info.isDirectory()) {
        const index = join(target, 'index.html');
        await stat(index);
      }
    } catch {
      errors.push(relative(root, file) + ': broken link "' + value + '"');
    }
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log('checked ' + htmlFiles.length + ' html files — all local links resolve, no forbidden fields');
