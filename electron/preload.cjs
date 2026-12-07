const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('plan3d', {
  openPlan: () => ipcRenderer.invoke('open-plan'),
  openProject: () => ipcRenderer.invoke('open-project'),
  openIfc: () => ipcRenderer.invoke('open-ifc'),
  saveFile: (defaultName, filters, data) => ipcRenderer.invoke('save-file', { defaultName, filters, data }),
  writeProject: (filePath, data) => ipcRenderer.invoke('write-project', { filePath, data }),
  setUnsaved: (v) => ipcRenderer.send('set-unsaved', !!v),
  closeNow: () => ipcRenderer.send('close-now'),
  // Keep working at full speed while the window is behind others (long renders).
  setBackgroundThrottling: (v) => ipcRenderer.send('set-throttling', !!v),
  savePdf: (html, defaultName, pageSize) => ipcRenderer.invoke('save-pdf', { html, defaultName, pageSize }),
  onMenu: (cb) => {
    const h = (_e, ch) => cb(ch);
    ipcRenderer.on('menu', h);
    return () => ipcRenderer.removeListener('menu', h);
  },
});
