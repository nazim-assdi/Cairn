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


contextBridge.exposeInMainWorld('cairnDesktop', {
  inspect: () => ipcRenderer.invoke('cairn-desktop:inspect'),
  screenshot: () => ipcRenderer.invoke('cairn-desktop:screenshot'),
  performActions: (actions) => ipcRenderer.invoke('cairn-desktop:perform-actions', { actions }),
});


contextBridge.exposeInMainWorld('cairnComputer', {
  getStatus: () => ipcRenderer.invoke('cairn-computer:status'),
  chooseWorkspace: () => ipcRenderer.invoke('cairn-computer:choose-workspace'),
  listFiles: (path) => ipcRenderer.invoke('cairn-computer:list-files', path),
  createDirectory: (path) => ipcRenderer.invoke('cairn-computer:create-directory', path),
  readProjectContext: (path = '') => ipcRenderer.invoke('cairn-computer:read-project-context', path),
  readFile: (path) => ipcRenderer.invoke('cairn-computer:read-file', path),
  writeFile: (input) => ipcRenderer.invoke('cairn-computer:write-file', input),
  runCommand: (command) => ipcRenderer.invoke('cairn-computer:run-command', command),
  openWorkspace: () => ipcRenderer.invoke('cairn-computer:open-workspace'),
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
