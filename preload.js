/**
 * Preload — renderer процесст аюулгүйгээр API нээх
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  getVersion:       () => ipcRenderer.invoke('get-version'),
  getDataPath:      () => ipcRenderer.invoke('get-data-path'),
  getConfig:        () => ipcRenderer.invoke('get-config'),
  openDataFolder:   () => ipcRenderer.invoke('open-data-folder'),
  openBackupFolder: () => ipcRenderer.invoke('open-backup-folder'),
  changeDataDir:    () => ipcRenderer.invoke('change-data-dir'),
  setServerUrl:     url => ipcRenderer.invoke('set-server-url', url),
  checkUpdate:      () => ipcRenderer.invoke('check-update'),
  installUpdate:    () => ipcRenderer.invoke('install-update'),
  onUpdate:         cb => ipcRenderer.on('upd', (e, s) => cb(s)),
  pendingSave:      json => ipcRenderer.invoke('pending-save', json),
  pendingRead:      () => ipcRenderer.invoke('pending-read'),
  pendingClear:     () => ipcRenderer.invoke('pending-clear'),
  diag:             () => ipcRenderer.invoke('diag'),
  netGet:           url => ipcRenderer.invoke('net-get', url),
  zurkhai:          force => ipcRenderer.invoke('zurkhai', force),
  openZurkhai:      () => ipcRenderer.invoke('open-zurkhai'),
});
