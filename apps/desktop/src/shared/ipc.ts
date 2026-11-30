import type { CuePoint, LibraryStats, Track } from '@setforge/core'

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
  importFolder(folderPath: string): Promise<ImportSummary>
  getTracks(query: string, limit?: number, offset?: number): Promise<LibraryPage>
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
  onImportProgress(listener: (progress: ImportProgress) => void): () => void
  onAnalysisProgress(listener: (progress: AnalysisProgress) => void): () => void
}

export interface SetForgeApi {
  versions: AppVersions
  platform: string
  library: LibraryApi
}
