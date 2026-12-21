import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type {
  AccessApi,
  AnalysisProgress,
  AppPaths,
  BackupsApi,
  CloudApi,
  CloudSyncProgress,
  CloudSyncResult,
  CloudStatus,
  DriveInfo,
  ExportNowRequest,
  ImportProgress,
  LibraryApi,
  PlaylistApi,
  SetForgeApi,
  SystemApi,
  UpdateStatus,
  UpdatesApi
} from '../shared/ipc'

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const library: LibraryApi = {
  pickFolder: (title) => ipcRenderer.invoke('library:pick-folder', title),
  pickFile: (title, extensions) => ipcRenderer.invoke('library:pick-file', title, extensions),
  pickSaveFile: (title, defaultPath, extensions) =>
    ipcRenderer.invoke('library:pick-save-file', title, defaultPath, extensions),
  openPath: (path) => ipcRenderer.invoke('library:open-path', path),
  revealPath: (path) => ipcRenderer.invoke('library:reveal-path', path),
  openLogs: () => ipcRenderer.invoke('app:open-logs'),
  setEnableLogs: (enabled: boolean) => ipcRenderer.invoke('app:set-enable-logs', enabled),
  importFolder: (folderPath, options) => ipcRenderer.invoke('library:import-folder', folderPath, options),
  importM3U: (filePath, options) => ipcRenderer.invoke('library:import-m3u', filePath, options),
  getTracks: (query, limit, offset, folderPath) =>
    ipcRenderer.invoke('library:get-tracks', query, limit, offset, folderPath),
  getFolders: () => ipcRenderer.invoke('library:get-folders'),
  createFolder: (parentPath, name) => ipcRenderer.invoke('library:create-folder', parentPath, name),
  deleteFolder: (folderPath) => ipcRenderer.invoke('library:delete-folder', folderPath),
  excludeFolder: (folderPath) => ipcRenderer.invoke('library:exclude-folder', folderPath),
  getStats: () => ipcRenderer.invoke('library:get-stats'),
  getInsights: () => ipcRenderer.invoke('library:get-insights'),
  getDistributions: () => ipcRenderer.invoke('library:get-distributions'),
  revealTrack: (id) => ipcRenderer.invoke('library:reveal-track', id),
  downloadTrack: (id) => ipcRenderer.invoke('library:download-track', id),
  deleteTrack: (id, opts) => ipcRenderer.invoke('library:delete-track', id, opts),
  cloudDeleteTrack: (id) => ipcRenderer.invoke('library:cloud-delete-track', id),
  clearLocalTrack: (id) => ipcRenderer.invoke('library:clear-local-track', id),
  getTrackDetail: (id) => ipcRenderer.invoke('library:get-track-detail', id),
  updateTrackMeta: (id, patch) => ipcRenderer.invoke('library:update-track-meta', id, patch),
  updateTrackBeatgrid: (id, patch) => ipcRenderer.invoke('library:update-track-beatgrid', id, patch),
  incrementPlayCount: (id) => ipcRenderer.invoke('library:increment-play-count', id),
  analyzeTracks: (ids = null, force = false, options) =>
    ipcRenderer.invoke('library:analyze-tracks', ids, force, options),
  backfillArtwork: (limit) => ipcRenderer.invoke('library:backfill-artwork', limit),
  addCuePoint: (trackId, position, label, color) =>
    ipcRenderer.invoke('library:add-cue', trackId, position, label, color),
  updateCuePoint: (id, patch) => ipcRenderer.invoke('library:update-cue', id, patch),
  deleteCuePoint: (id) => ipcRenderer.invoke('library:delete-cue', id),
  exportM3U8: (trackIds) => ipcRenderer.invoke('library:export-m3u8', trackIds),
  autoExport: (options) => ipcRenderer.invoke('library:auto-export', options),
  exportRekordboxXML: (trackIds) =>
    ipcRenderer.invoke('library:export-rekordbox-xml', trackIds),
  exportTraktorNML: (trackIds) => ipcRenderer.invoke('library:export-traktor-nml', trackIds),
  exportToUSB: (trackIds) => ipcRenderer.invoke('library:export-usb', trackIds),
  getFavouriteCount: () => ipcRenderer.invoke('library:favourite-count'),
  exportNow: (request: ExportNowRequest) => ipcRenderer.invoke('library:export-now', request),
  onImportProgress: (listener) =>
    subscribe<ImportProgress>('library:import-progress', listener),
  onAnalysisProgress: (listener) =>
    subscribe<AnalysisProgress>('library:analysis-progress', listener),
  onLibraryChanged: (listener) =>
    subscribe<string>('library:library-changed', listener)
}

const playlists: PlaylistApi = {
  list: () => ipcRenderer.invoke('playlists:list'),
  create: (name, description) => ipcRenderer.invoke('playlists:create', name, description),
  createSmart: (name, rules) => ipcRenderer.invoke('playlists:create-smart', name, rules),
  updateSmart: (id, patch) => ipcRenderer.invoke('playlists:update-smart', id, patch),
  getSmartRules: (id) => ipcRenderer.invoke('playlists:get-smart-rules', id),
  duplicate: (id) => ipcRenderer.invoke('playlists:duplicate', id),
  update: (id, patch) => ipcRenderer.invoke('playlists:update', id, patch),
  remove: (id, opts) => ipcRenderer.invoke('playlists:remove', id, opts),
  addTrack: (playlistId, trackId, position) =>
    ipcRenderer.invoke('playlists:add-track', playlistId, trackId, position),
  removeTrack: (playlistId, trackId) =>
    ipcRenderer.invoke('playlists:remove-track', playlistId, trackId),
  getTracks: (playlistId) => ipcRenderer.invoke('playlists:get-tracks', playlistId),
  listFolders: () => ipcRenderer.invoke('playlist-folders:list'),
  createFolder: (name) => ipcRenderer.invoke('playlist-folders:create', name),
  removeFolder: (id, opts) => ipcRenderer.invoke('playlist-folders:remove', id, opts),
  setFolder: (playlistId, folderId) =>
    ipcRenderer.invoke('playlists:set-folder', playlistId, folderId)
}

const access: AccessApi = {
  status: () => ipcRenderer.invoke('access:status'),
  login: (email, password) => ipcRenderer.invoke('access:login', email, password),
  register: (input) => ipcRenderer.invoke('access:register', input),
  loginWithGoogle: (input) => ipcRenderer.invoke('access:login-google', input),
  resetPassword: (email) => ipcRenderer.invoke('access:reset-password', email),
  changePassword: (currentPassword, newPassword) =>
    ipcRenderer.invoke('access:change-password', currentPassword, newPassword),
  signOut: () => ipcRenderer.invoke('access:sign-out'),
  deleteAccount: () => ipcRenderer.invoke('access:delete-account')
}

const cloud: CloudApi = {
  start: (config) => ipcRenderer.invoke('cloud:start', config),
  status: () => ipcRenderer.invoke('cloud:status'),
  config: () => ipcRenderer.invoke('cloud:config'),
  connect: () => ipcRenderer.invoke('cloud:connect'),
  syncNow: () => ipcRenderer.invoke('cloud:sync'),
  signInWithGoogle: (idToken, driveAccessToken) =>
    ipcRenderer.invoke('cloud:sign-in-google', idToken, driveAccessToken),
  connectDriveOAuth: () => ipcRenderer.invoke('cloud:connect-drive-oauth'),
  hasGoogleOAuth: () => ipcRenderer.invoke('cloud:has-google-oauth'),
  signOut: () => ipcRenderer.invoke('cloud:sign-out'),
  startAutoSync: (intervalMs) => ipcRenderer.invoke('cloud:start-auto-sync', intervalMs),
  stopAutoSync: () => ipcRenderer.invoke('cloud:stop-auto-sync'),
  openDownloadFolder: () => ipcRenderer.invoke('cloud:open-download-folder'),
  clearDownloads: () => ipcRenderer.invoke('cloud:clear-downloads'),
  driveQuota: () => ipcRenderer.invoke('cloud:drive-quota'),
  downloadStatus: () => ipcRenderer.invoke('cloud:download-status'),
  verifyDownloads: () => ipcRenderer.invoke('cloud:verify-downloads'),
  cleanupOrphanDownloads: () => ipcRenderer.invoke('cloud:cleanup-orphan-downloads'),
  flattenDownloads: () => ipcRenderer.invoke('cloud:flatten-downloads'),
  setOptions: (options) => ipcRenderer.invoke('cloud:set-options', options),
  onSyncProgress: (listener) =>
    subscribe<CloudSyncProgress>('cloud:sync-progress', listener),
  onStatus: (listener) => subscribe<CloudStatus>('cloud:status', listener)
}

const backups: BackupsApi = {
  list: () => ipcRenderer.invoke('backups:list'),
  openFolder: () => ipcRenderer.invoke('backups:open-folder'),
  create: (options) => ipcRenderer.invoke('backups:create', options),
  restore: (name) => ipcRenderer.invoke('backups:restore', name),
  remove: (name) => ipcRenderer.invoke('backups:delete', name)
}

const system: SystemApi = {
  paths: () => ipcRenderer.invoke('system:paths'),
  listDrives: () => ipcRenderer.invoke('system:list-drives'),
  getDiskFree: () => ipcRenderer.invoke('system:disk-free'),
  setConfirmQuit: (enabled) => ipcRenderer.invoke('system:set-confirm-quit', enabled)
}

const updates: UpdatesApi = {
  getStatus: () => ipcRenderer.invoke('updates:status'),
  check: () => ipcRenderer.invoke('updates:check'),
  download: () => ipcRenderer.invoke('updates:download'),
  install: () => ipcRenderer.invoke('updates:install'),
  openReleasePage: () => ipcRenderer.invoke('updates:open-release-page'),
  onStatus: (listener) => subscribe<UpdateStatus>('updates:status', listener)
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
  access,
  cloud,
  backups,
  system,
  updates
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
