#!/usr/bin/env node
/**
 * Агуулах — онлайн сервер
 *
 * Desktop програмтай ижил /api/data, ижил өгөгдлийн формат (lib/store.js).
 * Нэвтрэлттэй: users.json-д бүртгэлтэй хүн л ордог; "ro" эрхтэй нь зөвхөн харна.
 *
 *   Хэрэглэгч нэмэх:   node server/server.js adduser <нэр> <нууц үг> [rw|ro]
 *   Хэрэглэгч устгах:  node server/server.js deluser <нэр>
 *   Жагсаалт:          node server/server.js users
 *   Ажиллуулах:        node server/server.js
 *
 * Орчны хувьсагч:
 *   PORT         — порт (default 3000)
 *   AGULAH_DATA  — өгөгдлийн хавтас (default ./agulah-data)
 *                  <AGULAH_DATA>/data/data.json, backup/, users.json, secret.key
 *
 * Интернэтэд гаргахдаа заавал HTTPS-ээр (Caddy / nginx / хостингийн SSL) ард нь тавина.
 */
const http   = require('http');
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const { createStore }                 = require('../lib/store');
const { createHandler, hashPassword } = require('../lib/http');

const ROOT       = path.resolve(process.env.AGULAH_DATA || path.join(process.cwd(), 'agulah-data'));
const USERS_FILE = path.join(ROOT, 'users.json');
const KEY_FILE   = path.join(ROOT, 'secret.key');
fs.mkdirSync(ROOT, { recursive: true });

function loadUsers() { try { return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')); } catch (e) { return []; } }
function saveUsers(u) { fs.writeFileSync(USERS_FILE, JSON.stringify(u, null, 2), { mode: 0o600 }); }

// ── CLI ─────────────────────────────────────────────────
const [cmd, a1, a2, a3] = process.argv.slice(2);
if (cmd === 'adduser') {
  if (!a1 || !a2) { console.error('Хэрэглээ: adduser <нэр> <нууц үг> [rw|ro]'); process.exit(1); }
  if (a2.length < 8) { console.error('Нууц үг дор хаяж 8 тэмдэгт байх ёстой'); process.exit(1); }
  const users = loadUsers().filter(u => u.name !== a1);
  users.push({ name: a1, role: a3 === 'ro' ? 'ro' : 'rw', ...hashPassword(a2) });
  saveUsers(users);
  console.log(`✓ ${a1} (${a3 === 'ro' ? 'зөвхөн харах' : 'засах эрхтэй'}) хадгалагдлаа`);
  process.exit(0);
}
if (cmd === 'deluser') { saveUsers(loadUsers().filter(u => u.name !== a1)); console.log(`✓ ${a1} устгагдлаа`); process.exit(0); }
if (cmd === 'users')   { loadUsers().forEach(u => console.log(`${u.name}\t${u.role}`)); process.exit(0); }
if (cmd) { console.error('Үл мэдэгдэх команд: ' + cmd); process.exit(1); }

// ── Сервер ──────────────────────────────────────────────
if (!loadUsers().length) {
  // Анхны админыг орчны хувьсагчаар үүсгэж болно (хостинг дээр тохиромжтой)
  const p = process.env.AGULAH_ADMIN_PASS;
  if (p && p.length >= 8) { saveUsers([{ name: process.env.AGULAH_ADMIN_USER || 'admin', role: 'rw', ...hashPassword(p) }]); console.log('✓ Анхны админ үүсгэлээ'); }
  else console.warn('⚠ Хэрэглэгч бүртгэгдээгүй — хэн ч нэвтэрч чадахгүй. Нэмэх:\n  node server/server.js adduser admin <нууц үг> rw');
}
if (!fs.existsSync(KEY_FILE)) fs.writeFileSync(KEY_FILE, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
const secret = fs.readFileSync(KEY_FILE, 'utf8').trim();

const store = createStore(ROOT);
store.dailyBackup();
setInterval(() => store.dailyBackup(), 3600 * 1000);

const onError = (e, where) => { console.error(new Date().toISOString(), where, e.stack || e); try { fs.appendFileSync(path.join(ROOT, 'error.log'), `${new Date().toISOString()} ${where} ${e.stack || e}\n`); } catch (x) {} };
const handler = createHandler({ store, webRoot: path.join(__dirname, '..'), auth: { users: loadUsers, secret }, onError });
const PORT = Number(process.env.PORT) || 3000;
http.createServer(handler).listen(PORT, () => {
  console.log(`✅ Агуулах онлайн сервер: http://localhost:${PORT}`);
  console.log(`   Өгөгдөл: ${store.file}`);
});
