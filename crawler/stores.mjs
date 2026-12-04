// Where-to-buy data: licensed NY dispensaries on a map, linked to the brands they carry.
// 1. Downloads retail licenses from the state's "Current OCM Licenses" open data (data.ny.gov, jskf-tt3q).
// 2. Geocodes each street address with the free US Census batch geocoder (cached in crawler/geocache.json).
// 3. Visits brand websites (from site/data/companies.json), finds their "where to buy" / store
//    locator page, and matches the dispensaries listed there to licensed stores by address or name.
// Writes site/data/stores.json. Brand pages are re-checked at most once a week (RECHECK_DAYS).
import fs from 'node:fs/promises';
import path from 'node:path';
import { robotsAllows } from './crawl.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = process.env.STORES_OUT || path.join(ROOT, 'site/data/stores.json');
const COMPANIES = path.join(ROOT, 'site/data/companies.json');
const PRODUCTS = path.join(ROOT, 'site/data/products.json');
const GEOCACHE = path.join(ROOT, 'crawler/geocache.json');
const API = 'https://data.ny.gov/resource/jskf-tt3q.json?$limit=50000';
const CENSUS = 'https://geocoding.geo.census.gov/geocoder/locations/addressbatch';
const UA = 'GoldLeafStandardBot/0.1 (+https://github.com/astahl1/goldleaf; collects public cannabis COAs)';
const RECHECK_DAYS = +(process.env.RECHECK_DAYS || 7);
const RETRY_GEOCODE_DAYS = 14;
const MAX_BRANDS = +(process.env.MAX_BRANDS || 80);
const CONCURRENCY = +(process.env.STORE_CONCURRENCY || 4);
const MAX_STORE_SITES = +(process.env.MAX_STORE_SITES || 150);
const DELIVERY_RECHECK_DAYS = +(process.env.DELIVERY_RECHECK_DAYS || 14);

const readJson = async (f, d) => { try { return JSON.parse(await fs.readFile(f, 'utf8')) } catch { return d } };
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- which licenses are storefronts ----------
export function isRetail(x) {
  const code = clean(x.license_type_code), type = clean(x.license_type);
  if (/RETL|RAD|ROD|DISP/i.test(code) || /dispens|retail/i.test(type)) return true;
  // microbusinesses may sell from their own storefront
  return /MICR/i.test(code) && (x.retail_activities_sales_with === '1' || x.retail_activities_sales_no === '1');
}

// ---------- delivery ----------
// The license data may carry a delivery flag (field names vary by release); use it when present.
export function stateDelivery(x) {
  for (const [k, v] of Object.entries(x || {})) if (/deliver/i.test(k) && /^(1|y|yes|true)$/i.test(clean(v))) return true;
  return false;
}
// Does a dispensary's own website say it delivers? 'yes', 'no' (says it doesn't, or "coming soon"), or null (doesn't say).
const DELIVERY_NO = /\b(no delivery|(do not|don'?t|does not|doesn'?t) (currently )?(offer )?deliver(y|ies)?|delivery (is )?(not|un)available|not (currently )?(offering|available for) delivery|delivery (is )?coming soon|coming soon:? delivery|pick ?-?up only|in-?store (purchases? |pick ?-?up )?only)\b/i;
const DELIVERY_YES = /\b(we deliver|now delivering|delivering (to|in|across|throughout|now)|free delivery|same[- ]day delivery|delivery (is )?(now )?available|delivery (service|services|hours|zones?|areas?|radius|minimum|fee|orders?|menu|options?)|order (online )?for (delivery|pick ?-?up or delivery)|(pick ?-?up|pickup|in-?store) (&|and|or|\/) delivery|delivery (&|and|or|\/) (pick ?-?up|pickup|curbside)|get it delivered|delivered (to your door|right to you)|schedule (a |your )?delivery|cannabis delivery|weed delivery|dispensary delivery)\b/i;
export function deliveryFromText(text) {
  const t = clean(text);
  if (DELIVERY_NO.test(t)) return 'no';
  if (DELIVERY_YES.test(t)) return 'yes';
  return null;
}
// a link on the store's own site whose label or path is about delivery
export function findDeliveryLink(links, base) {
  const host = new URL(base).host;
  for (const { href, text } of links) {
    let u; try { u = new URL(href, base) } catch { continue }
    if (!/^https?:/.test(u.protocol) || u.host !== host) continue;
    if (/\bdeliver(y|ies)\b/i.test(clean(text)) || /deliver(y|ies)/i.test(u.pathname)) return u.href;
  }
  return null;
}
export const siteUrl = w => { w = clean(w); if (!w || /\s/.test(w) || !/\./.test(w)) return ''; try { return new URL(/^https?:\/\//i.test(w) ? w : 'https://' + w).href } catch { return '' } };

// ---------- address normalisation ----------
const SUFFIX = { street: 'st', st: 'st', avenue: 'ave', ave: 'ave', av: 'ave', road: 'rd', rd: 'rd', boulevard: 'blvd', blvd: 'blvd', drive: 'dr', dr: 'dr',
  place: 'pl', pl: 'pl', lane: 'ln', ln: 'ln', court: 'ct', ct: 'ct', highway: 'hwy', hwy: 'hwy', parkway: 'pkwy', pkwy: 'pkwy', turnpike: 'tpke', tpke: 'tpke',
  route: 'rte', rte: 'rte', rt: 'rte', terrace: 'ter', ter: 'ter', square: 'sq', sq: 'sq', plaza: 'plz', plz: 'plz', way: 'way', circle: 'cir', cir: 'cir' };
const DIR = { north: 'n', south: 's', east: 'e', west: 'w', n: 'n', s: 's', e: 'e', w: 'w' };
const ORD = { first: '1st', second: '2nd', third: '3rd', fourth: '4th', fifth: '5th', sixth: '6th', seventh: '7th', eighth: '8th', ninth: '9th', tenth: '10th' };
// "1027 6th Avenue, Suite 2" -> "1027 6th ave"
export function addressKey(s) {
  const t = clean(s).toLowerCase().replace(/[.,#]/g, ' ').replace(/\b(suite|ste|unit|apt|fl|floor|store|bldg|building)\b.*$/, '').split(/\s+/).filter(Boolean);
  if (!/^\d+[a-z]?(-\d+)?$/.test(t[0] || '')) return '';
  return t.map(w => SUFFIX[w] || DIR[w] || ORD[w] || w).join(' ');
}
const GENERIC = new Set(['the', 'llc', 'inc', 'corp', 'co', 'company', 'ny', 'nyc', 'new', 'york', 'cannabis', 'dispensary', 'dispensaries', 'shop', 'store', 'and', 'of', 'dba', 'ltd', 'group', 'holdings', 'enterprises', 'adult', 'use', 'retail', 'collective']);
// distinctive words of a store name; empty when the name is too generic to match safely
export function nameKey(s) {
  const w = clean(s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(x => x && !GENERIC.has(x));
  const k = w.join(' ');
  return k.length >= 6 && (w.length >= 2 || k.length >= 8) ? k : '';
}
const textKey = s => ' ' + clean(s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ') + ' ';

// Find which licensed stores a where-to-buy page mentions. Address matches are preferred;
// a name match counts only when the name is distinctive and (when given) the city also appears.
export function matchStores(pageText, stores) {
  const flat = textKey(pageText);
  const addrText = ' ' + clean(pageText).toLowerCase().replace(/[.,#]/g, ' ').split(/\s+/).map(w => SUFFIX[w] || DIR[w] || ORD[w] || w).join(' ') + ' ';
  const hits = new Map();
  for (const s of stores) {
    if (s.addressKey && addrText.includes(' ' + s.addressKey + ' ')) { hits.set(s.license, 'address'); continue }
    for (const n of [s.name, s.entity]) {
      const k = nameKey(n.replace(/\b(llc|inc|corp)\b\.?/gi, ''));
      if (k && flat.includes(' ' + k + ' ') && (!s.city || flat.includes(' ' + s.city.toLowerCase() + ' ') || k.length >= 14)) { hits.set(s.license, 'name'); break }
    }
  }
  return hits;
}

// ---------- geocoding (US Census batch, free, no key) ----------
export function parseCensusCsv(csv) {
  const out = new Map();
  for (const line of csv.split(/\r?\n/)) {
    const f = [...line.matchAll(/"([^"]*)"/g)].map(m => m[1]);
    if (f.length < 3) continue;
    const [id, , match, , matched, coords] = f;
    if (match === 'Match' && coords) { const [lng, lat] = coords.split(',').map(Number); if (isFinite(lat) && isFinite(lng)) out.set(id, { lat: +lat.toFixed(6), lng: +lng.toFixed(6), matched }) }
    else out.set(id, null);
  }
  return out;
}
const csvCell = s => '"' + clean(s).replace(/"/g, "'") + '"';
async function censusBatch(rows) {
  const body = new FormData();
  body.append('addressFile', new Blob([rows.map(r => [r.id, r.street, r.city, 'NY', r.zip].map(csvCell).join(',')).join('\n')], { type: 'text/csv' }), 'addresses.csv');
  body.append('benchmark', 'Public_AR_Current');
  const r = await fetch(CENSUS, { method: 'POST', body, headers: { 'user-agent': UA } });
  if (!r.ok) throw new Error('Census geocoder HTTP ' + r.status);
  return parseCensusCsv(await r.text());
}
async function geocodeAll(stores) {
  const cache = await readJson(GEOCACHE, {});
  const key = s => [s.address, s.city, s.zip].join('|').toLowerCase();
  const todo = stores.filter(s => { const c = cache[key(s)]; return s.address && (!c || (!c.lat && Date.now() - Date.parse(c.at) > RETRY_GEOCODE_DAYS * 864e5)) });
  console.log(`geocoding ${todo.length} new addresses (${stores.length - todo.length} cached)`);
  for (let i = 0; i < todo.length; i += 1000) {
    const chunk = todo.slice(i, i + 1000).map((s, j) => ({ id: String(j), street: s.address, city: s.city, zip: s.zip, s }));
    try {
      const res = await censusBatch(chunk);
      for (const c of chunk) { const g = res.get(c.id); cache[key(c.s)] = g ? { ...g, at: new Date().toISOString() } : { at: new Date().toISOString() } }
    } catch (e) { console.warn('  geocoder failed:', e.message); break }
  }
  await fs.writeFile(GEOCACHE, JSON.stringify(cache, null, 0));
  for (const s of stores) { const c = cache[key(s)]; if (c?.lat) { s.lat = c.lat; s.lng = c.lng } }
}

// ---------- brand where-to-buy pages ----------
const WTB_TEXT = /\b(where to (buy|find|shop)|find (us|a store|a dispensary|our products|near you|it near)|store locator|stockists?|retailers|retail partners|our (dispensaries|partners|retailers)|dispensary (locator|partners|finder)|shop near|locations)\b/i;
const WTB_HREF = /(where-?to-?(buy|find|shop)|find-?(us|a-?store|a-?dispensary|near)|store-?locator|stockists?|retailers|dispensar(y|ies)|locations|locator)/i;
const WTB_COMMON = ['/where-to-buy', '/find-us', '/store-locator', '/dispensaries', '/locations', '/stockists', '/retailers', '/find-a-dispensary'];
export function findWtbLink(links, base) {
  let best = null;
  for (const { href, text } of links) {
    let u; try { u = new URL(href, base) } catch { continue }
    if (!/^https?:/.test(u.protocol) || u.href.split('#')[0] === base.split('#')[0]) continue;
    let score = 0;
    if (WTB_TEXT.test(text)) score += 2;
    if (WTB_HREF.test(u.pathname)) score += 2;
    if (u.host === new URL(base).host) score += 1;
    if (/blog|news|article|careers|jobs|wholesale|apply|become/i.test(u.href + ' ' + text)) score -= 3;
    if (score >= 3 && (!best || score > best.score)) best = { href: u.href, text: clean(text).slice(0, 80), score };
  }
  return best;
}

const robots = new Map();
async function allowed(url) {
  const o = new URL(url).origin;
  if (!robots.has(o)) {
    let txt = '';
    try { const r = await fetch(o + '/robots.txt', { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(10000) }); if (r.ok) txt = await r.text(); if (r.status >= 500) txt = 'User-agent: *\nDisallow: /' } catch {}
    robots.set(o, txt.length > 200000 ? '' : txt);
  }
  return robotsAllows(robots.get(o), url);
}

async function pageText(page) {
  // click through a simple "Are you 21?" gate if there is one
  try {
    const b = page.locator('button, a, [role=button], input[type=button], input[type=submit]').filter({ hasText: /^\s*(yes|i am 21|i'?m 21|i am over 21|i'?m over 21|21\+|enter|yes,? i am|i am of legal age)/i }).first();
    if (await b.count()) { await b.click({ timeout: 3000 }); await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {}) }
  } catch {}
  let text = '';
  for (const f of page.frames()) { try { text += '\n' + await f.evaluate(() => document.body ? document.body.innerText : '') } catch {} }
  return text.slice(0, 1_500_000);
}
async function links(page) {
  return page.evaluate(() => [...document.querySelectorAll('a[href]')].map(a => ({ href: a.href, text: (a.textContent || '') + ' ' + (a.getAttribute('aria-label') || '') })));
}

async function checkBrand(ctx, brand, stores) {
  const out = { brand: brand.name, license: brand.license, website: brand.website, page: '', checkedAt: new Date().toISOString(), status: 'not-found', stores: [] };
  const page = await ctx.newPage();
  try {
    if (!(await allowed(brand.website))) { out.status = 'robots-disallowed'; return out }
    await page.goto(brand.website, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => page.waitForLoadState('domcontentloaded'));
    await pageText(page);
    let hit = findWtbLink(await links(page), page.url());
    const candidates = hit ? [hit.href] : WTB_COMMON.map(p => new URL(p, page.url()).href);
    for (const url of candidates) {
      if (!(await allowed(url))) continue;
      await sleep(2000);
      const r = await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => null);
      if (!r || !r.ok() || new URL(page.url()).pathname === '/') continue;
      await page.waitForTimeout(2500); // store-locator widgets often fill in after load
      const text = await pageText(page);
      const found = matchStores(text, stores);
      if (found.size || hit) { out.page = page.url(); out.status = 'ok'; out.stores = [...found].map(([license, how]) => ({ license, how })); break }
    }
  } catch (e) { out.status = /timeout/i.test(e.message) ? 'timeout' : 'error' }
  finally { await page.close().catch(() => {}) }
  return out;
}

async function checkDelivery(ctx, store) {
  const url = siteUrl(store.website);
  const out = { status: 'unknown', page: '', seen: new Date().toISOString().slice(0, 10), via: 'website' };
  const page = await ctx.newPage();
  try {
    if (!(await allowed(url))) { out.note = 'robots-disallowed'; return out }
    await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => page.waitForLoadState('domcontentloaded'));
    const home = await pageText(page);
    let v = deliveryFromText(home);
    if (v) { out.status = v; out.page = page.url(); return out }
    const link = findDeliveryLink(await links(page), page.url());
    if (link && (await allowed(link))) {
      await sleep(1500);
      const r = await page.goto(link, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => null);
      const t = r && r.ok() ? await pageText(page) : '';
      v = deliveryFromText(t);
      // a "Delivery" page on the store's own site counts as advertising it unless the page says otherwise
      out.status = v || (r && r.ok() ? 'yes' : 'unknown'); if (out.status !== 'unknown') out.page = page.url();
    }
  } catch (e) { out.note = /timeout/i.test(e.message) ? 'timeout' : 'error' }
  finally { await page.close().catch(() => {}) }
  return out;
}

async function main() {
  const r = await fetch(API, { headers: { 'user-agent': UA } });
  if (!r.ok) throw new Error('license data download failed: HTTP ' + r.status);
  const rows = await r.json();
  const stores = rows
    .filter(x => /active/i.test(x.license_status || '') && !/inactive/i.test(x.license_status || '') && isRetail(x))
    .map(x => ({
      license: clean(x.license_number), name: clean(x.dba) || clean(x.entity_name), entity: clean(x.entity_name),
      type: clean(x.license_type), address: clean([x.address_line_1, x.address_line_2].filter(Boolean).join(', ')),
      city: clean(x.city), zip: clean(x.zip_code).slice(0, 5), county: clean(x.county), region: clean(x.region),
      operational: clean(x.operational_status), opened: clean(x.retail_date_opened_to_public).slice(0, 10),
      hours: clean(x.hours_of_operation), website: clean(x.business_website), stateDelivery: stateDelivery(x),
    }))
    .filter(s => s.license);
  for (const s of stores) s.addressKey = addressKey(s.address);
  console.log(`${rows.length} license rows, ${stores.length} active storefront licenses, ${stores.filter(s => s.operational && !/^non/i.test(s.operational)).length} operational`);
  await geocodeAll(stores);

  // brand where-to-buy pages
  const prev = await readJson(OUT, {});
  const prevBrands = Object.fromEntries((prev.brands || []).map(b => [b.license, b]));
  const companies = await readJson(COMPANIES, []);
  const products = await readJson(PRODUCTS, []);
  const withProducts = new Set(products.map(p => p.licensee).filter(Boolean));
  const storeLic = new Set(stores.map(s => s.license));
  const brands = companies.filter(c => c.website && c.siteStatus === 'ok' && !storeLic.has(c.license));
  const seenSite = new Set();
  const uniq = brands.filter(b => !seenSite.has(b.website) && seenSite.add(b.website));
  const stale = b => { const p = prevBrands[b.license]; return !p || Date.now() - Date.parse(p.checkedAt) > RECHECK_DAYS * 864e5 };
  const todo = uniq.filter(stale).sort((a, b) => withProducts.has(b.license) - withProducts.has(a.license)).slice(0, MAX_BRANDS);
  console.log(`${uniq.length} brand websites, checking ${todo.length} for where-to-buy pages`);
  const results = new Map();
  if (todo.length && !process.env.SKIP_BRANDS) {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    const ctx = await browser.newContext({ userAgent: UA });
    let i = 0;
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (i < todo.length) { const b = todo[i++]; const res = await checkBrand(ctx, b, stores); results.set(b.license, res); console.log(`  ${b.name}: ${res.status}${res.page ? ' ' + res.page : ''} · ${res.stores.length} stores`) }
    }));
    await browser.close();
  }
  // dispensary delivery: the state's flag when present, else what the store's own website says
  const prevDel = Object.fromEntries((prev.stores || []).filter(s => s.delivery?.via === 'website').map(s => [s.license, s.delivery]));
  const delStale = s => { const p = prevDel[s.license]; return !p || Date.now() - Date.parse(p.seen) > DELIVERY_RECHECK_DAYS * 864e5 };
  const isOpenStore = s => s.operational && !/^non/i.test(s.operational);
  const delTodo = stores.filter(s => !s.stateDelivery && siteUrl(s.website) && delStale(s))
    .sort((a, b) => isOpenStore(b) - isOpenStore(a) || !!prevDel[a.license] - !!prevDel[b.license]).slice(0, MAX_STORE_SITES);
  console.log(`${stores.filter(s => siteUrl(s.website)).length} dispensary websites, checking ${delTodo.length} for delivery`);
  const delRes = new Map();
  if (delTodo.length && !process.env.SKIP_DELIVERY) {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    const ctx = await browser.newContext({ userAgent: UA });
    let i = 0;
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (i < delTodo.length) { const s = delTodo[i++]; const res = await checkDelivery(ctx, s); delRes.set(s.license, res); console.log(`  ${s.name}: delivery ${res.status}${res.note ? ' (' + res.note + ')' : ''}`) }
    }));
    await browser.close();
  }
  const deliveryOf = s => s.stateDelivery ? { status: 'yes', page: '', seen: new Date().toISOString().slice(0, 10), via: 'state' }
    : delRes.get(s.license) || prevDel[s.license] || { status: 'unknown', via: siteUrl(s.website) ? 'website' : 'none' };
  for (const s of stores) s.delivery = deliveryOf(s);

  const brandRows = uniq.map(b => results.get(b.license) || prevBrands[b.license]).filter(Boolean);
  const byStore = {};
  for (const b of brandRows) for (const m of b.stores || []) (byStore[m.license] ||= []).push({ brand: b.brand, license: b.license, page: b.page, how: m.how, seen: b.checkedAt.slice(0, 10) });
  const outStores = stores.map(({ addressKey: _, stateDelivery: __, ...s }) => ({ ...s, brands: byStore[s.license] || [] })).sort((a, b) => a.name.localeCompare(b.name));
  await fs.writeFile(OUT, JSON.stringify({ updated: new Date().toISOString(), stores: outStores, brands: brandRows }));
  console.log(`${outStores.length} stores, ${outStores.filter(s => s.lat).length} on the map, ${brandRows.filter(b => b.stores?.length).length} brands linked to ${Object.keys(byStore).length} stores, ${outStores.filter(s => s.delivery?.status === 'yes').length} advertise delivery`);
}
if (process.argv[1] && process.argv[1].endsWith('stores.mjs')) main().catch(e => { console.error(e); process.exit(1) });
