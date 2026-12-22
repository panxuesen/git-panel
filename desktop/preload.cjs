const { contextBridge, ipcRenderer } = require('electron')

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('gitPanelStartup', {
    getState: () => ipcRenderer.invoke('startup:get-state'),
    onState: callback => ipcRenderer.on('startup:state', (_, state) => callback(state)),
    retry: () => ipcRenderer.send('startup:retry'),
    openLog: () => ipcRenderer.send('startup:open-log'),
  })
}
