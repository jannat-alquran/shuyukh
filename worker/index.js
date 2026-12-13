/*
 * shuyukh-forms — خدمة فورمات موسوعة «الخطب والدروس»
 * ------------------------------------------------
 * POST /api/submit   {type:"suggest"|"report", name, url, message, contact, hp}
 * GET  /api/list?key=READ_KEY[&limit=N]   آخر الرسايل (للمشرف)
 * GET  /api/ping
 *
 * التخزين: Durable Object بواجهة SQLite (بدون KV أو D1).
 */

const MAX = { name: 160, url: 400, message: 3000, contact: 200 };
const ORIGIN = /^([a-z0-9-]+\.)?shuyukh\.pages\.dev$/;

function corsFor(req) {
  const o = req.headers.get('Origin') || '';
  let h = '';
  try { if (ORIGIN.test(new URL(o).hostname)) h = o; } catch (e) { /* no origin */ }
  return {
    'Access-Control-Allow-Origin': h || 'https://shuyukh.pages.dev',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function originOk(req) {
  const o = req.headers.get('Origin') || req.headers.get('Referer') || '';
  try { return ORIGIN.test(new URL(o).hostname); } catch (e) { return false; }
}

function keyOk(req, env) {
  const k = req.headers.get('x-inbox-key') || '';
  if (!env.READ_KEY || !k) return false;
  if (k.length !== env.READ_KEY.length) return false;
  let d = 0;
  for (let i = 0; i < k.length; i++) d |= k.charCodeAt(i) ^ env.READ_KEY.charCodeAt(i);
  return d === 0;
}

function notFound() {
  return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
}

function clean(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').trim().slice(0, max);
}

export class Inbox {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS msgs(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      name TEXT,
      url TEXT,
      message TEXT NOT NULL,
      contact TEXT,
      ip TEXT,
      ua TEXT,
      ts INTEGER
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS counters(name TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)`);
  }

  async fetch(request) {
    const u = new URL(request.url);
    if (u.pathname === '/add') {
      const b = await request.json();
      const since = Date.now() - 3600 * 1000;
      const hit = this.sql.exec('SELECT COUNT(*) AS c FROM msgs WHERE ip = ? AND ts > ?', b.ip, since).one();
      if (hit && hit.c >= 10) return Response.json({ ok: false, error: 'rate' }, { status: 429 });
      this.sql.exec('INSERT INTO msgs(type,name,url,message,contact,ip,ua,ts) VALUES(?,?,?,?,?,?,?,?)',
        b.type, b.name, b.url, b.message, b.contact, b.ip, b.ua, Date.now());
      return Response.json({ ok: true });
    }
    if (u.pathname === '/dlhit') {
      const rows = [...this.sql.exec("SELECT n FROM counters WHERE name='downloads'")];
      if (rows.length) this.sql.exec("UPDATE counters SET n = n + 1 WHERE name='downloads'");
      else this.sql.exec("INSERT INTO counters(name,n) VALUES('downloads',1)");
      const r2 = [...this.sql.exec("SELECT n FROM counters WHERE name='downloads'")];
      return Response.json({ ok: true, total: r2.length ? r2[0].n : 0 });
    }
    if (u.pathname === '/dl') {
      const rows = [...this.sql.exec("SELECT n FROM counters WHERE name='downloads'")];
      return Response.json({ ok: true, total: rows.length ? rows[0].n : 0 });
    }
    if (u.pathname === '/hit' || u.pathname === '/n' || u.pathname === '/dl' || u.pathname === '/dlhit') {
      this.sql.exec("CREATE TABLE IF NOT EXISTS counters(name TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)");
    }
    if (u.pathname === '/hit') {
      const rows = [...this.sql.exec("SELECT n FROM counters WHERE name='visits'")];
      if (rows.length) this.sql.exec("UPDATE counters SET n = n + 1 WHERE name='visits'");
      else this.sql.exec("INSERT INTO counters(name,n) VALUES('visits',1)");
      const r2 = [...this.sql.exec("SELECT n FROM counters WHERE name='visits'")];
      return Response.json({ ok: true, total: r2.length ? r2[0].n : 0 });
    }
    if (u.pathname === '/n') {
      const rows = [...this.sql.exec("SELECT n FROM counters WHERE name='visits'")];
      return Response.json({ ok: true, total: rows.length ? rows[0].n : 0 });
    }
    if (u.pathname === '/del') {
      const id = parseInt(u.searchParams.get('id') || '', 10);
      if (!Number.isFinite(id)) return Response.json({ ok: false }, { status: 400 });
      this.sql.exec('DELETE FROM msgs WHERE id = ?', id);
      return Response.json({ ok: true, deleted: id });
    }
    if (u.pathname === '/list') {
      let limit = parseInt(u.searchParams.get('limit') || '100', 10);
      if (!Number.isFinite(limit) || limit < 1) limit = 100;
      if (limit > 300) limit = 300;
      const items = [...this.sql.exec(
        'SELECT id,type,name,url,message,contact,ts FROM msgs ORDER BY id DESC LIMIT ' + limit)];
      const total = this.sql.exec('SELECT COUNT(*) AS c FROM msgs').one();
      return Response.json({ ok: true, total: total ? total.c : 0, items });
    }
    return new Response('not found', { status: 404 });
  }
}

export default {
  async fetch(request, env) {
    const cors = corsFor(request);
    const u = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (u.pathname === '/api/dl') {
      const doStub = env.INBOX.get(env.INBOX.idFromName('main'));
      await doStub.fetch('https://do/dlhit');
      return Response.redirect('https://shuyukh.pages.dev/app/shuyukh.apk', 302);
    }

    if (u.pathname === '/api/dlc') {
      const doStub = env.INBOX.get(env.INBOX.idFromName('main'));
      const r = await doStub.fetch('https://do/dl');
      return Response.json(await r.json(), { headers: Object.assign({}, cors, { 'Cache-Control': 'no-store' }) });
    }

    if (u.pathname === '/api/counter' || u.pathname === '/api/counter/hit') {
      const path = u.pathname === '/api/counter/hit' ? '/hit' : '/n';
      const doStub = env.INBOX.get(env.INBOX.idFromName('main'));
      const r = await doStub.fetch('https://do' + path);
      const out = await r.json();
      return Response.json(out, { headers: Object.assign({}, cors, { 'Cache-Control': 'no-store' }) });
    }

    if (u.pathname === '/api/ping') {
      return Response.json({ ok: true, service: 'shuyukh-forms' }, { headers: cors });
    }

    const stub = env.INBOX.get(env.INBOX.idFromName('main'));

    if (u.pathname === '/api/submit' && request.method === 'POST') {
      if (!originOk(request)) {
        return Response.json({ ok: false, error: 'origin' }, { status: 403, headers: cors });
      }
      let b;
      try { b = await request.json(); } catch (e) {
        return Response.json({ ok: false, error: 'json' }, { status: 400, headers: cors });
      }
      if (b.hp) return Response.json({ ok: true, skipped: true }, { headers: cors });   // فخ السبام
      const type = b.type === 'report' ? 'report' : (b.type === 'suggest' ? 'suggest' : '');
      const message = clean(b.message, MAX.message);
      if (!type) return Response.json({ ok: false, error: 'type' }, { status: 400, headers: cors });
      if (message.length < 4) return Response.json({ ok: false, error: 'message' }, { status: 400, headers: cors });
      const body = {
        type,
        name: clean(b.name, MAX.name),
        url: clean(b.url, MAX.url),
        message,
        contact: clean(b.contact, MAX.contact),
        ip: request.headers.get('CF-Connecting-IP') || '',
        ua: clean(request.headers.get('User-Agent') || '', 200)
      };
      const r = await stub.fetch('https://do/add', { method: 'POST', body: JSON.stringify(body) });
      const out = await r.json();
      return Response.json(out, { status: r.status, headers: cors });
    }

    if (u.pathname === '/api/del' && request.method === 'GET') {
      if (!keyOk(request, env)) return notFound();
      const r = await stub.fetch('https://do/del?id=' + encodeURIComponent(u.searchParams.get('id') || ''));
      return Response.json(await r.json(), { headers: cors });
    }

    if (u.pathname === '/api/list' && request.method === 'GET') {
      if (!keyOk(request, env)) return notFound();
      const r = await stub.fetch('https://do/list?limit=' + encodeURIComponent(u.searchParams.get('limit') || '100'));
      const out = await r.json();
      return Response.json(out, { headers: cors });
    }

    return new Response('not found', { status: 404, headers: cors });
  }
};
