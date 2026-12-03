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


contextBridge.exposeInMainWorld('cairnGitHub', {
  getStatus: () => ipcRenderer.invoke('cairn-github:status'),
  connect: (token) => ipcRenderer.invoke('cairn-github:connect', token),
  disconnect: () => ipcRenderer.invoke('cairn-github:disconnect'),
  listRepos: () => ipcRenderer.invoke('cairn-github:repos'),
  listFiles: (owner, repo, path, branch) => ipcRenderer.invoke('cairn-github:files', { owner, repo, path, branch }),
  readFile: (owner, repo, path, branch) => ipcRenderer.invoke('cairn-github:read-file', { owner, repo, path, branch }),
  saveFile: (input) => ipcRenderer.invoke('cairn-github:save-file', input),
});
