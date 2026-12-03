// Data layer for the hosted site.
// Products come from data/products.json (built nightly by the crawler).
// Wellness reports and user-added COAs are kept in this browser until a shared
// database (e.g. Supabase) is connected; swap this file for that adapter.
(() => {
  const LS = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} },
  };
  let uid = LS.get('gl.uid', null);
  if (!uid) { uid = 'local-' + Math.random().toString(36).slice(2, 10); LS.set('gl.uid', uid) }

  let base = {};
  const subs = { products: [], reports: [] };
  const docsOf = col => {
    if (col === 'products') {
      const all = { ...base, ...LS.get('gl.products', {}) };
      return Object.entries(all).map(([id, d]) => ({ id, exists: true, data: () => d }));
    }
    return Object.entries(LS.get('gl.reports', {})).map(([id, d]) => ({ id, exists: true, data: () => d }));
  };
  const emit = col => { const docs = docsOf(col); subs[col].forEach(f => f({ docs, size: docs.length, empty: !docs.length })) };

  const loaded = fetch('data/products.json', { cache: 'no-cache' })
    .then(r => r.ok ? r.json() : [])
    .then(list => { base = Object.fromEntries(list.filter(p => !p.status || p.status === 'ok').map(p => [p.id, p])) })
    .catch(() => {});

  const key = p => p.split('/');
  const write = (path, fn) => {
    const [col, id] = key(path);
    const store = col === 'products' ? 'gl.products' : 'gl.reports';
    const m = LS.get(store, {});
    const cur = m[id] ?? (col === 'products' ? base[id] : undefined);
    const next = fn(cur);
    if (next === undefined) delete m[id]; else m[id] = next;
    LS.set(store, m); setTimeout(() => emit(col), 0);
  };

  const db = {
    collection: col => ({ onSnapshot(next) { subs[col].push(next); loaded.then(() => emit(col)); return () => {} } }),
    doc: path => ({
      set: async d => write(path, () => d),
      update: async d => write(path, c => ({ ...(c || {}), ...d })),
      delete: async () => write(path, () => undefined),
    }),
  };
  const user = { id: async () => uid, canEdit: async () => false, isOwner: async () => false };
  window.claude = { use: async n => n === 'db' ? db : n === 'user' ? user : null };
})();
