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
| `crawler/stores.mjs` | Where to buy: licensed dispensaries (OCM open data), geocoded with the US Census batch geocoder, linked to brands found on each brand's own where-to-buy page |
| `site/data/stores.json` | Dispensary locations and the brands each one carries, rebuilt nightly |
| `crawler/geocache.json` | Geocoded addresses, so each address is looked up once |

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

## Where to buy

The **Where to buy** tab maps every licensed NY dispensary and sorts them by distance from the
visitor (browser location, or a typed ZIP/town looked up with OpenStreetMap Nominatim). Map tiles
are OpenStreetMap via Leaflet, so no API keys are needed.

Brand links come from brands' own "where to buy" / store locator pages. The crawler opens each
brand website from the licensee directory (robots.txt-aware, weekly re-check, `MAX_BRANDS` per night),
follows its where-to-buy link, and matches the stores listed there to licensed dispensaries by
street address, or by a distinctive store name in the same city. A link means the store stocks the
brand, not that a given batch is on the shelf.

Later: live menu data from Dutchie, Jane, Leafly or Weedmaps would show product-level stock.
Each of those needs a partner/API agreement before we use its data.

## Running locally

```sh
npm install
npx playwright install chromium
npm test
npm run stores           # dispensary map data (SKIP_BRANDS=1 for locations only)
npm run crawl            # ONLY_SOURCE="Brand name" to crawl one brand
DUMP_TEXT=1 npm run crawl  # also save each COA's text for parser debugging
cd site && python3 -m http.server   # then open http://localhost:8000
```
