import type { LibraryStats, Track } from '@setforge/core'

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
  onImportProgress(listener: (progress: ImportProgress) => void): () => void
}

export interface SetForgeApi {
  versions: AppVersions
  platform: string
  library: LibraryApi
}
