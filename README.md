# Link2004tw.github.io

Public project demo pages for Fady Sidhom. Plain static HTML/CSS/JS, deployed to
GitHub Pages by `.github/workflows/pages.yml`.

## Layout

```
index.html                    landing page (list of live demos)
assets/                       shared base.css, site.css, brand files
projects/<slug>/              one self-contained demo per project
  index.html                  write-up + demo markup
  demo.css                    page styles
  demo.js                     interactive demo
scripts/check-links.mjs       local link + private-field check (runs in CI)
```

## Add a project page

1. Create `projects/<slug>/index.html`, `demo.css`, `demo.js` (copy the
   FreeRTOS page as the reference).
2. Link it from `index.html`.
3. Keep the demo honest: label browser simulations/re-implementations as such,
   and only show numbers that come from the project's published note or repo.
4. Run `node scripts/check-links.mjs` before committing.

## Local preview

Open `index.html` directly, or serve the folder:

```bash
python3 -m http.server 8080
# http://localhost:8080/
```

## Content rules

- Only published vault notes (`publish: true`), public repo content and public
  media go here. No phone numbers or private fields.
- `scripts/check-links.mjs` rejects phone-number, national-ID and private-key
  patterns (plus any literals passed at run time via `FORBIDDEN_FIELDS`) —
  never commit a literal private value.
- Brand palette: background `#0B0F1E`, gradient `#7C5CFF` → `#3B82F6`.
- No backend, no cookies, no third-party tracking; uploads stay in the browser.
