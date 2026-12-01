/**
 * Өгөгдлийн сан — нэг JSON файл, хувилбарын дугаар (_rev), өдөр бүрийн нөөц.
 * Desktop програм (main.js) болон онлайн сервер (server/server.js) хоёулаа үүнийг ашиглана.
 *
 *   <root>/data/data.json        ← гол өгөгдөл
 *   <root>/data/data.bak.json    ← сүүлийн хадгалалтын өмнөх хувилбар
 *   <root>/backup/data-YYYY-MM-DD.json ← өдөр бүрийн нөөц (сүүлийн KEEP_DAYS өдөр)
 */
const fs   = require('fs');
const path = require('path');

const KEEP_DAYS = 60;

// Windows дээр вирусын эсрэг програм / OneDrive файлыг түр барьж байвал rename EPERM/EBUSY өгнө — хэд хэдэн удаа оролдоно
function sleepMs(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (e) {} }
function replaceFile(tmp, file) {
  let last;
  for (let i = 0; i < 6; i++) {
    try { fs.renameSync(tmp, file); return; }
    catch (e) { last = e; if (!['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) break; sleepMs(50 * (i + 1)); }
  }
  // Сүүлийн арга: шууд хуулж бичих
  try { fs.copyFileSync(tmp, file); try { fs.unlinkSync(tmp); } catch (e) {} return; } catch (e) { throw last || e; }
}

function createStore(root) {
  const dataDir   = path.join(root, 'data');
  const backupDir = path.join(root, 'backup');
  fs.mkdirSync(dataDir,   { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });

  const file = path.join(dataDir, 'data.json');
  let rev = null; // санах ойд хадгалсан одоогийн хувилбар

  function read() {
    if (!fs.existsSync(file)) { rev = 0; return { _rev: 0 }; }
    const d = JSON.parse(fs.readFileSync(file, 'utf8')); // эвдэрсэн бол алдаа шиднэ — дарж бичихгүйн тулд
    if (typeof d._rev !== 'number') d._rev = 0;
    rev = d._rev;
    return d;
  }

  function currentRev() {
    if (rev === null) { try { read(); } catch (e) { rev = 0; } }
    return rev;
  }

  function dailyBackup() {
    const day = new Date().toISOString().slice(0, 10);
    const target = path.join(backupDir, `data-${day}.json`);
    if (!fs.existsSync(target) && fs.existsSync(file)) {
      try { fs.copyFileSync(file, target); } catch (e) {}
    }
    try {
      const old = fs.readdirSync(backupDir).filter(f => /^data-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
      old.slice(0, Math.max(0, old.length - KEEP_DAYS)).forEach(f => { try { fs.unlinkSync(path.join(backupDir, f)); } catch (e) {} });
    } catch (e) {}
  }

  /**
   * baseRev: клиентийн уншсан хувилбар. Өөр хүн хооронд нь хадгалсан бол { conflict:true }.
   * baseRev байхгүй (хуучин клиент) бол шалгахгүй.
   */
  function write(data, baseRev, who) {
    const cur = currentRev();
    if (typeof baseRev === 'number' && baseRev !== cur) return { ok: false, conflict: true, rev: cur };
    dailyBackup();
    const out = Object.assign({}, data, { _rev: cur + 1, _savedAt: new Date().toISOString(), _savedBy: who || '' });
    if (fs.existsSync(file)) { try { fs.copyFileSync(file, file.replace(/\.json$/, '.bak.json')); } catch (e) {} }
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out), 'utf8');
    replaceFile(tmp, file);
    rev = out._rev;
    return { ok: true, rev };
  }

  return { root, dataDir, backupDir, file, read, write, currentRev, dailyBackup };
}

module.exports = { createStore };
