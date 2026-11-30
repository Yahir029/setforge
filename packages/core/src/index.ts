export const APP_NAME = 'SetForge'
export const APP_ID = 'com.setforge.app'
export const APP_VERSION = '0.1.0'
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
  filePath: string
  fileSize?: number
  fileHash?: string
  artworkPath?: string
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
  | 'genre'
  | 'artist'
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

export interface LibraryStats {
  tracks: number
  playlists: number
  analyzed: number
  duplicates: number
}

export type SyncState = 'local' | 'syncing' | 'synced' | 'offline' | 'error'

/** Camelot wheel: camelot code -> musical key. */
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

const CAMELOT_BY_KEY: Readonly<Record<string, string>> = Object.fromEntries(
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
