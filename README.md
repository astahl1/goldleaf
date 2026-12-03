# Gold Leaf Standard

A library of New York cannabis products and their lab certificates of analysis (COAs).
It checks whether a product's terpene profile matches the strain it is sold as, and lets
people report how a product affected wellness concerns (stress, anxiety, insomnia,
appetite, pain, nausea, mood, glaucoma-related pressure). Reports are self-reported
experiences, not medical advice.

## Layout

| Path | What it is |
| --- | --- |
| `site/` | The website (static, served by GitHub Pages) |
| `site/data/products.json` | The product library, rebuilt by the crawler |
| `site/local-store.js` | Data layer. Reports are kept in the browser until a shared database is connected |
| `crawler/crawl.mjs` | Crawler: brand COA pages → lab COA viewers/PDFs → product records |
| `crawler/coa-parser.cjs` | Reads terpenes, cannabinoids and package IDs from COA text (used by site and crawler) |
| `crawler/sources.json` | Brand COA pages to crawl |

## Adding a brand

Add an entry to `crawler/sources.json`:

```json
{ "brand": "Brand name", "license": "OCM-…", "url": "https://brand.example/coa/" }
```

Optional `linkPattern` is a regex for which links on that page are COAs.

## How the crawler behaves

- Checks each host's `robots.txt` before fetching and skips anything disallowed.
- One request at a time per host, 4 seconds apart (`CRAWL_DELAY_MS`), with an identifying user agent.
- Uses a headless browser because lab viewers (Confident LIMS, LabWare) render results with JavaScript.
- Skips COAs it has already read successfully (`crawler/cache.json`).
- Runs nightly via GitHub Actions, commits the updated library and redeploys the site.

## Running locally

```sh
npm install
npx playwright install chromium
npm test
npm run crawl            # ONLY_SOURCE="Brand name" to crawl one brand
DUMP_TEXT=1 npm run crawl  # also save each COA's text for parser debugging
cd site && python3 -m http.server   # then open http://localhost:8000
```
