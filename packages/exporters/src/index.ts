export type ExportFormat =
  | 'm3u8'
  | 'folder'
  | 'rekordbox-xml'
  | 'traktor-nml'
  | 'virtualdj'
  | 'engine-dj'
  | 'serato'
  | 'pioneer-usb'

export interface ExportRequest {
  trackIds: string[]
  playlistIds: string[]
  destination: string
  format: ExportFormat
  copyFiles: boolean
}

export interface ExportResult {
  format: ExportFormat
  destination: string
  filesWritten: number
  tracksExported: number
  warnings: string[]
}

export interface Exporter {
  readonly format: ExportFormat
  readonly label: string
  isAvailable(): Promise<boolean>
  export(request: ExportRequest): Promise<ExportResult>
}

export interface ExporterInfo {
  format: ExportFormat
  label: string
  /** Formats that require reverse-engineered or version-specific handling. */
  experimental: boolean
}

export const EXPORTER_CATALOG: readonly ExporterInfo[] = [
  { format: 'm3u8', label: 'M3U8 + carpetas', experimental: false },
  { format: 'rekordbox-xml', label: 'Rekordbox (XML)', experimental: false },
  { format: 'traktor-nml', label: 'Traktor (NML)', experimental: false },
  { format: 'virtualdj', label: 'VirtualDJ', experimental: false },
  { format: 'engine-dj', label: 'Engine DJ', experimental: true },
  { format: 'serato', label: 'Serato', experimental: true },
  { format: 'pioneer-usb', label: 'Pioneer USB (Device Library)', experimental: true }
]
