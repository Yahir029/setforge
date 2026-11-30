import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type { ImportProgress, LibraryApi, SetForgeApi } from '../shared/ipc'

const library: LibraryApi = {
  pickFolder: () => ipcRenderer.invoke('library:pick-folder'),
  importFolder: (folderPath) => ipcRenderer.invoke('library:import-folder', folderPath),
  getTracks: (query, limit, offset) =>
    ipcRenderer.invoke('library:get-tracks', query, limit, offset),
  getStats: () => ipcRenderer.invoke('library:get-stats'),
  revealTrack: (id) => ipcRenderer.invoke('library:reveal-track', id),
  onImportProgress: (listener) => {
    const handler = (_event: IpcRendererEvent, progress: ImportProgress): void => {
      listener(progress)
    }
    ipcRenderer.on('library:import-progress', handler)
    return () => ipcRenderer.removeListener('library:import-progress', handler)
  }
}

const api: SetForgeApi = {
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    v8: process.versions.v8
  },
  platform: process.platform,
  library
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error('Failed to expose preload API:', error)
  }
} else {
  // Fallback for non-isolated contexts. Should not happen in production.
  Object.assign(window, { electron: electronAPI, api })
}
