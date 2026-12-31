// Verifies that local href/src links resolve, and blocks private fields.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, dirname, resolve, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['.git', '.github', 'node_modules', 'scripts']);
const FORBIDDEN = ['REDACTED'];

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
  if (!['.html', '.css', '.js', '.json', '.md'].includes(extname(file))) continue;
  const text = await readFile(file, 'utf8');
  for (const secret of FORBIDDEN) {
    if (text.includes(secret)) errors.push(relative(root, file) + ': contains a forbidden private field');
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
