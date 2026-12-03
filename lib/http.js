/**
 * HTTP хандлагч — /api/data (унших/хадгалах), нэвтрэлт, статик файл.
 * Desktop програм: нэвтрэлтгүй (зөвхөн энэ компьютерээс, 127.0.0.1).
 * Онлайн сервер:   users.json-д бүртгэлтэй хэрэглэгч нэвтэрнэ; "ro" эрхтэй нь зөвхөн харна.
 */
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png':  'image/png',
  '.ico':  'image/x-icon',
};
const STATIC = new Set(['agulah.html', 'manifest.json', 'sw.js', 'icon.png', 'icon.ico']);
const MAX_BODY_DEFAULT = 50 * 1024 * 1024;
const SESSION_DAYS = 30;

// ── Нууц үг (scrypt) ────────────────────────────────────
function hashPassword(pass, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  return { salt, hash: crypto.scryptSync(String(pass), salt, 32).toString('hex') };
}
function checkPassword(user, pass) {
  const h = Buffer.from(hashPassword(pass, user.salt).hash, 'hex');
  const want = Buffer.from(user.hash, 'hex');
  return h.length === want.length && crypto.timingSafeEqual(h, want);
}

// ── Session cookie (HMAC гарын үсэгтэй) ─────────────────
function sign(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig  = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return body + '.' + sig;
}
function verify(token, secret) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const want = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch (e) { return null; }
}
function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(c => { const i = c.indexOf('='); if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); });
  return out;
}

function readBody(req, max) {
  max = max || MAX_BODY_DEFAULT;
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [], tooBig = false;
    req.on('data', c => {
      size += c.length;
      if (size > max) { if (!chunks.tooBig) { chunks.tooBig = true; reject(Object.assign(new Error(`Өгөгдөл хэт том (${Math.round(size / 1048576)} MB > ${Math.round(max / 1048576)} MB)`), { code: 'E2BIG' })); } }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, code, body, headers) {
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {}));
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

const LOGIN_HTML = (msg) => `<!DOCTYPE html><html lang="mn"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Агуулах — Нэвтрэх</title><style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f8f6f1;font-family:"Segoe UI",system-ui,sans-serif;color:#1c1917}
form{background:#fff;border:1px solid #e7e5e0;border-radius:12px;padding:28px;width:min(340px,calc(100vw - 32px));box-sizing:border-box}
h1{font-size:18px;margin:0 0 4px}p{font-size:12px;color:#78716c;margin:0 0 18px}
label{display:block;font-size:12px;font-weight:600;margin:12px 0 4px}
input{width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid #d6d3d1;border-radius:7px;font-size:14px}
button{margin-top:18px;width:100%;padding:10px;border:0;border-radius:7px;background:#fbbf24;font-weight:700;font-size:14px;cursor:pointer}
.err{background:#fee2e2;color:#b91c1c;font-size:12px;padding:8px 10px;border-radius:6px;margin-bottom:6px}
</style></head><body><form method="POST" action="/api/login">
<h1>📦 Агуулах</h1><p>КЭЙ ЭЙЧ ИНТЕРНЭШНЬЛ ХХК</p>
${msg ? `<div class="err">${msg}</div>` : ''}
<label>Нэвтрэх нэр</label><input name="user" autocomplete="username" autofocus required>
<label>Нууц үг</label><input name="pass" type="password" autocomplete="current-password" required>
<button type="submit">Нэвтрэх</button></form></body></html>`;

/**
 * opts.store   — lib/store.js
 * opts.webRoot — agulah.html байгаа хавтас
 * opts.auth    — null (нэвтрэлтгүй) эсвэл { users: () => [...], secret }
 */
function createHandler(opts) {
  const { store, webRoot, auth, onError } = opts;
  const maxBody = opts.maxBody || MAX_BODY_DEFAULT;

  function session(req) {
    if (!auth) return { u: 'local', r: 'rw' };
    return verify(cookies(req).agulah_sess, auth.secret);
  }

  return async function handle(req, res) {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    const secure = req.headers['x-forwarded-proto'] === 'https' || !!req.socket.encrypted;

    try {
      // ── Нэвтрэлт ──
      if (auth && p === '/login' && req.method === 'GET') {
        return send(res, 200, LOGIN_HTML(u.searchParams.get('e') ? 'Нэр эсвэл нууц үг буруу байна.' : ''), { 'Content-Type': 'text/html; charset=utf-8' });
      }
      if (auth && p === '/api/login' && req.method === 'POST') {
        const raw = await readBody(req);
        const f = (req.headers['content-type'] || '').includes('json') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
        const user = auth.users().find(x => x.name === String(f.user || '').trim());
        if (!user || !checkPassword(user, f.pass || '')) {
          await new Promise(r => setTimeout(r, 700)); // таахыг удаашруулна
          return send(res, 302, '', { Location: '/login?e=1' });
        }
        const tok = sign({ u: user.name, r: user.role === 'ro' ? 'ro' : 'rw', exp: Date.now() + SESSION_DAYS * 864e5 }, auth.secret);
        return send(res, 302, '', {
          Location: '/',
          'Set-Cookie': `agulah_sess=${tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`,
        });
      }
      if (auth && p === '/logout') {
        return send(res, 302, '', { Location: '/login', 'Set-Cookie': 'agulah_sess=; Path=/; Max-Age=0' });
      }

      const s = session(req);
      if (!s) {
        if (p.startsWith('/api/')) return send(res, 401, { ok: false, error: 'login' });
        return send(res, 302, '', { Location: '/login' });
      }

      // ── API ──
      if (p === '/api/me') return send(res, 200, { user: s.u, role: s.r, online: !!auth });

      if (p === '/api/data' && req.method === 'GET') {
        return send(res, 200, store.read());
      }
      if (p === '/api/data' && req.method === 'POST') {
        if (s.r !== 'rw') return send(res, 403, { ok: false, error: 'readonly' });
        const body = JSON.parse(await readBody(req, maxBody));
        const baseRev = body._rev;
        delete body._rev; delete body._savedAt; delete body._savedBy;
        const r = store.write(body, baseRev, s.u);
        return send(res, r.ok ? 200 : 409, r);
      }

      // ── Статик ──
      const name = p === '/' ? 'agulah.html' : p.replace(/^\/+/, '');
      if (!STATIC.has(name)) return send(res, 404, '404', { 'Content-Type': 'text/plain' });
      const fp = path.join(webRoot, name);
      fs.readFile(fp, (err, data) => {
        if (err) return send(res, 404, '404', { 'Content-Type': 'text/plain' });
        res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(data);
      });
    } catch (e) {
      try { onError && onError(e, req.method + ' ' + p); } catch (e2) {}
      send(res, 500, { ok: false, error: String(e.code ? e.code + ': ' : '') + String(e.message || e).slice(0, 200) });
    }
  };
}

module.exports = { createHandler, hashPassword };
