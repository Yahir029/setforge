import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type {
  AnalysisProgress,
  ImportProgress,
  LibraryApi,
  SetForgeApi
} from '../shared/ipc'

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const library: LibraryApi = {
  pickFolder: () => ipcRenderer.invoke('library:pick-folder'),
  importFolder: (folderPath) => ipcRenderer.invoke('library:import-folder', folderPath),
  getTracks: (query, limit, offset) =>
    ipcRenderer.invoke('library:get-tracks', query, limit, offset),
  getStats: () => ipcRenderer.invoke('library:get-stats'),
  revealTrack: (id) => ipcRenderer.invoke('library:reveal-track', id),
  getTrackDetail: (id) => ipcRenderer.invoke('library:get-track-detail', id),
  analyzeTracks: (ids = null, force = false) =>
    ipcRenderer.invoke('library:analyze-tracks', ids, force),
  addCuePoint: (trackId, position, label, color) =>
    ipcRenderer.invoke('library:add-cue', trackId, position, label, color),
  updateCuePoint: (id, patch) => ipcRenderer.invoke('library:update-cue', id, patch),
  deleteCuePoint: (id) => ipcRenderer.invoke('library:delete-cue', id),
  onImportProgress: (listener) =>
    subscribe<ImportProgress>('library:import-progress', listener),
  onAnalysisProgress: (listener) =>
    subscribe<AnalysisProgress>('library:analysis-progress', listener)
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
