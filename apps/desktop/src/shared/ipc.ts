import type { FirebaseSyncConfig, SyncStatus } from '@setforge/sync'
import type {
  CuePoint,
  ExportResult,
  LibraryStats,
  PlaylistFolderSummary,
  PlaylistSummary,
  SyncState,
  Track
} from '@setforge/core'

export interface ImportProgress {
  phase: 'scanning' | 'importing' | 'uploading-to-drive' | 'done'
  processed: number
  total: number
  currentFile?: string
}

export interface ImportSummary {
  total: number
  imported: number
  updated: number
  failed: number
  errors: string[]
}

export interface LibraryPage {
  tracks: Track[]
  total: number
}

export interface LibraryFolder {
  name: string
  path: string
  trackCount: number
  children: LibraryFolder[]
  syncStatus?: 'local' | 'pending' | 'synced'
}

export interface AnalysisProgress {
  phase: 'starting' | 'analyzing' | 'metadata' | 'done'
  index: number
  total: number
  trackId?: string
  title?: string
}

export interface AnalysisSummary {
  total: number
  analyzed: number
  failed: number
  errors: string[]
  /** Tracks whose genre/year/label/rating/comment were completed online. */
  metadata: number
  /** Tracks that received cover art from the local file or an online catalogue. */
  artwork: number
}

export interface TrackDetail {
  track: Track
  cuePoints: CuePoint[]
}

export interface TrackMetaPatch {
  isFavourite?: boolean
  trackColor?: string | null
  title?: string
  artist?: string
  album?: string | null
  albumArtist?: string | null
  genre?: string | null
  label?: string | null
  comment?: string | null
  composer?: string | null
  remixer?: string | null
  grouping?: string | null
  tags?: string | null
  kind?: string | null
  mix?: string | null
  year?: number | null
  trackNumber?: number | null
  bpm?: number | null
  musicalKey?: string | null
  energy?: number | null
  rating?: number | null
  resetDerived?: boolean
}

export interface CuePatch {
  position?: number
  label?: string
  color?: string
}

export interface AppVersions {
  electron: string
  chrome: string
  node: string
  v8: string
}

export interface DriveInfo {
  name: string
  path: string
  totalBytes?: number
  freeBytes?: number
}

export interface AppPaths {
  home: string
  music: string
  desktop: string
  documents: string
}

export interface ExportNowRequest {
  format: string
  destination: string
  playlistIds: string[]
  includeAll: boolean
  includeFavourites: boolean
  options?: Record<string, boolean>
}

export interface ExportNowResult {
  ok: boolean
  message: string
  filePath?: string
  filesWritten: number
  tracksExported: number
  skipped: number
  errors: string[]
}

export interface LibraryApi {
  pickFolder(title?: string): Promise<string | null>
  pickFile(title?: string, extensions?: string[]): Promise<string | null>
  pickSaveFile(title: string, defaultPath: string, extensions?: string[]): Promise<string | null>
  openPath(path: string): Promise<void>
  revealPath(path: string): Promise<void>
  openLogs(): Promise<void>
  setEnableLogs(enabled: boolean): Promise<{ enableLogs: boolean }>
  importFolder(folderPath: string, options?: { excludeTracksUnder10s?: boolean; importFoldersAsPlaylists?: boolean }): Promise<ImportSummary>
  importM3U(filePath: string, options?: { excludeTracksUnder10s?: boolean }): Promise<ImportSummary & { playlistId?: string; playlistName?: string }>
  getTracks(query: string, limit?: number, offset?: number, folderPath?: string | null): Promise<LibraryPage>
  getFolders(): Promise<LibraryFolder[]>
  createFolder(parentPath: string, name: string): Promise<{ path: string }>
  deleteFolder(folderPath: string): Promise<{ ok: boolean }>
  excludeFolder(folderPath: string): Promise<{ ok: boolean }>
  getStats(): Promise<LibraryStats>
  getInsights(): Promise<{
    topGenres: Array<{ label: string; value: number }>
    mostPlayed: Array<{ label: string; value: number }>
    topArtists: Array<{ label: string; value: number }>
    longestTracks: Array<{ label: string; value: number; trackId?: string; artworkPath?: string | null; title?: string }>
    topPlaylists: Array<{ label: string; value: number }>
    heaviestTracks: Array<{ label: string; value: number; trackId?: string; artworkPath?: string | null; title?: string }>
  }>
  getDistributions(): Promise<{
    bpm: Array<{ label: string; value: number }>
    key: Array<{ label: string; value: number }>
    genre: Array<{ label: string; value: number }>
  }>
  revealTrack(id: string): Promise<void>
  downloadTrack(id: string): Promise<{ ok: boolean; filePath: string }>
  deleteTrack(id: string, opts?: { cloud?: boolean; deleteFile?: boolean }): Promise<{ ok: boolean }>
  cloudDeleteTrack(id: string): Promise<{ ok: boolean }>
  clearLocalTrack(id: string): Promise<{ ok: boolean }>
  getTrackDetail(id: string): Promise<TrackDetail>
  updateTrackMeta(id: string, patch: TrackMetaPatch): Promise<{ ok: boolean }>
  updateTrackBeatgrid(id: string, patch: { bpm?: number | null; beatOffset?: number | null }): Promise<{ ok: boolean }>
  incrementPlayCount(id: string): Promise<{ ok: boolean }>
  analyzeTracks(ids?: string[] | null, force?: boolean, options?: { simultaneousAnalysis?: number; bpmDetectionRange?: string; keyAnalysis?: string; autoAddCueOnFirstBeat?: boolean; fetchOnlineMetadata?: boolean; resetWrongMetadata?: boolean }): Promise<AnalysisSummary>
  backfillArtwork(limit?: number): Promise<{ checked: number; metadata: number; artwork: number }>
  addCuePoint(
    trackId: string,
    position: number,
    label?: string,
    color?: string
  ): Promise<CuePoint>
  updateCuePoint(id: string, patch: CuePatch): Promise<CuePoint>
  deleteCuePoint(id: string): Promise<void>
  exportM3U8(trackIds: string[]): Promise<ExportResult>
  autoExport(options: { folderPath: string; format?: string }): Promise<{ ok: boolean; playlists: number; tracks: number; folderPath: string }>
  exportRekordboxXML(trackIds: string[]): Promise<ExportResult>
  exportTraktorNML(trackIds: string[]): Promise<ExportResult>
  exportToUSB(trackIds: string[]): Promise<ExportResult>
  getFavouriteCount(): Promise<number>
  exportNow(request: ExportNowRequest): Promise<ExportNowResult>
  onImportProgress(listener: (progress: ImportProgress) => void): () => void
  onAnalysisProgress(listener: (progress: AnalysisProgress) => void): () => void
  onLibraryChanged(listener: (reason: string) => void): () => void
}

export interface SmartRule {
  field: string
  operator: string
  value?: unknown
}

export interface SmartRules {
  match: 'all' | 'any'
  rules: SmartRule[]
}

export interface PlaylistApi {
  list(): Promise<PlaylistSummary[]>
  create(name: string, description?: string): Promise<PlaylistSummary[]>
  createSmart(name: string, rules: SmartRules): Promise<PlaylistSummary[]>
  updateSmart(id: string, patch: { name?: string; rules?: SmartRules }): Promise<PlaylistSummary[]>
  getSmartRules(id: string): Promise<SmartRules | null>
  duplicate(id: string): Promise<PlaylistSummary[]>
  update(
    id: string,
    patch: { name?: string; description?: string }
  ): Promise<PlaylistSummary[]>
  remove(id: string, opts?: { cloud?: boolean }): Promise<PlaylistSummary[]>
  addTrack(
    playlistId: string,
    trackId: string,
    position?: number
  ): Promise<PlaylistSummary[]>
  removeTrack(playlistId: string, trackId: string): Promise<PlaylistSummary[]>
  getTracks(playlistId: string): Promise<Track[]>
  listFolders(): Promise<PlaylistFolderSummary[]>
  createFolder(name: string): Promise<PlaylistFolderSummary[]>
  removeFolder(id: string, opts?: { cloud?: boolean }): Promise<PlaylistFolderSummary[]>
  setFolder(playlistId: string, folderId: string | null): Promise<PlaylistSummary[]>
}

export interface BackupsApi {
  list(): Promise<{ items: Array<{ name: string; path: string; size: number; createdAt: string | null }>; totalBytes: number; dir: string }>
  openFolder(): Promise<{ ok: boolean; dir: string }>
  create(options?: { maxBackups?: string | number }): Promise<{ ok: boolean; path: string }>
  restore(name: string): Promise<{ ok: boolean }>
  remove(name: string): Promise<{ ok: boolean }>
}

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface UpdateStatus {
  state: UpdateState
  currentVersion: string
  availableVersion: string | null
  downloadedVersion: string | null
  releaseDate: string | null
  releaseNotes: string | null
  downloadPercent: number | null
  bytesPerSecond: number | null
  transferred: number | null
  total: number | null
  message: string | null
  checkedAt: string | null
}

export interface UpdatesApi {
  getStatus(): Promise<UpdateStatus>
  check(): Promise<UpdateStatus>
  download(): Promise<{ ok: boolean }>
  install(): Promise<void>
  openReleasePage(): Promise<void>
  onStatus(listener: (status: UpdateStatus) => void): () => void
}

export interface SetForgeApi {
  versions: AppVersions
  platform: string
  library: LibraryApi
  playlists: PlaylistApi
  access: AccessApi
  cloud: CloudApi
  backups: BackupsApi
  system: SystemApi
  updates: UpdatesApi
}

export interface AccessStatus {
  signedIn: boolean
  userId: string | null
  email: string | null
  displayName: string | null
  provider: 'password' | 'google' | null
  hasPassword: boolean
}

export interface AccessApi {
  status(): Promise<AccessStatus>
  login(email: string, password: string): Promise<AccessStatus>
  register(input: { name?: string; email: string; password: string }): Promise<AccessStatus>
  loginWithGoogle(input: { idToken: string }): Promise<AccessStatus>
  /** Sends a Firebase password reset email. */
  resetPassword(email: string): Promise<{ ok: boolean }>
  changePassword(currentPassword: string, newPassword: string): Promise<AccessStatus>
  signOut(): Promise<AccessStatus>
  deleteAccount(): Promise<AccessStatus>
}

export interface SystemApi {
  paths(): Promise<AppPaths>
  listDrives(): Promise<DriveInfo[]>
  getDiskFree(): Promise<{ freeBytes: number | null; path: string | null }>
  setConfirmQuit(enabled: boolean): Promise<{ ok: boolean }>
}

export interface CloudStatus {
  backend: 'firebase'
  status: SyncState
  config: FirebaseSyncConfig | null
  lastSyncAt: string | null
  userId: string | null
  displayName: string | null
  lastError: string | null
  autoSync: boolean
  driveConnected?: boolean
  cloudEmail?: string | null
  cloudDisplayName?: string | null
}

export interface CloudSyncResult {
  pushed: number
  pulled: number
  durationMs: number
}

export interface CloudSyncProgress {
  phase: 'idle' | 'pushing' | 'pulling' | 'uploading' | 'done' | 'error'
  pushed: number
  pulled: number
  uploadTotal?: number
  uploadDone?: number
  uploadFailed?: number
  currentFiles?: string[]
}

export interface CloudApi {
  start(config: FirebaseSyncConfig): Promise<CloudStatus>
  status(): Promise<CloudStatus>
  config(): Promise<FirebaseSyncConfig | null>
  /** Connects cloud metadata sync for the signed-in access account. */
  connect(): Promise<CloudStatus>
  syncNow(): Promise<CloudSyncResult>
  /** Links a Google Drive account for file transfers (not the access identity). */
  signInWithGoogle(idToken: string, driveAccessToken?: string): Promise<{ userId: string | null }>
  /** Connects Google Drive using OAuth (refresh token) for persistent access. */
  connectDriveOAuth(): Promise<{ userId: string | null; email: string | null }>
  hasGoogleOAuth(): Promise<boolean>
  signOut(): Promise<void>
  startAutoSync(intervalMs?: number): Promise<CloudStatus>
  stopAutoSync(): Promise<CloudStatus>
  openDownloadFolder(): Promise<void>
  clearDownloads(): Promise<{ removedAudio: number; removedArtwork: number; removedWaveforms: number }>
  driveQuota(): Promise<{ connected: boolean; freeBytes: number | null; limitBytes: number | null; usageBytes: number | null }>
  downloadStatus(): Promise<{ downloaded: number; pending: number; downloadDir: string }>
  verifyDownloads(): Promise<{ ok: boolean; downloaded: number; pending: number; downloadDir: string }>
  cleanupOrphanDownloads(): Promise<{ removed: number }>
  flattenDownloads(): Promise<{ moved: number }>
  setOptions(options: { selectiveUpload?: boolean; skipUploadTracks?: boolean }): Promise<{ ok: boolean }>
  onSyncProgress(listener: (progress: CloudSyncProgress) => void): () => void
  onStatus(listener: (status: CloudStatus) => void): () => void
}
