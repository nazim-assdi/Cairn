const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cairnLlm', {
  load: () => ipcRenderer.invoke('cairn-llm:load'),
  generate: (payload) => ipcRenderer.invoke('cairn-llm:generate', payload),
  interrupt: () => ipcRenderer.send('cairn-llm:interrupt'),
  onEvent: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('cairn-llm:event', listener);
    return () => ipcRenderer.removeListener('cairn-llm:event', listener);
  },
});
