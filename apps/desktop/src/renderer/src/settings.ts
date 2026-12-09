export interface AppSettings {
  name: string
  email: string
  subscription: string
  lastSync: string
  automaticUpdates: boolean
  confirmBeforeQuit: boolean
  enableLogs: boolean
  autoPlay: boolean
  gatePlaybackWhenPaused: boolean
  quantizeCues: boolean
  orderPlaylistsAlphanumerically: boolean
  showRecentlyAdded: string
  keyDisplayFormat: string
  fontSize: string
  contrast: string
  selectiveUpload: boolean
  skipUploadTracks: boolean
  simultaneousAnalysis: number
  keyAnalysis: string
  bpmDetectionRange: string
  watchFolder: boolean
  watchFolderPath: string
  excludeTracksUnder10s: boolean
  excludeSeratoCues: boolean
  excludeDuplicateSeratoMarkers: boolean
  excludeMikCues: boolean
  importFoldersAsPlaylists: boolean
  autoAddCueOnFirstBeat: boolean
  fetchOnlineMetadata: boolean
  autoExport: boolean
  autoExportFolder: string
  autoExportFormat: string
  mp3OffsetFix: boolean
  excludeAutoGridCues: boolean
  exportVdjLegacyPlaylists: boolean
  numberOfBackups: string
  downloadAllCloudTracks: boolean
}

export const DEFAULT_SETTINGS: AppSettings = {
  name: 'DJ SetForge',
  email: 'dj@setforge.app',
  subscription: 'Plan local',
  lastSync: 'Nunca',
  automaticUpdates: true,
  confirmBeforeQuit: true,
  enableLogs: true,
  autoPlay: true,
  gatePlaybackWhenPaused: true,
  quantizeCues: true,
  orderPlaylistsAlphanumerically: false,
  showRecentlyAdded: '1 week',
  keyDisplayFormat: 'Open',
  fontSize: 'Normal',
  contrast: 'Dark Mode',
  selectiveUpload: false,
  skipUploadTracks: false,
  simultaneousAnalysis: 3,
  keyAnalysis: 'Fastest',
  bpmDetectionRange: 'None',
  watchFolder: false,
  watchFolderPath: '',
  excludeTracksUnder10s: true,
  excludeSeratoCues: false,
  excludeDuplicateSeratoMarkers: false,
  excludeMikCues: false,
  importFoldersAsPlaylists: true,
  autoAddCueOnFirstBeat: false,
  fetchOnlineMetadata: true,
  autoExport: false,
  autoExportFolder: '',
  autoExportFormat: 'Playlist M3U',
  mp3OffsetFix: false,
  excludeAutoGridCues: false,
  exportVdjLegacyPlaylists: false,
  numberOfBackups: '10',
  downloadAllCloudTracks: false
}

export const SETTINGS_STORAGE_KEY = 'setforge.settings.v1'

export function loadSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY)
    if (!raw) return DEFAULT_SETTINGS
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<AppSettings>) }
  } catch {
    return DEFAULT_SETTINGS
  }
}
