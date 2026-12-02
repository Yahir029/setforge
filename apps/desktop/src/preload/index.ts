import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type {
  AnalysisProgress,
  CloudApi,
  CloudSyncProgress,
  CloudSyncResult,
  CloudStatus,
  ImportProgress,
  LibraryApi,
  PlaylistApi,
  SetForgeApi
} from '../shared/ipc'

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const library: LibraryApi = {
  pickFolder: () => ipcRenderer.invoke('library:pick-folder'),
  pickFile: (title, extensions) => ipcRenderer.invoke('library:pick-file', title, extensions),
  openPath: (path) => ipcRenderer.invoke('library:open-path', path),
  revealPath: (path) => ipcRenderer.invoke('library:reveal-path', path),
  openLogs: () => ipcRenderer.invoke('app:open-logs'),
  importFolder: (folderPath) => ipcRenderer.invoke('library:import-folder', folderPath),
  getTracks: (query, limit, offset, folderPath) =>
    ipcRenderer.invoke('library:get-tracks', query, limit, offset, folderPath),
  getFolders: () => ipcRenderer.invoke('library:get-folders'),
  createFolder: (parentPath, name) => ipcRenderer.invoke('library:create-folder', parentPath, name),
  getStats: () => ipcRenderer.invoke('library:get-stats'),
  revealTrack: (id) => ipcRenderer.invoke('library:reveal-track', id),
  getTrackDetail: (id) => ipcRenderer.invoke('library:get-track-detail', id),
  analyzeTracks: (ids = null, force = false) =>
    ipcRenderer.invoke('library:analyze-tracks', ids, force),
  addCuePoint: (trackId, position, label, color) =>
    ipcRenderer.invoke('library:add-cue', trackId, position, label, color),
  updateCuePoint: (id, patch) => ipcRenderer.invoke('library:update-cue', id, patch),
  deleteCuePoint: (id) => ipcRenderer.invoke('library:delete-cue', id),
  exportM3U8: (trackIds) => ipcRenderer.invoke('library:export-m3u8', trackIds),
  exportRekordboxXML: (trackIds) =>
    ipcRenderer.invoke('library:export-rekordbox-xml', trackIds),
  exportTraktorNML: (trackIds) => ipcRenderer.invoke('library:export-traktor-nml', trackIds),
  exportToUSB: (trackIds) => ipcRenderer.invoke('library:export-usb', trackIds),
  onImportProgress: (listener) =>
    subscribe<ImportProgress>('library:import-progress', listener),
  onAnalysisProgress: (listener) =>
    subscribe<AnalysisProgress>('library:analysis-progress', listener)
}

const playlists: PlaylistApi = {
  list: () => ipcRenderer.invoke('playlists:list'),
  create: (name, description) => ipcRenderer.invoke('playlists:create', name, description),
  update: (id, patch) => ipcRenderer.invoke('playlists:update', id, patch),
  remove: (id) => ipcRenderer.invoke('playlists:remove', id),
  addTrack: (playlistId, trackId, position) =>
    ipcRenderer.invoke('playlists:add-track', playlistId, trackId, position),
  removeTrack: (playlistId, trackId) =>
    ipcRenderer.invoke('playlists:remove-track', playlistId, trackId),
  getTracks: (playlistId) => ipcRenderer.invoke('playlists:get-tracks', playlistId),
  listFolders: () => ipcRenderer.invoke('playlist-folders:list'),
  createFolder: (name) => ipcRenderer.invoke('playlist-folders:create', name),
  removeFolder: (id) => ipcRenderer.invoke('playlist-folders:remove', id),
  setFolder: (playlistId, folderId) =>
    ipcRenderer.invoke('playlists:set-folder', playlistId, folderId)
}

const cloud: CloudApi = {
  start: (config) => ipcRenderer.invoke('cloud:start', config),
  status: () => ipcRenderer.invoke('cloud:status'),
  config: () => ipcRenderer.invoke('cloud:config'),
  syncNow: () => ipcRenderer.invoke('cloud:sync'),
  signIn: (email, password) => ipcRenderer.invoke('cloud:sign-in', email, password),
  signInWithGoogle: (idToken) => ipcRenderer.invoke('cloud:sign-in-google', idToken),
  signOut: () => ipcRenderer.invoke('cloud:sign-out'),
  startAutoSync: (intervalMs) => ipcRenderer.invoke('cloud:start-auto-sync', intervalMs),
  stopAutoSync: () => ipcRenderer.invoke('cloud:stop-auto-sync'),
  onSyncProgress: (listener) =>
    subscribe<CloudSyncProgress>('cloud:sync-progress', listener)
}

const api: SetForgeApi = {
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    v8: process.versions.v8
  },
  platform: process.platform,
  library,
  playlists,
  cloud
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
