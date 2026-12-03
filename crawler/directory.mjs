// Builds the NY licensee directory and finds brands' public COA / lab-results pages.
// 1. Downloads the state's "Current OCM Licenses" open data (data.ny.gov, dataset jskf-tt3q).
// 2. For each licensee website, checks robots.txt, loads the home page, and looks for a
//    COA / lab-results link (falling back to a few common paths).
// 3. Writes site/data/companies.json. crawl.mjs crawls every coaPage found here.
// Sites are re-checked at most once a week (RECHECK_DAYS).
import fs from 'node:fs/promises';
import path from 'node:path';
import { robotsAllows } from './crawl.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = process.env.COMPANIES_OUT || path.join(ROOT, 'site/data/companies.json');
const API = 'https://data.ny.gov/resource/jskf-tt3q.json?$limit=50000';
const UA = 'GoldLeafStandardBot/0.1 (+https://github.com/astahl1/goldleaf; collects public cannabis COAs)';
const RECHECK_DAYS = +(process.env.RECHECK_DAYS || 7);
const CONCURRENCY = +(process.env.DIR_CONCURRENCY || 8);
const MAX_SITES = +(process.env.MAX_SITES || 5000);
const LINK_RE = /\b(coas?|certificates? of analysis|lab[\s-]*(results?|tests?|testing|reports?)|test(ing)?[\s-]*results?|batch[\s-]*results?)\b/i;
const HREF_RE = /(\/coas?\b|certificate|lab-?results?|lab-?tests?|test-?results?|testing)/i;
const COMMON = ['/coa', '/coas', '/coa/', '/lab-results', '/lab-results/', '/labresults', '/test-results', '/certificates-of-analysis'];

const readJson = async (f, d) => { try { return JSON.parse(await fs.readFile(f, 'utf8')) } catch { return d } };
const clean = s => String(s ?? '').trim();

export function normalizeSite(raw) {
  let s = clean(raw); if (!s || /^(n\/?a|none|null|-)$/i.test(s) || !/\./.test(s)) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
  try { const u = new URL(s); if (!/\.[a-z]{2,}$/i.test(u.hostname)) return ''; return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '')) } catch { return '' }
}

// Pick the best COA-looking link out of a page's anchors.
export function findCoaLink(html, base) {
  const links = [];
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    let href; try { href = new URL(m[1], base).href } catch { continue }
    if (!/^https?:/.test(href)) continue;
    let score = 0;
    if (LINK_RE.test(text)) score += 2;
    if (HREF_RE.test(new URL(href).pathname)) score += 2;
    if (/\.pdf($|\?)/i.test(href)) score -= 1;           // a single PDF is a COA, not the index page
    if (/blog|news|article|faq/i.test(href)) score -= 2;
    if (score >= 2) links.push({ href, text, score });
  }
  links.sort((a, b) => b.score - a.score);
  return links[0] || null;
}

const robots = new Map();
async function get(url, ms = 15000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,*/*' }, redirect: 'follow', signal: ctl.signal }) }
  finally { clearTimeout(t) }
}
async function allowed(url) {
  const o = new URL(url).origin;
  if (!robots.has(o)) {
    let txt = '';
    try { const r = await get(o + '/robots.txt', 10000); if (r.ok) txt = await r.text(); if (r.status >= 500) txt = 'User-agent: *\nDisallow: /' } catch {}
    robots.set(o, txt.length > 200000 ? '' : txt);
  }
  return robotsAllows(robots.get(o), url);
}

async function checkSite(site) {
  const out = { coaPage: '', coaText: '', siteStatus: 'unreachable', checkedAt: new Date().toISOString() };
  try {
    if (!(await allowed(site))) { out.siteStatus = 'robots-disallowed'; return out }
    const r = await get(site);
    if (!r.ok) { out.siteStatus = 'http-' + r.status; return out }
    const html = (await r.text()).slice(0, 2_000_000);
    out.siteStatus = 'ok'; out.finalUrl = r.url;
    if (/age[\s-]*(gate|verification)|are you (21|over 21)|21\+/i.test(html)) out.ageGate = true;
    const hit = findCoaLink(html, r.url);
    if (hit) { out.coaPage = hit.href; out.coaText = hit.text.slice(0, 80); return out }
    for (const p of COMMON) {
      const u = new URL(p, r.url).href;
      if (!(await allowed(u))) continue;
      await new Promise(res => setTimeout(res, 1000));
      try { const c = await get(u, 10000); if (c.ok && /text\/html/.test(c.headers.get('content-type') || '') && new URL(c.url).pathname !== '/') { out.coaPage = c.url; out.coaText = '(common path)'; return out } } catch {}
    }
    out.coaPage = '';
  } catch (e) { out.siteStatus = e.name === 'AbortError' ? 'timeout' : 'unreachable' }
  return out;
}

async function main() {
  const r = await fetch(API, { headers: { 'user-agent': UA } });
  if (!r.ok) throw new Error('license data download failed: HTTP ' + r.status);
  const rows = await r.json();
  const prev = Object.fromEntries((await readJson(OUT, [])).map(c => [c.license, c]));
  const companies = rows
    .filter(x => /active/i.test(x.license_status || '') && !/inactive/i.test(x.license_status || ''))
    .map(x => ({
      license: clean(x.license_number), type: clean(x.license_type), typeCode: clean(x.license_type_code),
      name: clean(x.dba) || clean(x.entity_name), entity: clean(x.entity_name),
      city: clean(x.city), county: clean(x.county), region: clean(x.region), zip: clean(x.zip_code),
      operational: clean(x.operational_status), website: normalizeSite(x.business_website),
    }))
    .filter(c => c.license);
  // one check per website, reusing results younger than RECHECK_DAYS
  const bySite = new Map();
  for (const c of companies) if (c.website) (bySite.get(c.website) || bySite.set(c.website, []).get(c.website)).push(c);
  const stale = d => !d || Date.now() - Date.parse(d) > RECHECK_DAYS * 864e5;
  const todo = [...bySite.keys()].filter(s => stale(bySite.get(s).map(c => prev[c.license]?.checkedAt).find(Boolean))).slice(0, MAX_SITES);
  console.log(`${rows.length} license rows, ${companies.length} active, ${bySite.size} websites, checking ${todo.length}`);
  const results = new Map(); let i = 0, done = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (i < todo.length) { const s = todo[i++]; results.set(s, await checkSite(s)); if (++done % 50 === 0) console.log(`  checked ${done}/${todo.length}`) }
  }));
  const merged = companies.map(c => {
    const fresh = c.website && results.get(c.website);
    const old = prev[c.license] || {};
    const keep = fresh || (old.website === c.website ? { coaPage: old.coaPage || '', coaText: old.coaText || '', siteStatus: old.siteStatus || '', checkedAt: old.checkedAt || '', ageGate: old.ageGate } : {});
    return { ...c, ...keep };
  }).sort((a, b) => a.name.localeCompare(b.name));
  await fs.writeFile(OUT, JSON.stringify(merged));
  const withCoa = merged.filter(c => c.coaPage);
  console.log(`${merged.length} companies, ${merged.filter(c => c.website).length} with websites, ${new Set(withCoa.map(c => c.coaPage)).size} COA pages found`);
}
if (process.argv[1] && process.argv[1].endsWith('directory.mjs')) main().catch(e => { console.error(e); process.exit(1) });
