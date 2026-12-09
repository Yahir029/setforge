import corePackage from '../package.json'

export const APP_NAME = 'SetForge'
export const APP_ID = 'com.setforge.app'
export const APP_VERSION = corePackage.version
export const APP_TAGLINE = 'Your DJ library, everywhere.'

export type TrackId = string
export type ISODateString = string

export type DjSoftware =
  | 'rekordbox'
  | 'serato'
  | 'traktor'
  | 'virtualdj'
  | 'engine-dj'
  | 'mixxx'
  | 'cross-dj'
  | 'djay-pro'
  | 'djuced'
  | 'dex'
  | 'ultramixer'
  | 'apple-music'
  | 'itunes'

export type ExportFormat = 'm3u8' | 'rekordbox-xml' | 'traktor-nml' | 'usb'

export interface ExportResult {
  format: ExportFormat
  success: boolean
  message: string
  filePath?: string
  errors?: string[]
  stats?: {
    totalTracks: number
    exportedTracks: number
    skippedTracks: number
    errors: string[]
  }
}

export interface Track {
  id: TrackId
  title: string
  artist: string
  album?: string
  albumArtist?: string
  genre?: string
  year?: number
  trackNumber?: number
  duration: number
  bpm?: number
  musicalKey?: string
  energy?: number
  rating?: number
  comment?: string
  filePath: string | null
  fileSize?: number
  fileHash?: string
  artworkPath?: string
  /** Google Drive file id for cloud-synced audio (appDataFolder). */
  driveFileId?: string
  /** Google Drive file id for synced artwork. */
  driveArtworkId?: string
  /** Google Drive file id for synced waveform JSON. */
  driveWaveformId?: string
  /** Camelot notation (e.g. 8A) when known or detected. */
  camelotKey?: string
  /** Peak waveform buckets (0..255) produced by the analysis worker. */
  waveform?: number[]
  /** Position of the first beat in seconds. */
  beatOffset?: number
  /** ISO date of the last completed analysis, null when never analyzed. */
  analyzedAt?: ISODateString
  bpmConfidence?: number
  keyConfidence?: number
  composer?: string
  kind?: string
  label?: string
  mix?: string
  remixer?: string
  tags?: string
  grouping?: string
  bitrate?: number
  playCount?: number
  sampleRate?: number
  trackColor?: string
  isFavourite?: boolean
  addedAt: ISODateString
  updatedAt: ISODateString
}

export type CueKind = 'hot' | 'memory'

export interface CuePoint {
  id: string
  trackId: TrackId
  kind: CueKind
  /** Position in seconds. */
  position: number
  label?: string
  color?: string
}

export type SmartRuleField =
  | 'bpm'
  | 'musicalKey'
  | 'camelotKey'
  | 'genre'
  | 'artist'
  | 'album'
  | 'title'
  | 'rating'
  | 'energy'
  | 'year'

export type SmartRuleOperator =
  | 'is'
  | 'isNot'
  | 'contains'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'between'

export interface SmartRule {
  field: SmartRuleField
  operator: SmartRuleOperator
  value: string | number | [number, number]
}

export interface SmartRuleFieldInfo {
  field: SmartRuleField
  label: string
  kind: 'text' | 'number'
  /** Operators offered by the rule builder, in display order. */
  operators: SmartRuleOperator[]
  /** Short hint shown next to the value input. */
  hint?: string
}

export const SMART_RULE_FIELDS: readonly SmartRuleFieldInfo[] = [
  {
    field: 'bpm',
    label: 'BPM',
    kind: 'number',
    operators: ['between', 'is', 'gt', 'gte', 'lt', 'lte'],
    hint: '60 – 200'
  },
  {
    field: 'musicalKey',
    label: 'Tonalidad',
    kind: 'text',
    operators: ['is', 'isNot', 'contains'],
    hint: 'Am, F#m, C…'
  },
  {
    field: 'camelotKey',
    label: 'Camelot',
    kind: 'text',
    operators: ['is', 'isNot', 'contains'],
    hint: '8A, 11B…'
  },
  {
    field: 'energy',
    label: 'Energía',
    kind: 'number',
    operators: ['between', 'is', 'gt', 'gte', 'lt', 'lte'],
    hint: '0 – 10'
  },
  {
    field: 'rating',
    label: 'Rating',
    kind: 'number',
    operators: ['between', 'is', 'gt', 'gte', 'lt', 'lte'],
    hint: '0 – 5'
  },
  {
    field: 'genre',
    label: 'Género',
    kind: 'text',
    operators: ['is', 'isNot', 'contains'],
    hint: 'House, Techno…'
  },
  {
    field: 'artist',
    label: 'Artista',
    kind: 'text',
    operators: ['is', 'isNot', 'contains'],
    hint: 'Nombre del artista'
  },
  {
    field: 'album',
    label: 'Álbum',
    kind: 'text',
    operators: ['is', 'isNot', 'contains'],
    hint: 'Nombre del álbum'
  },
  {
    field: 'title',
    label: 'Título',
    kind: 'text',
    operators: ['is', 'isNot', 'contains'],
    hint: 'Nombre del track'
  },
  {
    field: 'year',
    label: 'Año',
    kind: 'number',
    operators: ['between', 'is', 'gt', 'gte', 'lt', 'lte'],
    hint: '1990 – 2026'
  }
]

export const SMART_RULE_OPERATOR_LABELS: Readonly<Record<SmartRuleOperator, string>> = {
  is: 'es',
  isNot: 'no es',
  contains: 'contiene',
  gt: 'mayor que',
  gte: 'mayor o igual',
  lt: 'menor que',
  lte: 'menor o igual',
  between: 'entre'
}

export function smartRuleField(field: SmartRuleField): SmartRuleFieldInfo | undefined {
  return SMART_RULE_FIELDS.find((item) => item.field === field)
}

export interface Playlist {
  id: string
  name: string
  description?: string
  trackIds: TrackId[]
  isSmart: boolean
  smartRules?: SmartRule[]
  createdAt: ISODateString
  updatedAt: ISODateString
}

export interface PlaylistSummary {
  id: string
  name: string
  description?: string
  isSmart: boolean
  trackCount: number
  folderId?: string | null
  updatedAt: ISODateString
  syncStatus?: 'local' | 'pending' | 'synced'
}

export interface PlaylistFolderSummary {
  id: string
  name: string
  playlistCount: number
  createdAt: ISODateString
  updatedAt: ISODateString
  syncStatus?: 'local' | 'pending' | 'synced'
}

export interface LibraryStats {
  tracks: number
  playlists: number
  analyzed: number
  duplicates: number
}

export type DuplicateReason = 'hash' | 'metadata'

export interface DuplicateGroup {
  /** Stable key for the group (hash or normalized artist/title). */
  id: string
  reason: DuplicateReason
  tracks: Track[]
}

export type SyncState = 'local' | 'syncing' | 'synced' | 'offline' | 'error'

/** Cameloc wheel: camelot code -> musical key. */
export const CAMELOT_WHEEL: Readonly<Record<string, string>> = {
  '1A': 'Abm',
  '1B': 'B',
  '2A': 'Ebm',
  '2B': 'F#',
  '3A': 'Bbm',
  '3B': 'Db',
  '4A': 'Fm',
  '4B': 'Ab',
  '5A': 'Cm',
  '5B': 'Eb',
  '6A': 'Gm',
  '6B': 'Bb',
  '7A': 'Dm',
  '7B': 'F',
  '8A': 'Am',
  '8B': 'C',
  '9A': 'Em',
  '9B': 'G',
  '10A': 'Bm',
  '10B': 'D',
  '11A': 'F#m',
  '11B': 'A',
  '12A': 'C#m',
  '12B': 'E'
}

/*camelot code -> musical key.*/
export const CAMELOT_BY_KEY: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(CAMELOT_WHEEL).map(([code, key]) => [key, code])
)

const MAJOR_ENHARMONIC: Readonly<Record<string, string>> = {
  'C#': 'Db',
  Db: 'Db',
  'D#': 'Eb',
  Eb: 'Eb',
  'G#': 'Ab',
  Ab: 'Ab',
  'A#': 'Bb',
  Bb: 'Bb'
}

/*minor enharmonic*/
const MINOR_ENHARMONIC: Readonly<Record<string, string>> = {
  'C#': 'C#m',
  Db: 'C#m',
  'D#': 'Ebm',
  Eb: 'Ebm',
  'G#': 'Abm',
  Ab: 'Abm',
  'A#': 'Bbm',
  Bb: 'Bbm'
}

/**
 * Convert common key spellings ("Am", "A minor", "8A", "G#m") to Camelot.
 * Returns null when the key cannot be understood.
 */
export function camelotForKey(key?: string | null): string | null {
  const value = key?.trim()
  if (!value) return null

  if (/^\d{1,2}[ab]$/i.test(value)) return value.toUpperCase()

  const match = value.toLowerCase().match(/^([a-g])([#b]?)(.*)$/)
  if (!match) return null

  const root = `${match[1]?.toUpperCase() ?? ''}${match[2] ?? ''}`
  const rest = match[3] ?? ''
  const minor = /m(?!aj)/.test(rest)

  const canonical = minor
    ? (MINOR_ENHARMONIC[root] ?? `${root}m`)
    : (MAJOR_ENHARMONIC[root] ?? root)

  return CAMELOT_BY_KEY[canonical] ?? null
}

export function formatEnergy(energy?: number | null): string {
  if (energy == null || !Number.isFinite(energy)) return '—'
  return (Math.round(energy * 10) / 10).toFixed(1)
}

export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00'

  const seconds = Math.floor(totalSeconds % 60)
  const minutes = Math.floor((totalSeconds / 60) % 60)
  const hours = Math.floor(totalSeconds / 3600)

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }

  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function formatBpm(bpm?: number | null): string {
  if (bpm == null || !Number.isFinite(bpm) || bpm <= 0) return '—'

  const rounded = Math.round(bpm * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

export function emptyLibraryStats(): LibraryStats {
  return { tracks: 0, playlists: 0, analyzed: 0, duplicates: 0 }
}

export function canExportTo(format: ExportFormat, software: DjSoftware): boolean {
  const supported: Readonly<Record<ExportFormat, Readonly<DjSoftware[]>>> = {
    m3u8: [
      'rekordbox',
      'engine-dj',
      'mixxx',
      'cross-dj',
      'virtualdj',
      'djay-pro',
      'djuced',
      'dex',
      'ultramixer'
    ],
    'rekordbox-xml': ['rekordbox'],
    'traktor-nml': ['traktor'],
    usb: ['engine-dj', 'rekordbox']
  }

  return supported[format]?.includes(software) ?? false
}