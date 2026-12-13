/**
 * Агуулах Desktop — Electron main process
 *
 * Өгөгдөл:   C:\Agulah\data\data.json  (+ C:\Agulah\backup\ өдөр бүрийн нөөц)
 *            Шинэчлэл, програм устгахад хөндөгдөхгүй.
 * Шинэчлэл:  GitHub Releases (mrheakup/agulah). Далд татаж, програм хаагдах эсвэл
 *            компьютер 5 минут хөдөлгөөнгүй үед өөрөө суугаад дахин нээгдэнэ.
 * Онлайн:    Тохиргоонд сервер хаяг оруулбал энэ компьютерийн оронд тэр серверт холбогдоно.
 */
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, powerMonitor, net } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs   = require('fs');
const http = require('http');
const { createStore }   = require('./lib/store');
const { createHandler } = require('./lib/http');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

// ── Тохиргоо (%APPDATA%\agulah\config.json) ─────────────
const CFG_DIR  = path.join(app.getPath('appData'), 'agulah');
const CFG_FILE = path.join(CFG_DIR, 'config.json');
function readCfg()  { try { return JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); } catch (e) { return {}; } }
function writeCfg(c) { fs.mkdirSync(CFG_DIR, { recursive: true }); fs.writeFileSync(CFG_FILE, JSON.stringify(c, null, 2)); }

// ── Өгөгдлийн хавтас ────────────────────────────────────
const DEFAULT_ROOT  = process.platform === 'win32' ? 'C:\\Agulah' : path.join(app.getPath('home'), 'Agulah');
const FALLBACK_ROOT = path.join(app.getPath('appData'), 'agulah');
const LEGACY_FILE   = path.join(app.getPath('appData'), 'agulah', 'agulah', 'data.json'); // v1.3 хүртэл

function writable(root) {
  try {
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    const probe = path.join(root, 'data', '.probe');
    fs.writeFileSync(probe, 'ok'); fs.unlinkSync(probe);
    return true;
  } catch (e) { return false; }
}

function resolveRoot() {
  const c = readCfg();
  for (const r of [c.dataDir, DEFAULT_ROOT, FALLBACK_ROOT]) if (r && writable(r)) return r;
  return FALLBACK_ROOT;
}

function migrateLegacy(store) {
  // v1.3-ийн AppData дахь өгөгдлийг шинэ хавтас руу нэг удаа хуулна (хуучныг устгахгүй)
  if (fs.existsSync(store.file) || !fs.existsSync(LEGACY_FILE)) return;
  try {
    JSON.parse(fs.readFileSync(LEGACY_FILE, 'utf8'));
    fs.copyFileSync(LEGACY_FILE, store.file);
    fs.copyFileSync(LEGACY_FILE, path.join(store.backupDir, 'data-v1.3-хуучин.json'));
  } catch (e) {}
}

let store, server, port, win;
let updState = { state: 'idle', current: app.getVersion() };

// ── Цонх ────────────────────────────────────────────────
function localUrl() { return `http://127.0.0.1:${port}/agulah.html`; }

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600,
    title: 'KH Stock — КЭЙ ЭЙЧ ИНТЕРНЭШНЬЛ ХХК',
    icon: path.join(__dirname, 'build', 'icon.png'),
    show: false,
    backgroundColor: '#f3f2fa',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank' || url.startsWith(`http://127.0.0.1:${port}`)) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });

  win.once('ready-to-show', () => win.show());
  win.webContents.on('did-finish-load', () => sendUpd({}));

  // Онлайн сервертэй холбогдож чадаагүй бол энэ компьютерийн өгөгдлөөр нээх санал
  win.webContents.on('did-fail-load', async (e, code, desc, url, isMain) => {
    if (!isMain || code === -3 || url.startsWith(`http://127.0.0.1:${port}`)) return;
    const r = await dialog.showMessageBox(win, {
      type: 'warning',
      message: 'Онлайн сервертэй холбогдож чадсангүй.',
      detail: `${url}\n${desc}\n\nИнтернэт холболтоо шалгана уу.`,
      buttons: ['Дахин оролдох', 'Энэ компьютерийн өгөгдлөөр нээх'],
      defaultId: 0, cancelId: 1,
    });
    if (r.response === 0) win.loadURL(url); else win.loadURL(localUrl());
  });

  // Хаахын өмнө хадгалагдаагүй өөрчлөлтийг бичнэ
  let flushed = false;
  win.on('close', e => {
    if (flushed) return;
    e.preventDefault();
    const done = () => { flushed = true; if (!win.isDestroyed()) win.close(); };
    const t = setTimeout(done, 4000);
    win.webContents.executeJavaScript('window.__flushSave ? window.__flushSave() : true')
      .catch(() => {}).finally(() => { clearTimeout(t); done(); });
  });

  const remote = (readCfg().serverUrl || '').trim();
  win.loadURL(remote || localUrl());

  win.webContents.on('before-input-event', (_, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12') win.webContents.toggleDevTools();
    if (input.key === 'F5')  win.webContents.reload();
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Програм', submenu: [
      { label: 'Шинэчлэл шалгах', click: () => checkUpdates(true) },
      { label: 'Өгөгдлийн хавтас нээх', click: () => shell.openPath(store.root) },
      { type: 'separator' },
      { label: `Хувилбар ${app.getVersion()}`, enabled: false },
      { type: 'separator' },
      { role: 'quit', label: 'Гарах' },
    ]},
    { label: 'Харагдац', submenu: [
      { role: 'reload', label: 'Дахин ачаалах' },
      { role: 'zoomIn', label: 'Томруулах' },
      { role: 'zoomOut', label: 'Жижигрүүлэх' },
      { role: 'resetZoom', label: 'Анхны хэмжээ' },
      { role: 'togglefullscreen', label: 'Бүтэн дэлгэц' },
    ]},
  ]));
}

// ── Автомат шинэчлэл ────────────────────────────────────
let manualCheck = false;
function sendUpd(s) {
  updState = { ...updState, ...s };
  if (win && !win.isDestroyed()) win.webContents.send('upd', updState);
}

autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true; // хаахад чимээгүй суна
autoUpdater.on('checking-for-update', () => sendUpd({ state: 'checking' }));
autoUpdater.on('update-available',  i => sendUpd({ state: 'downloading', version: i.version, percent: 0 }));
autoUpdater.on('update-not-available', () => {
  sendUpd({ state: 'latest' });
  if (manualCheck && win) dialog.showMessageBox(win, { message: `Хамгийн сүүлийн хувилбар (${app.getVersion()}) суусан байна.` });
  manualCheck = false;
});
autoUpdater.on('download-progress', p => sendUpd({ state: 'downloading', percent: Math.round(p.percent) }));
autoUpdater.on('update-downloaded', i => sendUpd({ state: 'ready', version: i.version }));
autoUpdater.on('error', e => {
  sendUpd({ state: 'error', message: String((e && e.message) || e).slice(0, 200) });
  if (manualCheck && win) dialog.showMessageBox(win, { type: 'warning', message: 'Шинэчлэл шалгаж чадсангүй. Интернэт холболтоо шалгана уу.' });
  manualCheck = false;
});

function checkUpdates(manual) {
  manualCheck = !!manual;
  if (!app.isPackaged) { sendUpd({ state: 'dev' }); return; }
  autoUpdater.checkForUpdates().catch(e => sendUpd({ state: 'error', message: String(e.message || e).slice(0, 200) }));
}

function installNow() {
  // Хадгалаагүй өөрчлөлтийг бичээд, чимээгүй суулгаж, дахин нээнэ
  const go = () => setImmediate(() => autoUpdater.quitAndInstall(true, true));
  if (!win || win.isDestroyed()) return go();
  win.webContents.executeJavaScript('window.__flushSave ? window.__flushSave() : true').catch(() => {}).finally(go);
}

// Програм өдөржин нээлттэй байдаг тул: шинэ хувилбар бэлэн + компьютер 5 мин хөдөлгөөнгүй → өөрөө суулгана
setInterval(() => {
  if (updState.state === 'ready' && powerMonitor.getSystemIdleTime() >= 300) installNow();
}, 60 * 1000);

// ── IPC ─────────────────────────────────────────────────
// ── Онлайн мэдээлэл (самбарт): цаг агаар, мэдээ, зурхай ───
const NET_OK = /^https:\/\/(api\.open-meteo\.com|air-quality-api\.open-meteo\.com|ikon\.mn|www\.ikon\.mn)\//;
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
ipcMain.handle('net-get', async (e, url) => {
  if (!NET_OK.test(String(url))) throw new Error('Зөвшөөрөгдөөгүй хаяг');
  const r = await withTimeout(net.fetch(url, { headers: { 'User-Agent': 'KH-Stock/' + app.getVersion() } }), 15000);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.text();
});
const ZK_URL = 'https://gogo.mn/horoscope';
let zkCache = { day: '', text: '' };
ipcMain.handle('zurkhai', async (e, force) => {
  const day = new Date().toDateString();
  if (!force && zkCache.day === day && zkCache.text) return zkCache.text;
  const w = new BrowserWindow({ show: false, width: 1200, height: 1600, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  w.webContents.setAudioMuted(true);
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    await withTimeout(w.loadURL(ZK_URL), 25000).catch(() => {});
    let txt = '';
    for (let i = 0; i < 18; i++) {
      await new Promise(r => setTimeout(r, 1000));
      txt = await w.webContents.executeJavaScript('document.body ? document.body.innerText : ""').catch(() => '');
      if (txt && txt.length > 300 && !/уншиж байна/i.test(txt)) break;
    }
    zkCache = { day, text: txt };
    return txt;
  } finally { if (!w.isDestroyed()) w.destroy(); }
});
ipcMain.handle('open-zurkhai', () => {
  const w = new BrowserWindow({ width: 1000, height: 900, title: 'Өдрийн зурхай — gogo.mn', icon: path.join(__dirname, 'build', 'icon.png'), autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  w.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  w.loadURL(ZK_URL);
  return true;
});

ipcMain.handle('get-version',      () => app.getVersion());
ipcMain.handle('get-data-path',    () => store.file);
ipcMain.handle('open-data-folder', () => shell.openPath(store.root));
ipcMain.handle('open-backup-folder', () => shell.openPath(store.backupDir));
ipcMain.handle('get-config', () => {
  const c = readCfg();
  return { dataRoot: store.root, dataFile: store.file, backupDir: store.backupDir, defaultRoot: DEFAULT_ROOT, serverUrl: c.serverUrl || '', version: app.getVersion() };
});
ipcMain.handle('check-update',   () => { checkUpdates(true); return true; });

// Хадгалж чадаагүй өөрчлөлтийн нөөц — өгөгдлийн хавтсаас тусдаа (AppData) газар
const PENDING = path.join(app.getPath('userData'), 'pending-save.json');
ipcMain.handle('pending-save', (e, json) => { try { fs.writeFileSync(PENDING + '.tmp', json, 'utf8'); fs.renameSync(PENDING + '.tmp', PENDING); return true; } catch (x) { try { fs.writeFileSync(PENDING, json, 'utf8'); return true; } catch (y) { return false; } } });
ipcMain.handle('pending-read',  () => { try { return fs.existsSync(PENDING) ? fs.readFileSync(PENDING, 'utf8') : null; } catch (x) { return null; } });
ipcMain.handle('pending-clear', () => { try { if (fs.existsSync(PENDING)) fs.renameSync(PENDING, PENDING.replace('.json', '-' + Date.now() + '.old.json')); } catch (x) {} return true; });
// Оношлогоо: өгөгдлийн хэмжээ, сүүлийн алдаанууд
ipcMain.handle('diag', () => {
  const st = f => { try { return fs.statSync(f).size; } catch (e) { return 0; } };
  let log = '';
  try { const f = path.join(store.root, 'error.log'); if (fs.existsSync(f)) { const b = fs.readFileSync(f, 'utf8'); log = b.slice(-6000); } } catch (e) {}
  return { dataFile: store.file, dataSize: st(store.file), pending: fs.existsSync(PENDING), errorLog: log, version: app.getVersion() };
});
ipcMain.handle('install-update', () => { installNow(); return true; });

ipcMain.handle('change-data-dir', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Өгөгдөл хадгалах хавтас сонгох', properties: ['openDirectory', 'createDirectory'], defaultPath: store.root });
  if (r.canceled || !r.filePaths[0]) return { ok: false };
  const newRoot = r.filePaths[0];
  if (path.resolve(newRoot) === path.resolve(store.root)) return { ok: false };
  if (!writable(newRoot)) { dialog.showMessageBox(win, { type: 'error', message: 'Энэ хавтаст бичих эрхгүй байна.' }); return { ok: false }; }
  const target = path.join(newRoot, 'data', 'data.json');
  if (fs.existsSync(target)) {
    const a = await dialog.showMessageBox(win, { type: 'question', message: 'Сонгосон хавтаст өгөгдөл аль хэдийн байна.', buttons: ['Тэр өгөгдлийг ашиглах', 'Одоогийнхоор дарж бичих', 'Болих'], cancelId: 2 });
    if (a.response === 2) return { ok: false };
    if (a.response === 1) fs.copyFileSync(store.file, target);
  } else if (fs.existsSync(store.file)) {
    fs.copyFileSync(store.file, target);
  }
  const c = readCfg(); c.dataDir = newRoot; writeCfg(c);
  app.relaunch(); app.quit();
  return { ok: true };
});

ipcMain.handle('set-server-url', (e, raw) => {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (s && !/^https?:\/\/[^\s]+$/i.test(s)) return { ok: false, error: 'Хаяг http:// эсвэл https://-ээр эхлэх ёстой' };
  const c = readCfg(); c.serverUrl = s; writeCfg(c);
  win.loadURL(s || localUrl());
  return { ok: true };
});

// ── Эхлэл ───────────────────────────────────────────────
if (gotLock) {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  app.whenReady().then(() => {
    store = createStore(resolveRoot());
    migrateLegacy(store);
    store.dailyBackup();

    // Алдааг C:\Agulah\error.log-д бичнэ (хадгалалтын асуудлыг оношлоход)
    const onError = (e, where) => {
      try { fs.appendFileSync(path.join(store.root, 'error.log'), `${new Date().toISOString()} v${app.getVersion()} ${where} ${e.code || ''} ${e.stack || e}\n`); } catch (x) {}
    };
    server = http.createServer(createHandler({ store, webRoot: __dirname, auth: null, onError, maxBody: 600 * 1024 * 1024 }));
    const start = p => server.listen(p, '127.0.0.1');
    server.on('listening', () => {
      port = server.address().port;
      createWindow();
      setTimeout(() => checkUpdates(false), 4000);
      setInterval(() => checkUpdates(false), 4 * 3600 * 1000);
    });
    server.on('error', e => { if (e.code === 'EADDRINUSE' && !port) start(0); }); // 3737 эзлэгдсэн бол чөлөөт порт
    start(3737);
  });

  app.on('window-all-closed', () => { if (server) server.close(); app.quit(); });
}
