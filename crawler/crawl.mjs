// Gold Leaf COA crawler.
// Starts from brand COA index pages (sources.json), follows each COA link to the
// lab's viewer or PDF, reads the terpene panel, and writes site/data/products.json.
// Polite by design: obeys robots.txt, one request at a time per host, delay between hits,
// identifies itself, and caches what it has already read.
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { linesFromItems, parseCOA, lineageFrom } = require('./coa-parser.cjs');
const PARSER_V = 2;                                        // bump to re-read older products a few at a time
let refreshLeft = +(process.env.REFRESH_BUDGET || 150);

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = process.env.OUT || path.join(ROOT, 'site/data/products.json');
const CACHE = process.env.CACHE || path.join(ROOT, 'crawler/cache.json');
const UA = 'GoldLeafStandardBot/0.1 (+https://github.com/astahl1/goldleaf; collects public cannabis COAs)';
const DELAY_MS = +(process.env.CRAWL_DELAY_MS || 4000);
const MAX_PER_SOURCE = +(process.env.MAX_PER_SOURCE || 200);
const ONLY = process.env.ONLY_SOURCE || '';
let imgBudget = +(process.env.IMAGE_BACKFILL || 300);
let debugLeft = +(process.env.DEBUG_PAGES || 0); const debugged = new Set();

const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const readJson = async (f, d) => { try { return JSON.parse(await fs.readFile(f, 'utf8')) } catch { return d } };

// ---------- robots.txt ----------
const robotsCache = new Map();
export function robotsAllows(txt, url, agent = 'GoldLeafStandardBot') {
  const p = new URL(url); const target = p.pathname + p.search;
  const groups = []; let cur = null;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(); if (!line) continue;
    const [k, ...rest] = line.split(':'); const v = rest.join(':').trim(); const key = k.trim().toLowerCase();
    if (key === 'user-agent') { if (!cur || cur.rules.length) { cur = { agents: [], rules: [] }; groups.push(cur) } cur.agents.push(v.toLowerCase()) }
    else if ((key === 'allow' || key === 'disallow') && cur) cur.rules.push({ allow: key === 'allow', path: v });
  }
  const mine = groups.filter(g => g.agents.some(a => a !== '*' && agent.toLowerCase().includes(a)));
  const rules = (mine.length ? mine : groups.filter(g => g.agents.includes('*'))).flatMap(g => g.rules);
  let best = null;
  for (const r of rules) {
    if (!r.path) continue;
    const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    if (re.test(target) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return !best || best.allow;
}
async function allowed(url) {
  const origin = new URL(url).origin;
  if (!robotsCache.has(origin)) {
    let txt = '';
    try { const r = await fetch(origin + '/robots.txt', { headers: { 'user-agent': UA }, redirect: 'follow' }); if (r.ok && /text\/plain/.test(r.headers.get('content-type') || '')) txt = await r.text() } catch {}
    robotsCache.set(origin, txt);
  }
  return robotsAllows(robotsCache.get(origin), url);
}
const lastHit = new Map();
async function polite(url) { const h = new URL(url).host; const w = (lastHit.get(h) || 0) + DELAY_MS - Date.now(); if (w > 0) await sleep(w); lastHit.set(h, Date.now()) }

// ---------- discovery: brand COA index page -> [{name, code, category, url}] ----------
async function discover(page, src) {
  await polite(src.url);
  await page.goto(src.url, { waitUntil: 'networkidle', timeout: 60000 });
  return page.evaluate(({ linkPattern }) => {
    const re = new RegExp(linkPattern || 'confidentlims|labware\\.cloud|\\.pdf($|\\?)|coa|certificate', 'i');
    const seen = new Set(), out = [];
    for (const a of document.querySelectorAll('a[href]')) {
      const href = a.href; if (!re.test(href) || seen.has(href) || href === location.href) continue;
      if (!linkPattern && !/confidentlims|labware|\.pdf/i.test(href) && !/certificate|coa/i.test(a.textContent)) continue;
      seen.add(href);
      // product label: nearest preceding heading or the card's text
      let el = a, label = '';
      for (let i = 0; i < 6 && el && !label; i++) {
        el = el.parentElement; if (!el) break;
        const h = el.querySelector('h1,h2,h3,h4,h5,h6,strong,.title');
        if (h && h.textContent.trim() && !/view certificate/i.test(h.textContent)) label = h.textContent.trim();
      }
      if (!label) label = a.textContent.trim();
      const [name, code] = label.split('|').map(s => s.trim());
      // product photo: an image in the same card as this COA link (and no other COA link)
      let image = '';
      let card = a;
      for (let i = 0; i < 6 && card.parentElement; i++) {
        card = card.parentElement;
        const links = [...card.querySelectorAll('a[href]')].filter(x => re.test(x.href) && x.href !== href);
        if (links.length) break;
        const img = [...card.querySelectorAll('img')].find(im => {
          const src = im.currentSrc || im.src || im.getAttribute('data-src') || '';
          const w = im.naturalWidth || +im.getAttribute('width') || 0;
          return src && !/logo|icon|avatar|placeholder|spacer|badge|\.svg/i.test(src + ' ' + im.alt + ' ' + im.className) && (w === 0 || w >= 80);
        });
        if (img) { image = img.currentSrc || img.src || new URL(img.getAttribute('data-src'), location.href).href; break }
      }
      out.push({ name, code: code || '', url: href, image: /^https:\/\//.test(image) ? image : '' });
    }
    return out;
  }, { linkPattern: src.linkPattern });
}

// ---------- reading one COA (PDF or lab viewer page) ----------
let pdfjs;
async function pdfLines(buf) {
  pdfjs ||= require('pdfjs-dist/legacy/build/pdf.js');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, standardFontDataUrl: path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts/'), verbosity: 0 }).promise;
  let L = [];
  for (let i = 1; i <= doc.numPages; i++) L = L.concat(linesFromItems((await (await doc.getPage(i)).getTextContent()).items));
  return L;
}
async function readCOA(ctx, url) {
  await polite(url);
  if (/\.pdf($|\?)/i.test(url)) {
    const r = await fetch(url, { headers: { 'user-agent': UA } });
    return { kind: 'pdf', lines: await pdfLines(Buffer.from(await r.arrayBuffer())) };
  }
  const page = await ctx.newPage();
  const pdfs = [];
  page.on('response', r => { if (/application\/pdf/.test(r.headers()['content-type'] || '')) pdfs.push(r) });
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
    // Confident LIMS share links point to the full report on app.confidentlims.com
    const full = await page.$$eval('a[href*="/report/public/"]', as => as.map(a => a.href)[0]).catch(() => null);
    if (full && full !== page.url()) { await polite(full); await page.goto(full, { waitUntil: 'networkidle', timeout: 60000 }) }
    await page.waitForTimeout(2500);
    // expand collapsed sections (terpenes are often folded)
    for (const b of await page.$$('button:has-text("Terpene"), [role=tab]:has-text("Terpene")')) { try { await b.click({ timeout: 2000 }); await page.waitForTimeout(800) } catch {} }
    if (pdfs.length) return { kind: 'pdf', lines: await pdfLines(await pdfs[0].body()), final: page.url() };
    const text = await page.evaluate(() => document.body.innerText);
    const meta = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('meta[property^="og:"],meta[name=description]')].map(m => [m.getAttribute('property') || m.name, m.content])));
    const lines = text.split(/\n+/).map(l => l.replace(/\t+/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
    return { kind: 'html', lines, meta, final: page.url() };
  } finally { await page.close() }
}

function pickImage(...cands) {
  return cands.find(u => /^https:\/\//.test(u || '') && !/logo|icon|favicon|default|placeholder|og-image-default/i.test(u)) || '';
}
// Lab viewers such as Confident LIMS publish a photo of the tested sample in their og:image tag.
async function ogImage(url) {
  try { const r = await fetch(url, { headers: { 'user-agent': UA } }); if (!r.ok) return ''; const h = (await r.text()).slice(0, 200000);
    const m = h.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) || h.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    return m ? m[1].replace(/&amp;/g, '&') : '' } catch { return '' }
}
function toProduct(src, item, coa) {
  const p = parseCOA(coa.lines);
  const meta = coa.meta || {};
  const desc = meta['og:description'] || '';
  if (!p.lab) { const m = desc.match(/Tested by (.+?) on/i); if (m) p.lab = m[1] }
  if (p.totalTHC == null) { const m = desc.match(/THC:\s*([\d.]+)%/i); if (m) p.totalTHC = +m[1] }
  if (p.totalCBD == null) { const m = desc.match(/CBD:\s*([\d.]+)%/i); if (m) p.totalCBD = +m[1] }
  const generic = /^(lab results?|test results?|download|view|open|certificates?( of analysis)?|coas?|third[- ]party tested|cart|results?|pdf|click here)\b/i;
  const name0 = (item.name && !generic.test(item.name.trim()) ? item.name : '') || p.productName || meta['og:title'] || item.name || 'Unknown product';
  const name = name0.replace(/_/g, ' ').replace(/\.pdf$/i, '').replace(/\s+/g, ' ').trim();
  const strain = (p.strain && p.strain.length > 2 ? p.strain : name).replace(/\b\d+(\.\d+)?\s*(g|mg|oz|ml)\b.*$/i, '').replace(/\b(all in one|preroll|pre-roll|vape|cart|flower)\b/gi, '').replace(/\s+/g, ' ').trim();
  const status = p.quality === 'ok' ? 'ok' : p.quality || 'no-terpenes';
  return {
    id: (p.sampleId || p.metrc || 'c-' + sha(item.url)).replace(/[^A-Za-z0-9-]/g, '-'),
    productName: name, strain, brand: src.brand, licensee: src.license || p.licensee || '',
    category: item.category || p.matrix || '', matrix: p.matrix || item.category || '',
    sampleId: p.sampleId || '', metrc: p.metrc || '', lot: p.lot || item.code || '',
    lab: p.lab || '', labPermit: p.labPermit || '', reportDate: p.reportDate || '',
    totalTHC: p.totalTHC ?? null, totalCBD: p.totalCBD ?? null, totalTerpenes: p.totalTerpenes ?? null,
    terpenes: p.terpenes, coaUrl: item.url, sourcePage: src.url,
    verified: true, verification: 'Read from the lab COA linked on the brand’s own website',
    image: pickImage(item.image, meta['og:image']), imageSource: item.image ? 'brand COA page' : meta['og:image'] ? 'lab sample photo' : '',
    lineage: lineageFrom([item.name, item.category].filter(Boolean).join(' '), 'brand product name') || p.lineage || null,
    parserV: PARSER_V,
    terpUnit: p.terpUnit || '', status, crawledAt: new Date().toISOString(),
  };
}

async function main() {
  const manual = await readJson(process.env.SOURCES || path.join(ROOT, 'crawler/sources.json'), []);
  // COA pages found on licensees' websites by directory.mjs
  const found = process.env.SOURCES ? [] : (await readJson(path.join(ROOT, 'site/data/companies.json'), []))
    .filter(c => c.coaPage && !manual.some(m => m.url === c.coaPage))
    .map(c => ({ brand: c.name, license: c.license, url: c.coaPage, auto: true }));
  const seenUrl = new Set();
  const sources = [...manual, ...found].filter(s => !seenUrl.has(s.url) && seenUrl.add(s.url)).filter(s => !ONLY || s.brand === ONLY);
  const cache = await readJson(CACHE, {});
  const existing = await readJson(OUT, []);
  const byUrl = new Map(existing.filter(p => p.coaUrl).map(p => [p.coaUrl, p]));
  const keep = existing.filter(p => !p.coaUrl);            // hand-added records (e.g. uploaded PDFs)
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const ctx = await browser.newContext({ userAgent: UA + ' Chrome/124' });
  const page = await ctx.newPage();
  const log = [];
  const srcStats = [];
  for (const src of sources) {
    const st = { brand: src.brand, license: src.license || '', coaPage: src.url, website: new URL(src.url).origin, auto: !!src.auto, checkedAt: new Date().toISOString(), status: 'ok', links: 0 };
    srcStats.push(st);
    if (!(await allowed(src.url))) { st.status = 'robots-disallowed'; log.push(`skip ${src.url}: robots.txt`); continue }
    let items = [];
    let all0 = [];
    try { all0 = await discover(page, src); for (const c of src.coaUrls || []) if (!all0.some(x => x.url === c.url)) all0.push({ name: c.name || '', code: c.code || '', url: c.url, image: '' }); st.linksTotal = all0.length; items = all0.filter(it => !(cache[it.url]?.status === 'ok' && byUrl.has(it.url)) || ((byUrl.get(it.url).parserV || 1) < PARSER_V && refreshLeft-- > 0)).slice(0, MAX_PER_SOURCE) } catch (e) { st.status = 'unreachable'; log.push(`discover failed ${src.url}: ${e.message}`); continue }
    st.links = st.linksTotal || 0; if (!st.links) st.status = 'no-coa-links';
    log.push(`${src.brand}: ${items.length} COA links`);
    // add photos to products read before images were collected
    for (const it of all0) {
      const prev = byUrl.get(it.url); if (!prev || prev.image) continue;
      let img = pickImage(it.image);
      if (!img && /confidentlims\.com/.test(it.url) && imgBudget-- > 0 && (await allowed(it.url))) { await polite(it.url); img = pickImage(await ogImage(it.url)) }
      if (img) { prev.image = img; prev.imageSource = it.image ? 'brand COA page' : 'lab sample photo' }
    }
    for (const item of items) {
      if (cache[item.url]?.status === 'ok' && byUrl.has(item.url)) continue;   // already read
      if (!(await allowed(item.url))) { log.push(`  skip ${item.url}: robots.txt`); continue }
      try {
        const coa = await readCOA(ctx, item.url);
        let prod = toProduct(src, item, coa);
        const was = byUrl.get(item.url);
        if (was) {                                         // a refresh: never lose what an earlier read had
          if (was.status === 'ok' && prod.status !== 'ok') prod = { ...was, parserV: PARSER_V };
          else { if (!prod.image && was.image) { prod.image = was.image; prod.imageSource = was.imageSource } prod.id = was.id }
        }
        byUrl.set(item.url, prod); cache[item.url] = { at: prod.crawledAt, status: prod.status };
        log.push(`  ${prod.status === 'ok' ? 'ok ' : prod.status} | ${prod.productName} | ${prod.lab || '?'} | ${prod.terpUnit}`);
        if (prod.status !== 'ok' && debugLeft > 0 && !debugged.has(src.url)) { debugged.add(src.url); debugLeft--; log.push(`  --- page text (${coa.kind}, ${coa.final || item.url}) ---\n` + coa.lines.slice(0, 120).slice(0, 90).map(l => '  | ' + l.slice(0, 140)).join('\n')) }
        if (process.env.DUMP_TEXT) await fs.writeFile(path.join(ROOT, 'crawler', `dump-${sha(item.url)}.txt`), coa.lines.join('\n'));
      } catch (e) { log.push(`  fail ${item.url}: ${e.message.split('\n')[0]}`) }
    }
  }
  await browser.close();
  const all = [...keep, ...byUrl.values()].sort((a, b) => String(a.productName).localeCompare(b.productName));
  await fs.writeFile(OUT, JSON.stringify(all, null, 1));
  // sources.json: every company page crawled, for the site's Sources tab
  const SRC_OUT = process.env.SOURCES_OUT || path.join(ROOT, 'site/data/sources.json');
  const prevSrc = ONLY ? await readJson(SRC_OUT, []) : [];
  const srcList = [...prevSrc.filter(p => !srcStats.some(s => s.coaPage === p.coaPage)), ...srcStats].map(s => ({ ...s,
    products: all.filter(p => p.sourcePage === s.coaPage && p.status === 'ok').length,
    coasFound: all.filter(p => p.sourcePage === s.coaPage).length }));
  await fs.writeFile(SRC_OUT, JSON.stringify(srcList.sort((a, b) => a.brand.localeCompare(b.brand)), null, 1));
  await fs.writeFile(CACHE, JSON.stringify(cache, null, 1));
  console.log(log.join('\n'));
  console.log(`\n${all.length} products, ${all.filter(p => p.status !== 'no-terpenes').length} with terpene data`);
}
if (process.argv[1] && process.argv[1].endsWith('crawl.mjs')) main().catch(e => { console.error(e); process.exit(1) });
