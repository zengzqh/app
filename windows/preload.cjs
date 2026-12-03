const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktopWebDav', {
  request: (opts) => ipcRenderer.invoke('dav:request', opts),
  pickAndUpload: (opts) => ipcRenderer.invoke('dav:upload', opts),
  download: (opts) => ipcRenderer.invoke('dav:download', opts),
  remoteUpload: (opts) => ipcRenderer.invoke('dav:remote', opts),
  addListener: async (_event, cb) => {
    const handler = (_event, data) => cb(data);
    ipcRenderer.on('dav:progress', handler);
    return { remove: async () => ipcRenderer.removeListener('dav:progress', handler) };
  },
});
