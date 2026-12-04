// COA parser shared with the page (copied verbatim into index.html)
const TERPS = [
  ['alpha-pinene', 'α-Pinene', ['α-Pinene','alpha-Pinene','a-Pinene','Alpha Pinene']],
  ['camphene', 'Camphene', ['Camphene']],
  ['myrcene', 'β-Myrcene', ['β-Myrcene','beta-Myrcene','b-Myrcene','Myrcene']],
  ['beta-pinene', 'β-Pinene', ['β-Pinene','beta-Pinene','b-Pinene','Beta Pinene']],
  ['carene', 'Δ-3-Carene', ['Δ-3-Carene','3-Carene','delta-3-Carene','Carene']],
  ['alpha-terpinene', 'α-Terpinene', ['α-Terpinene','alpha-Terpinene']],
  ['cis-ocimene', 'cis-β-Ocimene', ['cis-β-Ocimene','cis-Ocimene','cis-beta-Ocimene']],
  ['limonene', 'Limonene', ['D-Limonene','d-Limonene','Limonene']],
  ['p-cymene', 'p-Cymene', ['p-Cymene']],
  ['trans-ocimene', 'trans-β-Ocimene', ['trans-β-Ocimene','trans-Ocimene','trans-beta-Ocimene']],
  ['ocimene', 'Ocimene', ['Ocimene','β-Ocimene','beta-Ocimene']],
  ['eucalyptol', 'Eucalyptol', ['Eucalyptol','1,8-Cineole']],
  ['gamma-terpinene', 'γ-Terpinene', ['γ-Terpinene','gamma-Terpinene']],
  ['terpinolene', 'Terpinolene', ['Terpinolene']],
  ['linalool', 'Linalool', ['Linalool']],
  ['isopulegol', 'Isopulegol', ['Isopulegol']],
  ['geraniol', 'Geraniol', ['Geraniol']],
  ['caryophyllene', 'β-Caryophyllene', ['β-Caryophyllene','beta-Caryophyllene','b-Caryophyllene','Caryophyllene']],
  ['humulene', 'α-Humulene', ['α-Humulene','alpha-Humulene','Humulene']],
  ['cis-nerolidol', 'cis-Nerolidol', ['cis-Nerolidol']],
  ['trans-nerolidol', 'trans-Nerolidol', ['trans-Nerolidol']],
  ['nerolidol', 'Nerolidol', ['Nerolidol']],
  ['guaiol', 'Guaiol', ['Guaiol']],
  ['caryophyllene-oxide', 'Caryophyllene Oxide', ['Caryophyllene Oxide','Caryophyllene oxide']],
  ['bisabolol', 'α-Bisabolol', ['α-Bisabolol','alpha-Bisabolol','Bisabolol']],
  ['terpineol', 'α-Terpineol', ['α-Terpineol','alpha-Terpineol','Terpineol']],
  ['fenchol', 'Fenchol', ['Fenchol','Fenchyl Alcohol']],
  ['valencene', 'Valencene', ['Valencene']],
  ['phellandrene', 'α-Phellandrene', ['α-Phellandrene','alpha-Phellandrene']],
  ['farnesene', 'trans-β-Farnesene', ['trans-β-Farnesene','β-Farnesene','Farnesene']],
];

function linesFromItems(items) {
  const rows = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const y = it.transform[5], x = it.transform[4];
    let r = rows.find(r => Math.abs(r.y - y) < 2.5);
    if (!r) { r = { y, parts: [] }; rows.push(r); }
    r.parts.push({ x, s: it.str });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map(r => r.parts.sort((a, b) => a.x - b.x).map(p => p.s.trim()).join(' ').replace(/\s+/g, ' '));
}

// Flags terpene results that look like a misread table rather than real data.
function terpeneQuality(o) {
  const v = Object.values(o.terpenes).filter(x => x > 0);
  if (!v.length) return 'no-terpenes';
  const counts = {}; v.forEach(x => counts[x] = (counts[x] || 0) + 1);
  if (v.length >= 4 && Math.max(...Object.values(counts)) >= Math.ceil(v.length * 0.6)) return 'suspect: repeated values';
  if (Math.max(...v) > 8) return 'suspect: implausibly high value';
  if (o.totalTerpenes != null && (o.totalTerpenes > 12 || o.totalTerpenes < 0.02)) return 'suspect: total terpenes out of range';
  return 'ok';
}
// Indica / sativa as stated by the brand or lab. Never guessed from the strain name.
// Ignores the botanical name "Cannabis sativa L." that most COAs print.
function lineageFrom(txt, from) {
  const t = String(txt || '').replace(/cannabis\s+sativa(\s+l\.?)?/gi, ' ');
  if (!t.trim()) return null;
  let indica = null, sativa = null, m;
  if ((m = t.match(/(\d{1,3})\s*%\s*indica/i))) indica = +m[1];
  if ((m = t.match(/(\d{1,3})\s*%\s*sativa/i))) sativa = +m[1];
  if ((m = t.match(/\b(\d{2})\s*\/\s*(\d{2})\s*(indica|sativa)\b/i)) && +m[1] + +m[2] === 100) { const a = +m[1], b = +m[2]; if (/indica/i.test(m[3])) { indica = a; sativa = b } else { sativa = a; indica = b } }
  if (indica != null && sativa == null && indica <= 100) sativa = 100 - indica;
  if (sativa != null && indica == null && sativa <= 100) indica = 100 - sativa;
  if (indica != null && (indica > 100 || indica + sativa !== 100)) indica = sativa = null;
  let type = '';
  if (/indica[\s-]*dominant/i.test(t)) type = 'Indica-dominant hybrid';
  else if (/sativa[\s-]*dominant/i.test(t)) type = 'Sativa-dominant hybrid';
  else if (/\bhybrid\b/i.test(t)) type = 'Hybrid';
  else if (/\bindica\b/i.test(t) && !/\bsativa\b/i.test(t)) type = 'Indica';
  else if (/\bsativa\b/i.test(t) && !/\bindica\b/i.test(t)) type = 'Sativa';
  if (indica != null && indica > 0 && indica < 100 && !/dominant|hybrid/i.test(type)) type = indica > 50 ? 'Indica-dominant hybrid' : indica < 50 ? 'Sativa-dominant hybrid' : 'Hybrid';
  if (indica === 100) type = 'Indica'; if (sativa === 100) type = 'Sativa';
  return type ? { type, indica, sativa, from } : null;
}
function parseCOA(lines) {
  const text = lines.join('\n');
  const out = { terpenes: {}, warnings: [] };
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // ---- terpenes ----
  // Labs lay out terpene tables differently (Result first, or LOD/LOQ first, % or mg/g or ppm).
  // Collect every value column per analyte row, then pick the result column: the one that
  // holds ND/<LOQ entries and varies between analytes (LOD/LOQ/limit columns are constant).
  const TOK = /(ND|NT|NR|BQL|BLQ|NQ|<\s?[A-Za-z]{2,5}\b|<\s?[0-9]*\.?[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?|[0-9]*\.?[0-9]+)\s*(%|mg\s*\/\s*g|ppm|µg\s*\/\s*g|ug\s*\/\s*g)?/gi;
  const tStart = lines.findIndex(l => /terpene/i.test(l) && !/procedure|requested|terpene profile tp tm/i.test(l) && !/,.*,/.test(l));
  let scope = tStart >= 0 ? lines.slice(tStart) : lines;
  const rows = [];
  let total = null, seenAny = false;
  // all aliases, longest first, for splitting lines that hold two analytes side by side
  const ALIASES = TERPS.flatMap(([key, , al]) => al.map(a => ({ key, a }))).sort((x, y) => y.a.length - x.a.length);
  const ALIAS_RE = new RegExp('(^|\\s)(' + ALIASES.map(x => esc(x.a)).join('|') + ')(?=\\s|:|$)', 'gi');
  for (const line of scope) {
    if (seenAny && /^(pesticide|heavy metal|microbial|mycotoxin|residual solvent|moisture|water activity|filth)/i.test(line)) break;
    if (/total terpenes/i.test(line)) { if (!total) total = line.replace(/^.*?total terpenes\s*(\([^)]*\))?\s*:?/i, ''); continue }
    const hits = [...line.matchAll(ALIAS_RE)].map(m => ({ at: m.index + m[1].length, name: m[2] }));
    if (!hits.length || hits[0].at !== 0) continue;
    hits.forEach((h, i) => {
      const seg = line.slice(h.at, i + 1 < hits.length ? hits[i + 1].at : undefined);
      const al = ALIASES.find(x => x.a.toLowerCase() === h.name.toLowerCase());
      if (!al || rows.some(r => r.key === al.key)) return;
      if (al.key === 'caryophyllene' && /^caryophyllene\s+oxide/i.test(seg.replace(/^(beta|β|b)-/i, ''))) return;
      const rest = seg.slice(h.name.length);
      if (/^\s*,/.test(rest) || (/^\s*[a-z]/i.test(rest) && !/^\s*(ND|NT|NR|BQL|BLQ|NQ)\b/i.test(rest))) return;
      const toks = [...rest.matchAll(TOK)].map(m => ({ raw: m[1].replace(/,/g, ''), unit: (m[2] || '').replace(/\s/g, '').toLowerCase() }));
      if (toks.length) { rows.push({ key: al.key, toks }); seenAny = true }
    });
  }
  const headTxt = scope.slice(0, 12).join(' ');
  const isNum = t => /^[0-9.]+$/.test(t.raw);
  if (rows.length) {
    const ncol = Math.max(...rows.map(r => r.toks.length));
    const colStats = [];
    for (let c = 0; c < ncol; c++) {
      const col = rows.map(r => r.toks[c]).filter(Boolean);
      const nd = col.filter(t => !isNum(t)).length;
      const distinct = new Set(col.filter(isNum).map(t => t.raw)).size;
      colStats.push({ c, nd, distinct, score: (nd > 0 ? 1000 : 0) + distinct * 10 - c });   // prefer ND-bearing, varying, leftmost
    }
    colStats.sort((a, b) => b.score - a.score);
    let best = colStats[0].c, pairedPct = false;
    // when a lab prints the same result as mg/g and %, the two columns differ by 10x: take the % one
    const cands = colStats.filter(x => x.nd > 0 && x.distinct > 1).map(x => x.c);
    for (const a of cands) for (const b of cands) {
      if (a === b) continue;
      const ratios = rows.map(r => r.toks[a] && r.toks[b] && isNum(r.toks[a]) && isNum(r.toks[b]) && +r.toks[b].raw > 0 ? +r.toks[a].raw / +r.toks[b].raw : null).filter(x => x);
      const med = ratios.sort((x, y) => x - y)[Math.floor(ratios.length / 2)];
      if (ratios.length >= 2 && med > 8 && med < 12) { best = b; pairedPct = true }
    }
    const vals = rows.map(r => ({ key: r.key, t: r.toks[best] }));
    const units = vals.map(v => v.t && v.t.unit).filter(Boolean);
    let unit = pairedPct && !units.length ? '%' : units.length ? units.sort((a, b) => units.filter(u => u === b).length - units.filter(u => u === a).length)[0] : '';
    const nums = vals.filter(v => v.t && isNum(v.t)).map(v => +v.t.raw);
    if (!unit) {
      const mx = Math.max(0, ...nums);
      if (/ppm/i.test(headTxt) && !/%/.test(headTxt)) unit = 'ppm';
      else if (/mg\s*\/\s*g/i.test(headTxt) && !/%/.test(headTxt)) unit = 'mg/g';
      else unit = mx > 60 ? 'ppm' : mx > 6 ? 'mg/g' : '%';
    }
    const div = unit === 'ppm' || unit === 'µg/g' || unit === 'ug/g' ? 10000 : unit === 'mg/g' ? 10 : 1;
    out.terpUnit = unit;
    for (const v of vals) out.terpenes[v.key] = v.t && isNum(v.t) ? +(+v.t.raw / div).toFixed(5) : 0;
    if (total) {
      const tt = [...total.matchAll(TOK)].map(m => ({ raw: m[1], unit: (m[2] || '').replace(/\s/g, '').toLowerCase() }));
      const pickT = tt.find(t => t.unit === unit) || tt[0];
      if (pickT && isNum(pickT)) { const tu = pickT.unit || unit; const d = tu === 'ppm' ? 10000 : tu === 'mg/g' ? 10 : 1; out.totalTerpenes = +(+pickT.raw / d).toFixed(4) }
    }
  }
  if (out.totalTerpenes == null) {
    const s = Object.values(out.terpenes).reduce((a, b) => a + b, 0);
    if (s) out.totalTerpenes = +s.toFixed(4);
  }
  out.quality = terpeneQuality(out);
  const pick = re => { const m = text.match(re); return m ? m[1].trim() : ''; };
  out.totalTHC = parseFloat(pick(/Total THC[^\n]*?([0-9]+\.?[0-9]*)\s*%/i)) || parseFloat(pick(/([0-9]+\.?[0-9]*)%\s*\n\s*Total THC\b/i)) || null;
  out.totalCBD = parseFloat(pick(/Total CBD[^\n]*?([0-9]+\.?[0-9]*)\s*%/i)) || parseFloat(pick(/([0-9]+\.?[0-9]*)%\s*\n\s*Total CBD\b/i)) || null;
  // "Total CBD ND" / "<LOQ" means none detected: record 0 so the site can say ND
  if (out.totalCBD == null && /Total CBD\b[^\n]{0,40}?(\bND\b|<\s?LOQ|<\s?MRL|\bBQL\b|\bBLQ\b|Not Detected)/i.test(text)) out.totalCBD = 0;
  out.lineage = lineageFrom(lines.filter(l => /strain type|classification|lineage|genetics|dominan|\d\s*%\s*(indica|sativa)/i.test(l)).join('\n'), 'COA');
  out.sampleId = pick(/\b(S\d{2}-\d{4,6})\b/) || pick(/Sample ID[#:\s]*([A-Z0-9-]{5,})/i);
  out.reportDate = pick(/Report Date\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i);
  out.metrc = pick(/\b(1A4[0-9A-F]{21})\b/);
  if (!out.metrc) {
    const i = lines.findIndex(l => /^1A4[0-9A-F]{5,22}$/.test(l));
    if (i >= 0) {
      const need = 24 - lines[i].length;
      const tail = lines.slice(i + 1, i + 4).find(l => new RegExp('^[0-9A-F]{' + need + '}$').test(l));
      if (tail) out.metrc = lines[i] + tail;
    }
  }
  const LABS = ['MCR Labs','Kaycha Labs','ACT Laboratories','DRS Testing','Keystone State Testing','Proverde Laboratories','NY Analytical','Phoenix Testing Lab','Kaycha','Green Analytics','KCA Laboratories','Infinite Chemical Analysis','Signal Labs','Steep Hill','SC Labs','Confident Cannabis','Bia Diagnostics','Stillwater Labs','Lab Asend','Upstate Cannabis Testing'];
  out.lab = LABS.find(l => new RegExp(l.replace(/ /g, '\\s*'), 'i').test(text)) || '';
  if (!out.lab) { const m = pick(/(?:Laboratory|Tested by)\s*:?\s*([A-Z][A-Za-z0-9 &.,-]{2,40})/); if (m && !/director|manager|officer|analyst|permit|license/i.test(m)) out.lab = m }
  out.labPermit = pick(/(OCM-CPL-\d{4}-\d+)/);
  out.licensee = pick(/(OCM-[A-Z]{3,5}-\d{2}-\d{6})/);
  // sample line from table "S26-02323 Blackberry Moonrock 14g Flower Adult Use 11/9/2026"
  const sl = lines.find(l => out.sampleId && l.startsWith(out.sampleId + ' ') && /\d+\/\d+\/\d+/.test(l));
  if (sl) {
    const rest = sl.slice(out.sampleId.length + 1);
    const m = rest.match(/^(.*?)\s+(Flower|Pre-?Roll|Concentrate|Vape|Edible|Infused[^ ]*|Extract|Tincture)\b\s*(.*?)\s+\d+\/\d+\/\d+/i);
    if (m) { out.productName = m[1]; out.matrix = m[2]; out.sampleType = m[3]; }
  }
  if (!out.productName) out.productName = pick(/Sample Name\s*:?\s*([^\n]+)/i);
  if (/matrix|sample type|sample name|date received/i.test(out.productName || '')) out.productName = '';
  out.strain = (out.productName || '').replace(/\b\d+(\.\d+)?\s*(g|mg|oz|ml)\b/gi, '').replace(/\s+/g, ' ').trim();
  out.client = pick(/\n([A-Z][A-Za-z0-9 &.'-]+?(LLC|Inc\.?|Corp\.?|Co\.|Farms?|Cannabis))\b/);
  const li = lines.findIndex(l => /^Lot #/i.test(l));
  if (li >= 0) { const ll = lines.slice(li + 1, li + 5).find(l => /^\S+\s+\d+\s+\d+$/.test(l)); if (ll) out.lot = ll.split(' ')[0]; }
  if (!Object.keys(out.terpenes).length) out.warnings.push('No terpene table found');
  return out;
}
if (typeof module !== 'undefined') module.exports = { TERPS, linesFromItems, parseCOA, terpeneQuality, lineageFrom };
