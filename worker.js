// Food Safety Dashboard — Worker: menyajikan halaman (folder public) + API data tim di /api (Cloudflare D1).
// Butuh binding D1 bernama DB (lihat wrangler.jsonc). Opsional: secret TEAM_KEY sebagai kode tim.
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const COLS = new Set(['audits', 'cap', 'settings', 'logs', 'clean']);
const PAGE = 300;
let ready = false;
async function init(db) {
  if (ready) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, data TEXT, updated INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (col, id))').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS docs_updated ON docs (col, updated)').run();
  ready = true;
}
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
function merge(a, b) { for (const k in b) { if (isObj(b[k]) && isObj(a[k])) merge(a[k], b[k]); else a[k] = b[k]; } return a; }

async function api(request, env, path) {
  if (!env.DB) return J({ error: 'Database belum disambungkan (binding DB tidak ada)' }, 503);
  if (env.TEAM_KEY && request.headers.get('x-team-key') !== env.TEAM_KEY) return J({ error: 'key' }, 401);
  await init(env.DB);
  const p = path;
  const col = p[0], id = p[1] ? decodeURIComponent(p[1]) : null, m = request.method;
  if (col === 'ping') return J({ ok: true });
  if (!COLS.has(col)) return J({ error: 'collection' }, 400);
  if (m === 'GET' && !id) {
    const since = Number(new URL(request.url).searchParams.get('since')) || 0;
    const { results } = await env.DB.prepare('SELECT id, data, updated, deleted FROM docs WHERE col = ? AND updated >= ? ORDER BY updated LIMIT ?').bind(col, since, PAGE).all();
    return J({ docs: results.map(r => ({ id: r.id, u: r.updated, del: !!r.deleted, data: r.deleted ? null : JSON.parse(r.data) })), page: PAGE });
  }
  if (!id || !/^[\w.:@+~-]{1,200}$/.test(id)) return J({ error: 'id' }, 400);
  const now = Date.now();
  if (m === 'PUT') {
    const body = await request.json();
    if (!isObj(body)) return J({ error: 'body' }, 400);
    await env.DB.prepare('INSERT INTO docs (col, id, data, updated, deleted) VALUES (?, ?, ?, ?, 0) ON CONFLICT (col, id) DO UPDATE SET data = excluded.data, updated = excluded.updated, deleted = 0').bind(col, id, JSON.stringify(body), now).run();
    return J({ ok: true, u: now });
  }
  if (m === 'PATCH') {
    const body = await request.json();
    const row = await env.DB.prepare('SELECT data, deleted FROM docs WHERE col = ? AND id = ?').bind(col, id).first();
    if (!row || row.deleted) return J({ error: 'not_found' }, 404);
    const data = merge(JSON.parse(row.data), body);
    await env.DB.prepare('UPDATE docs SET data = ?, updated = ? WHERE col = ? AND id = ?').bind(JSON.stringify(data), now, col, id).run();
    return J({ ok: true, u: now });
  }
  if (m === 'DELETE') {
    await env.DB.prepare('UPDATE docs SET deleted = 1, data = NULL, updated = ? WHERE col = ? AND id = ?').bind(now, col, id).run();
    return J({ ok: true, u: now });
  }
  return J({ error: 'method' }, 405);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(request, env, url.pathname.slice(5).split('/').filter(Boolean)); }
      catch (e) { return J({ error: String(e && e.message || e) }, 500); }
    }
    return env.ASSETS.fetch(request);
  }
};
