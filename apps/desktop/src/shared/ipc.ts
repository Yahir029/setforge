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
  phase: 'scanning' | 'importing' | 'done'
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
}

export interface AnalysisProgress {
  phase: 'starting' | 'analyzing' | 'done'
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
}

export interface TrackDetail {
  track: Track
  cuePoints: CuePoint[]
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

export interface LibraryApi {
  pickFolder(): Promise<string | null>
  pickFile(title?: string, extensions?: string[]): Promise<string | null>
  openPath(path: string): Promise<void>
  revealPath(path: string): Promise<void>
  openLogs(): Promise<void>
  importFolder(folderPath: string): Promise<ImportSummary>
  getTracks(query: string, limit?: number, offset?: number, folderPath?: string | null): Promise<LibraryPage>
  getFolders(): Promise<LibraryFolder[]>
  createFolder(parentPath: string, name: string): Promise<{ path: string }>
  getStats(): Promise<LibraryStats>
  revealTrack(id: string): Promise<void>
  getTrackDetail(id: string): Promise<TrackDetail>
  analyzeTracks(ids?: string[] | null, force?: boolean): Promise<AnalysisSummary>
  addCuePoint(
    trackId: string,
    position: number,
    label?: string,
    color?: string
  ): Promise<CuePoint>
  updateCuePoint(id: string, patch: CuePatch): Promise<CuePoint>
  deleteCuePoint(id: string): Promise<void>
  exportM3U8(trackIds: string[]): Promise<ExportResult>
  exportRekordboxXML(trackIds: string[]): Promise<ExportResult>
  exportTraktorNML(trackIds: string[]): Promise<ExportResult>
  exportToUSB(trackIds: string[]): Promise<ExportResult>
  onImportProgress(listener: (progress: ImportProgress) => void): () => void
  onAnalysisProgress(listener: (progress: AnalysisProgress) => void): () => void
}

export interface PlaylistApi {
  list(): Promise<PlaylistSummary[]>
  create(name: string, description?: string): Promise<PlaylistSummary[]>
  update(
    id: string,
    patch: { name?: string; description?: string }
  ): Promise<PlaylistSummary[]>
  remove(id: string): Promise<PlaylistSummary[]>
  addTrack(
    playlistId: string,
    trackId: string,
    position?: number
  ): Promise<PlaylistSummary[]>
  removeTrack(playlistId: string, trackId: string): Promise<PlaylistSummary[]>
  getTracks(playlistId: string): Promise<Track[]>
  listFolders(): Promise<PlaylistFolderSummary[]>
  createFolder(name: string): Promise<PlaylistFolderSummary[]>
  removeFolder(id: string): Promise<PlaylistFolderSummary[]>
  setFolder(playlistId: string, folderId: string | null): Promise<PlaylistSummary[]>
}

export interface SetForgeApi {
  versions: AppVersions
  platform: string
  library: LibraryApi
  playlists: PlaylistApi
  cloud: CloudApi
}

export interface CloudStatus {
  backend: 'firebase'
  status: SyncState
  config: FirebaseSyncConfig | null
  lastSyncAt: string | null
  userId: string | null
  displayName: string | null
  autoSync: boolean
}

export interface CloudSyncResult {
  pushed: number
  pulled: number
  durationMs: number
}

export interface CloudSyncProgress {
  phase: 'idle' | 'pushing' | 'pulling' | 'done' | 'error'
  pushed: number
  pulled: number
}

export interface CloudApi {
  start(config: FirebaseSyncConfig): Promise<CloudStatus>
  status(): Promise<CloudStatus>
  config(): Promise<FirebaseSyncConfig | null>
  syncNow(): Promise<CloudSyncResult>
  signIn(email: string, password: string): Promise<{ userId: string }>
  signInWithGoogle(idToken: string): Promise<{ userId: string }>
  signOut(): Promise<void>
  startAutoSync(intervalMs?: number): Promise<CloudStatus>
  stopAutoSync(): Promise<CloudStatus>
  onSyncProgress(listener: (progress: CloudSyncProgress) => void): () => void
}
