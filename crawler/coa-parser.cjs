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

function parseCOA(lines) {
  const text = lines.join('\n');
  const out = { terpenes: {}, warnings: [] };
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const VAL = '(ND|<\\s?LOQ|<\\s?LOD|NR|[0-9]*\\.?[0-9]+)';
  // terpenes: find the terpene section, parse rows "Name value ..."
  let unit = 'pct';
  const tStart = lines.findIndex(l => /terpene/i.test(l) && /(profile|testing|analysis)/i.test(l) && !/procedure|requested/i.test(l));
  const scope = tStart >= 0 ? lines.slice(tStart) : lines;
  const head = scope.slice(0, 8).join(' ');
  if (/mg\s*\/\s*g/i.test(head) && !/%/.test(head)) unit = 'mgg';
  for (const line of scope) {
    if (/total terpenes/i.test(line)) {
      const m = line.match(/total terpenes\s*\(?[^0-9]*?([0-9]*\.?[0-9]+)/i);
      if (m && out.totalTerpenes == null) out.totalTerpenes = unit === 'mgg' ? +m[1] / 10 : +m[1];
      continue;
    }
    for (const [key, , aliases] of TERPS) {
      if (out.terpenes[key] !== undefined) continue;
      const hit = aliases.find(a => new RegExp('^' + esc(a) + '\\s+' + VAL + '(\\s|$)', 'i').test(line));
      if (!hit) continue;
      // avoid "Caryophyllene" alias catching "Caryophyllene Oxide"
      if (key === 'caryophyllene' && /oxide/i.test(line)) continue;
      const m = line.match(new RegExp('^' + esc(hit) + '\\s+' + VAL, 'i'));
      const raw = m[1];
      let v = /^[0-9.]+$/.test(raw) ? +raw : 0;
      if (unit === 'mgg') v = v / 10;
      out.terpenes[key] = v;
      break;
    }
  }
  if (out.totalTerpenes == null) {
    const s = Object.values(out.terpenes).reduce((a, b) => a + b, 0);
    if (s) out.totalTerpenes = +s.toFixed(4);
  }
  const pick = re => { const m = text.match(re); return m ? m[1].trim() : ''; };
  out.totalTHC = parseFloat(pick(/Total THC[^\n]*?([0-9]+\.?[0-9]*)\s*%/i)) || null;
  out.totalCBD = parseFloat(pick(/Total CBD[^\n]*?([0-9]+\.?[0-9]*)\s*%/i)) || null;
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
  out.lab = /MCR Labs/i.test(text) ? 'MCR Labs' : pick(/Laboratory\s*:?\s*([A-Z][A-Za-z0-9 &.,-]{2,40})/);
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
  out.strain = (out.productName || '').replace(/\b\d+(\.\d+)?\s*(g|mg|oz|ml)\b/gi, '').replace(/\s+/g, ' ').trim();
  out.client = pick(/\n([A-Z][A-Za-z0-9 &.'-]+?(LLC|Inc\.?|Corp\.?|Co\.|Farms?|Cannabis))\b/);
  const li = lines.findIndex(l => /^Lot #/i.test(l));
  if (li >= 0) { const ll = lines.slice(li + 1, li + 5).find(l => /^\S+\s+\d+\s+\d+$/.test(l)); if (ll) out.lot = ll.split(' ')[0]; }
  if (!Object.keys(out.terpenes).length) out.warnings.push('No terpene table found');
  return out;
}
if (typeof module !== 'undefined') module.exports = { TERPS, linesFromItems, parseCOA };
