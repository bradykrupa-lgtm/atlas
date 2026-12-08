// Bridge for Atlas's own pages (atlas://...). Web pages get nothing from this file:
// it only exposes the API when the page really is an Atlas page, and the main process checks again.
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'atlas:' && location.host === 'app') {
  contextBridge.exposeInMainWorld('atlas', {
    api: (method, path, body) => ipcRenderer.invoke('api', method, path, body),
    open: (url, newTab = false) => ipcRenderer.invoke('api', 'POST', '/api/open', { url, newTab }),
    onChanged: (fn) => ipcRenderer.on('changed', (e, what) => fn(what)),
  });
}
