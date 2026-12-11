import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'
import { app } from 'electron'
import type { AnalysisResult } from '@setforge/audio'
import { camelotForKey } from '@setforge/core'
import type {
  CueKind,
  CuePoint,
  ExportResult,
  LibraryStats,
  PlaylistFolderSummary,
  Track
} from '@setforge/core'
import type { LibraryFolder, TrackMetaPatch } from '../shared/ipc'

const DEVICE_ID = process.env['SETFORGE_DEVICE_ID'] ?? randomUUID()

let database: DatabaseSync | null = null

const TRACK_COLUMNS = `
  id,
  title,
  artist,
  album,
  album_artist AS albumArtist,
  genre,
  year,
  track_number AS trackNumber,
  duration,
  bpm,
  musical_key AS musicalKey,
  camelot_key AS camelotKey,
  energy,
  rating,
  comment,
  file_path AS filePath,
  file_size AS fileSize,
  file_hash AS fileHash,
  artwork_path AS artworkPath,
  drive_file_id AS driveFileId,
  drive_artwork_id AS driveArtworkId,
  drive_waveform_id AS driveWaveformId,
  beat_offset AS beatOffset,
  analyzed_at AS analyzedAt,
  bpm_confidence AS bpmConfidence,
  key_confidence AS keyConfidence,
  composer,
  kind,
  label,
  mix,
  remixer,
  tags,
  grouping,
  bitrate,
  play_count AS playCount,
  sample_rate AS sampleRate,
  track_color AS trackColor,
  is_favourite AS isFavourite,
  added_at AS addedAt,
  updated_at AS updatedAt
`

export function getDb(): DatabaseSync {
  if (database) return database

  const dir = app.getPath('userData')
  mkdirSync(dir, { recursive: true })

  database = new DatabaseSync(join(dir, 'setforge.db'))
  database.exec('PRAGMA journal_mode = WAL')
  database.exec('PRAGMA foreign_keys = ON')
  migrate(database)

  return database
}

function migrate(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
  const version = Number(row?.user_version ?? 0)

  if (version < 1) {
    db.exec(`
    BEGIN;

    CREATE TABLE IF NOT EXISTS tracks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      album TEXT,
      album_artist TEXT,
      genre TEXT,
      year INTEGER,
      track_number INTEGER,
      duration REAL NOT NULL DEFAULT 0,
      bpm REAL,
      musical_key TEXT,
      energy REAL,
      rating INTEGER,
      comment TEXT,
      file_path TEXT NOT NULL UNIQUE,
      file_size INTEGER,
      file_hash TEXT,
      artwork_path TEXT,
      added_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_tracks_title ON tracks(title COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_tracks_bpm ON tracks(bpm);
    CREATE INDEX IF NOT EXISTS idx_tracks_key ON tracks(musical_key);

    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      is_smart INTEGER NOT NULL DEFAULT 0,
      smart_rules TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS playlist_tracks (
      playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
      position REAL NOT NULL,
      PRIMARY KEY (playlist_id, track_id)
    );

    CREATE INDEX IF NOT EXISTS idx_playlist_tracks_order
      ON playlist_tracks(playlist_id, position);

    CREATE TABLE IF NOT EXISTS cue_points (
      id TEXT PRIMARY KEY,
      track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      position REAL NOT NULL,
      label TEXT,
      color TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_cue_points_track ON cue_points(track_id);

    PRAGMA user_version = 1;

    COMMIT;
  `)
  }

  if (version < 2) {
    db.exec(`
      BEGIN;

      ALTER TABLE tracks ADD COLUMN camelot_key TEXT;
      ALTER TABLE tracks ADD COLUMN waveform TEXT;
      ALTER TABLE tracks ADD COLUMN beat_offset REAL;
      ALTER TABLE tracks ADD COLUMN analyzed_at TEXT;
      ALTER TABLE tracks ADD COLUMN bpm_confidence REAL;
      ALTER TABLE tracks ADD COLUMN key_confidence REAL;

      PRAGMA user_version = 2;

      COMMIT;
    `)
  }

  if (version < 3) {
    db.exec(`
      BEGIN;

      ALTER TABLE playlists ADD COLUMN position REAL;
      UPDATE playlists SET position = rowid WHERE position IS NULL;

      CREATE INDEX IF NOT EXISTS idx_tracks_file_hash ON tracks(file_hash);
      CREATE INDEX IF NOT EXISTS idx_tracks_dedupe
        ON tracks(lower(trim(artist)), lower(trim(title)));

      PRAGMA user_version = 3;

      COMMIT;
    `)
  }

  if (version < 4) {
    db.exec(`
      BEGIN;

      CREATE TABLE IF NOT EXISTS playlist_folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        position REAL
      );

      ALTER TABLE playlists ADD COLUMN folder_id TEXT REFERENCES playlist_folders(id) ON DELETE SET NULL;

      PRAGMA user_version = 4;

      COMMIT;
    `)
  }

  if (version < 5) {
    db.exec(`
      BEGIN;

      CREATE TABLE IF NOT EXISTS library_roots (path TEXT PRIMARY KEY);

      PRAGMA user_version = 5;

      COMMIT;
    `)
  }

  if (version < 6) {
    db.exec(`
      BEGIN;

      CREATE TABLE IF NOT EXISTS sync_outbox (
        id TEXT PRIMARY KEY,
        entity TEXT NOT NULL,
        operation TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        data TEXT,
        updated_at TEXT NOT NULL,
        device_id TEXT NOT NULL,
        revision INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sync_outbox_entity ON sync_outbox(entity, entity_id);

      PRAGMA user_version = 6;

      COMMIT;
    `)
  }

  if (version < 7) {
    db.exec(`
      BEGIN;

      ALTER TABLE playlists ADD COLUMN cloud_synced_at TEXT;

      PRAGMA user_version = 7;

      COMMIT;
    `)
  }

  if (version < 8) {
    db.exec(`
      BEGIN;

      CREATE TABLE IF NOT EXISTS track_id_map (
        remote_id TEXT PRIMARY KEY,
        local_id TEXT NOT NULL
      );

      PRAGMA user_version = 8;

      COMMIT;
    `)
  }

  if (version < 9) {
    db.exec('PRAGMA foreign_keys = OFF')
    db.exec(`
      BEGIN;

      CREATE TABLE tracks_new (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        album TEXT,
        album_artist TEXT,
        genre TEXT,
        year INTEGER,
        track_number INTEGER,
        duration REAL NOT NULL DEFAULT 0,
        bpm REAL,
        musical_key TEXT,
        camelot_key TEXT,
        energy REAL,
        rating INTEGER,
        comment TEXT,
        file_path TEXT UNIQUE,
        file_size INTEGER,
        file_hash TEXT,
        artwork_path TEXT,
        waveform TEXT,
        beat_offset REAL,
        analyzed_at TEXT,
        bpm_confidence REAL,
        key_confidence REAL,
        added_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      INSERT INTO tracks_new (
        id, title, artist, album, album_artist, genre, year, track_number, duration,
        bpm, musical_key, camelot_key, energy, rating, comment,
        file_path, file_size, file_hash, artwork_path, waveform,
        beat_offset, analyzed_at, bpm_confidence, key_confidence, added_at, updated_at
      )
      SELECT
        id, title, artist, album, album_artist, genre, year, track_number, duration,
        bpm, musical_key, camelot_key, energy, rating, comment,
        file_path, file_size, file_hash, artwork_path, waveform,
        beat_offset, analyzed_at, bpm_confidence, key_confidence, added_at, updated_at
      FROM tracks;

      DROP TABLE tracks;
      ALTER TABLE tracks_new RENAME TO tracks;

      CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_tracks_title ON tracks(title COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_tracks_bpm ON tracks(bpm);
      CREATE INDEX IF NOT EXISTS idx_tracks_key ON tracks(musical_key);
      CREATE INDEX IF NOT EXISTS idx_tracks_file_hash ON tracks(file_hash);
      CREATE INDEX IF NOT EXISTS idx_tracks_dedupe
        ON tracks(lower(trim(artist)), lower(trim(title)));

      PRAGMA user_version = 9;

      COMMIT;
    `)
    db.exec('PRAGMA foreign_keys = ON')
  }

  if (version < 10) {
    db.exec(`
      BEGIN;

      ALTER TABLE tracks ADD COLUMN drive_file_id TEXT;

      PRAGMA user_version = 10;

      COMMIT;
    `)
  }

  if (version < 11) {
    db.exec(`
      BEGIN;

      ALTER TABLE playlist_folders ADD COLUMN cloud_synced_at TEXT;

      PRAGMA user_version = 11;

      COMMIT;
    `)
  }

  if (version < 12) {
    db.exec(`
      BEGIN;

      ALTER TABLE tracks ADD COLUMN drive_audio_quality TEXT;
      ALTER TABLE tracks ADD COLUMN drive_audio_id TEXT;

      PRAGMA user_version = 12;

      COMMIT;
    `)
  }

  if (version < 13) {
    db.exec(`
      BEGIN;

      CREATE TABLE IF NOT EXISTS library_excluded_paths (
        path TEXT PRIMARY KEY
      );

      PRAGMA user_version = 13;

      COMMIT;
    `)
  }

  if (version < 14) {
    const cols = (db.prepare('PRAGMA table_info(tracks)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
    db.exec('BEGIN')
    try {
      if (!cols.includes('drive_artwork_id')) db.exec('ALTER TABLE tracks ADD COLUMN drive_artwork_id TEXT')
      if (!cols.includes('drive_waveform_id')) db.exec('ALTER TABLE tracks ADD COLUMN drive_waveform_id TEXT')
      if (!cols.includes('original_file_path')) db.exec('ALTER TABLE tracks ADD COLUMN original_file_path TEXT')
      db.exec('PRAGMA user_version = 14')
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  if (version < 15) {
    db.exec(`
      BEGIN;

      ALTER TABLE tracks ADD COLUMN composer TEXT;
      ALTER TABLE tracks ADD COLUMN kind TEXT;
      ALTER TABLE tracks ADD COLUMN label TEXT;
      ALTER TABLE tracks ADD COLUMN mix TEXT;
      ALTER TABLE tracks ADD COLUMN remixer TEXT;
      ALTER TABLE tracks ADD COLUMN tags TEXT;
      ALTER TABLE tracks ADD COLUMN bitrate INTEGER;
      ALTER TABLE tracks ADD COLUMN play_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE tracks ADD COLUMN sample_rate INTEGER;
      ALTER TABLE tracks ADD COLUMN track_color TEXT;
      ALTER TABLE tracks ADD COLUMN is_favourite INTEGER NOT NULL DEFAULT 0;

      PRAGMA user_version = 15;

      COMMIT;
    `)
  }

  if (version < 16) {
    db.exec(`
      BEGIN;

      ALTER TABLE tracks ADD COLUMN grouping TEXT;

      PRAGMA user_version = 16;

      COMMIT;
    `)
  }

  if (version < 17) {
    db.exec(`
      BEGIN;

      ALTER TABLE tracks ADD COLUMN metadata_at TEXT;

      PRAGMA user_version = 17;

      COMMIT;
    `)
  }

  if (version < 18) {
    db.exec(`
      BEGIN;

      ALTER TABLE tracks ADD COLUMN artwork_attempted_at TEXT;

      PRAGMA user_version = 18;

      COMMIT;
    `)
  }

  if (version < 19) {
    // Los DBs que vienen de v0.1.1 no tienen estas columnas (la numeración
    // de migraciones cambió después de v0.1.1). Se añaden de forma defensiva.
    const cols = (db.prepare('PRAGMA table_info(tracks)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
    const hasDriveAudioId = cols.includes('drive_audio_id')
    const hasDriveAudioQuality = cols.includes('drive_audio_quality')

    db.exec('BEGIN')
    try {
      if (!hasDriveAudioQuality) {
        db.exec('ALTER TABLE tracks ADD COLUMN drive_audio_quality TEXT')
      }
      if (!hasDriveAudioId) {
        db.exec('ALTER TABLE tracks ADD COLUMN drive_audio_id TEXT')
      }

      // Solo remapear si la columna ya existía (había copias comprimidas que
      // migrar a 320 kbps). En DBs de v0.1.1 no hay nada que remapear.
      if (hasDriveAudioId) {
        db.exec(`
          UPDATE tracks
          SET drive_file_id = drive_audio_id
          WHERE (drive_file_id IS NULL OR drive_file_id = '')
            AND drive_audio_id IS NOT NULL
            AND drive_audio_id != '';

          UPDATE tracks SET drive_audio_id = NULL, drive_audio_quality = NULL;
        `)
      }

      db.exec('PRAGMA user_version = 19')
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
}

export function closeDb(): void {
  database?.close()
  database = null
}

export function hasTrack(id: string): boolean {
  const row = getDb().prepare('SELECT 1 AS found FROM tracks WHERE id = ?').get(id) as
    | { found: number }
    | undefined
  return row != null
}

export function upsertTrack(track: Track): void {
  getDb()
    .prepare(
      `
      INSERT INTO tracks (
        id, title, artist, album, album_artist, genre, year, track_number,
        duration, bpm, musical_key, camelot_key, energy, rating, comment,
        file_path, file_size, file_hash, artwork_path, drive_file_id,
        composer, kind, label, mix, remixer, tags, grouping, bitrate, play_count, sample_rate, track_color, is_favourite,
        added_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        artist = excluded.artist,
        album = excluded.album,
        album_artist = excluded.album_artist,
        genre = excluded.genre,
        year = excluded.year,
        track_number = excluded.track_number,
        duration = excluded.duration,
        bpm = COALESCE(excluded.bpm, tracks.bpm),
        musical_key = COALESCE(excluded.musical_key, tracks.musical_key),
        camelot_key = COALESCE(excluded.camelot_key, tracks.camelot_key),
        energy = COALESCE(excluded.energy, tracks.energy),
        rating = COALESCE(tracks.rating, excluded.rating),
        comment = excluded.comment,
        file_path = excluded.file_path,
        file_size = excluded.file_size,
        file_hash = COALESCE(excluded.file_hash, tracks.file_hash),
        artwork_path = COALESCE(excluded.artwork_path, tracks.artwork_path),
        drive_file_id = COALESCE(excluded.drive_file_id, tracks.drive_file_id),
        composer = COALESCE(excluded.composer, tracks.composer),
        kind = COALESCE(excluded.kind, tracks.kind),
        label = COALESCE(excluded.label, tracks.label),
        mix = COALESCE(excluded.mix, tracks.mix),
        remixer = COALESCE(excluded.remixer, tracks.remixer),
        tags = COALESCE(excluded.tags, tracks.tags),
        grouping = COALESCE(excluded.grouping, tracks.grouping),
        bitrate = COALESCE(excluded.bitrate, tracks.bitrate),
        play_count = COALESCE(tracks.play_count, excluded.play_count),
        sample_rate = COALESCE(excluded.sample_rate, tracks.sample_rate),
        track_color = COALESCE(excluded.track_color, tracks.track_color),
        is_favourite = COALESCE(tracks.is_favourite, excluded.is_favourite),
        updated_at = excluded.updated_at
    `
    )
    .run(
      track.id,
      track.title,
      track.artist,
      track.album ?? null,
      track.albumArtist ?? null,
      track.genre ?? null,
      track.year ?? null,
      track.trackNumber ?? null,
      track.duration,
      track.bpm ?? null,
      track.musicalKey ?? null,
      track.camelotKey ?? null,
      track.energy ?? null,
      track.rating ?? null,
      track.comment ?? null,
      track.filePath ?? null,
      track.fileSize ?? null,
      track.fileHash ?? null,
      track.artworkPath ?? null,
      track.driveFileId ?? null,
      track.composer ?? null,
      track.kind ?? null,
      track.label ?? null,
      track.mix ?? null,
      track.remixer ?? null,
      track.tags ?? null,
      track.grouping ?? null,
      track.bitrate ?? null,
      track.playCount ?? 0,
      track.sampleRate ?? null,
      track.trackColor ?? null,
      track.isFavourite ? 1 : 0,
      track.addedAt,
      track.updatedAt
    )

  const snapshot = getTrackSyncSnapshot(track.id)
  if (snapshot) {
    addSyncOutbox('track', 'upsert', track.id, snapshot, Date.now())
  }
}

export interface MetadataTrack {
  id: string
  title: string
  artist: string
  album?: string | null
  albumArtist?: string | null
  genre?: string | null
  year?: number | null
  rating?: number | null
  comment?: string | null
  label?: string | null
  trackNumber?: number | null
  artworkPath?: string | null
  filePath?: string | null
}

export interface MetadataPatch {
  album?: string
  albumArtist?: string
  genre?: string
  year?: number
  label?: string
  trackNumber?: number
  rating?: number
  comment?: string
}

/** Don't retry a failed cover lookup for every analysis run. */
const ARTWORK_RETRY_AFTER_MS = 7 * 24 * 60 * 60 * 1000

function metadataSelect(): string {
  return `SELECT id, title, artist, album, album_artist AS albumArtist, genre, year,
                 rating, comment, label, track_number AS trackNumber,
                 artwork_path AS artworkPath, file_path AS filePath
          FROM tracks`
}

export function getTracksMissingMetadata(ids: string[] | null): MetadataTrack[] {
  if (Array.isArray(ids) && ids.length === 0) return []

  const artThreshold = new Date(Date.now() - ARTWORK_RETRY_AFTER_MS).toISOString()
  const conditions: string[] = [
    `(
      genre IS NULL OR genre = '' OR
      year IS NULL OR year <= 0 OR
      album IS NULL OR album = '' OR
      label IS NULL OR label = '' OR
      ((artwork_path IS NULL OR artwork_path = '') AND
        (artwork_attempted_at IS NULL OR artwork_attempted_at <= ?))
    )`
  ]
  const parameters: string[] = [artThreshold]

  if (ids) {
    conditions.push(`id IN (${ids.map(() => '?').join(', ')})`)
    parameters.push(...ids)
  }

  return getDb()
    .prepare(`${metadataSelect()} WHERE ${conditions.join(' AND ')} ORDER BY added_at`)
    .all(...parameters) as unknown as MetadataTrack[]
}

/**
 * Targets for a metadata pass triggered by an explicit re-analysis of
 * specific tracks (e.g. after the user edits title/artist in the info
 * panel). Unlike getTracksMissingMetadata this always includes the requested
 * rows so the enricher can complete ONLY fields that are still empty —
 * it never overwrites values the user just typed. Artwork lookups stay
 * throttled by artwork_attempted_at.
 */
export function getTracksForMetadataRefresh(ids: string[]): MetadataTrack[] {
  if (ids.length === 0) return []

  const artThreshold = new Date(Date.now() - ARTWORK_RETRY_AFTER_MS).toISOString()
  const placeholders = ids.map(() => '?').join(', ')
  return getDb()
    .prepare(
      `${metadataSelect()}
       WHERE id IN (${placeholders})
         AND (
           genre IS NULL OR genre = '' OR
           year IS NULL OR year <= 0 OR
           album IS NULL OR album = '' OR
           label IS NULL OR label = '' OR
           comment IS NULL OR comment = '' OR
           ((artwork_path IS NULL OR artwork_path = '') AND
             (artwork_attempted_at IS NULL OR artwork_attempted_at <= ?))
         )
       ORDER BY added_at`
    )
    .all(...ids, artThreshold) as unknown as MetadataTrack[]
}

export function getTracksMissingArtwork(limit = 40): MetadataTrack[] {
  const artThreshold = new Date(Date.now() - ARTWORK_RETRY_AFTER_MS).toISOString()
  return getDb()
    .prepare(
      `${metadataSelect()}
       WHERE (artwork_path IS NULL OR artwork_path = '')
         AND (artwork_attempted_at IS NULL OR artwork_attempted_at <= ?)
       ORDER BY added_at
       LIMIT ?`
    )
    .all(artThreshold, limit) as unknown as MetadataTrack[]
}

export function markArtworkAttempt(trackId: string): void {
  getDb()
    .prepare('UPDATE tracks SET artwork_attempted_at = ? WHERE id = ?')
    .run(new Date().toISOString(), trackId)
}

export function saveTrackMetadata(id: string, patch: MetadataPatch): void {
  const sets: string[] = []
  const values: Array<string | number> = []

  const textKeys: Array<keyof MetadataPatch> = [
    'album',
    'albumArtist',
    'genre',
    'label',
    'comment'
  ]
  for (const key of textKeys) {
    const value = patch[key]
    if (typeof value === 'string' && value.trim() !== '') {
      const column =
        key === 'albumArtist' ? 'album_artist' : key === 'comment' ? 'comment' : key
      sets.push(`${column} = ?`)
      values.push(value.trim())
    }
  }

  if (typeof patch.year === 'number') {
    sets.push('year = ?')
    values.push(patch.year)
  }
  if (typeof patch.trackNumber === 'number') {
    sets.push('track_number = ?')
    values.push(patch.trackNumber)
  }
  if (typeof patch.rating === 'number') {
    sets.push('rating = ?')
    values.push(patch.rating)
  }

  if (sets.length === 0) return

  const now = new Date().toISOString()
  sets.push('metadata_at = ?')
  sets.push('updated_at = ?')
  values.push(now, now, id)

  getDb().prepare(`UPDATE tracks SET ${sets.join(', ')} WHERE id = ?`).run(...values)

  const snapshot = getTrackSyncSnapshot(id)
  if (snapshot) {
    addSyncOutbox('track', 'upsert', id, snapshot, Date.now())
  }
}

const TRACK_META_TEXT_COLUMNS: Array<[keyof TrackMetaPatch, string]> = [
  ['album', 'album'],
  ['albumArtist', 'album_artist'],
  ['genre', 'genre'],
  ['label', 'label'],
  ['comment', 'comment'],
  ['composer', 'composer'],
  ['remixer', 'remixer'],
  ['grouping', 'grouping'],
  ['tags', 'tags'],
  ['kind', 'kind'],
  ['mix', 'mix']
]

const TRACK_META_NUMBER_COLUMNS: Array<[keyof TrackMetaPatch, string]> = [
  ['year', 'year'],
  ['trackNumber', 'track_number'],
  ['bpm', 'bpm'],
  ['energy', 'energy'],
  ['rating', 'rating']
]

export function updateTrackMeta(id: string, patch: TrackMetaPatch): void {
  const sets: string[] = []
  const values: Array<string | number | null> = []
  let metadataChanged = false

  if (patch.title !== undefined) {
    const title = String(patch.title).trim()
    if (title.length > 0) {
      sets.push('title = ?')
      values.push(title)
      metadataChanged = true
    }
  }
  if (patch.artist !== undefined) {
    const artist = String(patch.artist).trim()
    if (artist.length > 0) {
      sets.push('artist = ?')
      values.push(artist)
      metadataChanged = true
    }
  }

  for (const [key, column] of TRACK_META_TEXT_COLUMNS) {
    if (patch[key] === undefined) continue
    const raw = patch[key]
    if (raw !== null && typeof raw !== 'string') continue
    const text = typeof raw === 'string' ? raw.trim() : ''
    sets.push(`${column} = ?`)
    values.push(text.length > 0 ? text : null)
    metadataChanged = true
  }

  for (const [key, column] of TRACK_META_NUMBER_COLUMNS) {
    if (patch[key] === undefined) continue
    const raw = patch[key]
    if (raw !== null && (typeof raw !== 'number' || !Number.isFinite(raw))) continue
    sets.push(`${column} = ?`)
    values.push(raw === null ? null : raw)
    metadataChanged = true
  }

  if (patch.musicalKey !== undefined) {
    const key = typeof patch.musicalKey === 'string' ? patch.musicalKey.trim() : ''
    sets.push('musical_key = ?')
    values.push(key.length > 0 ? key : null)
    sets.push('camelot_key = ?')
    values.push(key.length > 0 ? camelotForKey(key) : null)
    metadataChanged = true
  }

  if (patch.isFavourite !== undefined) {
    sets.push('is_favourite = ?')
    values.push(patch.isFavourite ? 1 : 0)
  }
  if (patch.trackColor !== undefined) {
    sets.push('track_color = ?')
    values.push(patch.trackColor ? patch.trackColor : null)
  }

  if (patch.resetDerived) {
    // Title/artist were corrected — everything fetched online for the old
    // identity is now suspect (it may belong to a different song). Clear the
    // derived fields so the next enrichment re-fetches them for the corrected
    // track. Audio analysis (BPM/key/energy/duration) is untouched.
    //
    // A field the user typed in the same save (present in `patch`) is kept:
    // the value write above already set it, so the NULL below must not erase
    // it — the WHEN guards skip those columns.
    sets.push('artwork_path = ?')
    values.push(null)
    sets.push('artwork_attempted_at = ?')
    values.push(null)
    metadataChanged = true

    const nullify = (column: string, provided: boolean): void => {
      if (!provided) {
        sets.push(`${column} = ?`)
        values.push(null)
      }
    }
    nullify('album', patch.album !== undefined)
    nullify('album_artist', patch.albumArtist !== undefined)
    nullify('genre', patch.genre !== undefined)
    nullify('label', patch.label !== undefined)
    nullify('comment', patch.comment !== undefined)
    nullify('year', patch.year !== undefined)
    nullify('track_number', patch.trackNumber !== undefined)
    nullify('rating', patch.rating !== undefined)
  }

  if (sets.length === 0) return

  const now = new Date().toISOString()
  if (metadataChanged) sets.push('metadata_at = ?')
  sets.push('updated_at = ?')
  if (metadataChanged) values.push(now)
  values.push(now, id)

  getDb().prepare(`UPDATE tracks SET ${sets.join(', ')} WHERE id = ?`).run(...values)
  const snapshot = getTrackSyncSnapshot(id)
  if (snapshot) {
    addSyncOutbox('track', 'upsert', id, snapshot, Date.now())
  }
}


export function updateTrackBeatgrid(id: string, patch: { bpm?: number | null; beatOffset?: number | null }): void {
  const db = getDb()
  const fields: string[] = []
  const values: Array<number | string | null> = []
  if (patch.bpm !== undefined) {
    fields.push('bpm = ?')
    values.push(patch.bpm)
  }
  if (patch.beatOffset !== undefined) {
    fields.push('beat_offset = ?')
    values.push(patch.beatOffset)
  }
  if (fields.length === 0) return
  fields.push('updated_at = ?')
  values.push(new Date().toISOString())
  values.push(id)
  db.prepare(`UPDATE tracks SET ${fields.join(', ')} WHERE id = ?`).run(...values)
}
export function incrementTrackPlayCount(id: string): void {
  getDb()
    .prepare('UPDATE tracks SET play_count = COALESCE(play_count, 0) + 1, updated_at = ? WHERE id = ?')
    .run(new Date().toISOString(), id)
  const snapshot = getTrackSyncSnapshot(id)
  if (snapshot) {
    addSyncOutbox('track', 'upsert', id, snapshot, Date.now())
  }
}

export function getTracks(
  query = '',
  limit = 500,
  offset = 0,
  folderPath?: string | null
): Track[] {
  const db = getDb()
  const term = query.trim()
  const folder =
    typeof folderPath === 'string' && folderPath.trim() !== '' ? folderPath.trim() : null

  const conditions: string[] = []
  const parameters: Array<string | number> = []

  if (term) {
    const like = `%${term}%`
    conditions.push('(title LIKE ? OR artist LIKE ? OR album LIKE ? OR genre LIKE ?)')
    parameters.push(like, like, like, like)
  }

  if (folder) {
    const prefix = `${folder.endsWith(sep) ? folder : `${folder}${sep}`}%`
    conditions.push("file_path LIKE ? ESCAPE '\\'")
    parameters.push(prefix)
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  return db
    .prepare(
      `
      SELECT ${TRACK_COLUMNS}
      FROM tracks
      ${where}
      ORDER BY artist COLLATE NOCASE, title COLLATE NOCASE
      LIMIT ? OFFSET ?
    `
    )
    .all(...parameters, limit, offset) as unknown as Track[]
}

export function countTracks(query = '', folderPath?: string | null): number {
  const db = getDb()
  const term = query.trim()
  const folder =
    typeof folderPath === 'string' && folderPath.trim() !== '' ? folderPath.trim() : null

  const conditions: string[] = []
  const parameters: string[] = []

  if (term) {
    const like = `%${term}%`
    conditions.push('(title LIKE ? OR artist LIKE ? OR album LIKE ? OR genre LIKE ?)')
    parameters.push(like, like, like, like)
  }

  if (folder) {
    const prefix = `${folder.endsWith(sep) ? folder : `${folder}${sep}`}%`
    conditions.push("file_path LIKE ? ESCAPE '\\'")
    parameters.push(prefix)
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  const row = db.prepare(`SELECT COUNT(*) AS total FROM tracks ${where}`).get(...parameters) as
    | { total: number }
    | undefined
  return Number(row?.total ?? 0)
}

export function countFavouriteTracks(): number {
  const row = getDb()
    .prepare('SELECT COUNT(*) AS total FROM tracks WHERE is_favourite = 1')
    .get() as { total?: number } | undefined
  return Number(row?.total ?? 0)
}

export function getFavouriteTracks(): Track[] {
  return getDb()
    .prepare(
      `SELECT ${TRACK_COLUMNS} FROM tracks WHERE is_favourite = 1
       ORDER BY artist COLLATE NOCASE, title COLLATE NOCASE`
    )
    .all() as unknown as Track[]
}

export function getLibraryRoots(): string[] {
  return getDb()
    .prepare('SELECT path FROM library_roots ORDER BY path')
    .all()
    .map((row) => (row as { path: string }).path)
}

export function addLibraryRoot(path: string): void {
  getDb().prepare('INSERT OR IGNORE INTO library_roots (path) VALUES (?)').run(path)
}

export function getExcludedLibraryPaths(): string[] {
  return getDb()
    .prepare('SELECT path FROM library_excluded_paths ORDER BY path')
    .all()
    .map((row) => (row as { path: string }).path)
}

export function addExcludedLibraryPath(path: string): void {
  getDb().prepare('INSERT OR IGNORE INTO library_excluded_paths (path) VALUES (?)').run(path)
}

export function removeExcludedLibraryPath(path: string): void {
  getDb().prepare('DELETE FROM library_excluded_paths WHERE path = ?').run(path)
}

export function clearLibraryExclusionsForPath(path: string): void {
  const db = getDb()
  const all = db.prepare('SELECT path FROM library_excluded_paths').all() as Array<{ path: string }>
  const sep = path.includes('\\') ? '\\' : '/'
  const containsPath = (parent: string, child: string): boolean => {
    if (parent === child) return true
    const prefix = parent.endsWith(sep) ? parent : `${parent}${sep}`
    return child.startsWith(prefix)
  }
  const del = db.prepare('DELETE FROM library_excluded_paths WHERE path = ?')
  for (const row of all) {
    if (containsPath(row.path, path) || containsPath(path, row.path)) {
      del.run(row.path)
    }
  }
}

export function getFolderTree(): LibraryFolder[] {
  const rows = getDb().prepare('SELECT id, file_path AS filePath FROM tracks').all() as Array<{
    id: string
    filePath: string | null
  }>
  const pendingKeys = getPendingOutboxKeys()
  const excludedPaths = getExcludedLibraryPaths()

  const dirs = rows
    .filter((row): row is { id: string; filePath: string } => typeof row.filePath === 'string' && row.filePath !== '')
    .map((row) => ({ id: row.id, dir: dirname(row.filePath) }))

  const contains = (parent: string, child: string): boolean => {
    if (parent === child) return true
    const prefix = parent.endsWith(sep) ? parent : `${parent}${sep}`
    return child.startsWith(prefix)
  }
  const isExcluded = (path: string): boolean =>
    excludedPaths.some((ex) => contains(ex, path))

  // Backfill roots if none stored yet.
  let rootPaths = getLibraryRoots()
  if (rootPaths.length === 0 && dirs.length > 0) {
    let root = dirs[0].dir
    for (const { dir } of dirs) {
      while (!contains(root, dir)) {
        const parent = dirname(root)
        if (parent === root) break
        root = parent
      }
    }
    if (root && existsSync(root)) {
      addLibraryRoot(root)
      rootPaths = [root]
    }
  }

  if (rootPaths.length === 0) return []

  const result: LibraryFolder[] = []

  for (const root of rootPaths) {
    if (!existsSync(root)) continue
    if (isExcluded(root)) continue

    const allDirs: string[] = []
    const walk = (directory: string, depth: number): void => {
      if (depth > 12) return
      if (isExcluded(directory)) return
      allDirs.push(directory)
      let entries: Array<{ name: string; isDirectory: () => boolean }> = []
      try {
        entries = readdirSync(directory, { withFileTypes: true }) as Array<{
          name: string
          isDirectory: () => boolean
        }>
      } catch {
        return
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue
        if (!entry.isDirectory()) continue
        const childPath = join(directory, entry.name)
        if (isExcluded(childPath)) continue
        walk(childPath, depth + 1)
      }
    }
    walk(root, 0)

    const rootNode: LibraryFolder = {
      name: basename(root) || root,
      path: root,
      trackCount: 0,
      children: []
    }
    const nodes = new Map<string, LibraryFolder>([[root, rootNode]])

    for (const dir of allDirs) {
      if (dir === root) continue
      const rel = relative(root, dir)
      if (!rel || rel.startsWith('..')) continue

      let current = rootNode
      let accumulated = root
      for (const part of rel.split(sep)) {
        accumulated = join(accumulated, part)
        let child = nodes.get(accumulated)
        if (!child) {
          child = { name: part, path: accumulated, trackCount: 0, children: [] }
          nodes.set(accumulated, child)
          current.children.push(child)
        }
        current = child
      }
    }

    const directCounts = new Map<string, { total: number; pending: number }>()
    for (const { id, dir } of dirs) {
      if (!contains(root, dir)) continue
      const cur = directCounts.get(dir) ?? { total: 0, pending: 0 }
      cur.total += 1
      if (pendingKeys.has(`track:${id}`)) cur.pending += 1
      directCounts.set(dir, cur)
    }

    const pendingCounts = new Map<string, number>()
    for (const [dir, counts] of directCounts) {
      let curDir = dir
      let node = nodes.get(curDir)
      let guardFind = 0
      while (!node && guardFind < 4096) {
        if (curDir === root) break
        const parent = dirname(curDir)
        if (parent === curDir) break
        curDir = parent
        node = nodes.get(curDir)
        guardFind += 1
      }
      let guard = 0
      while (node && guard < 4096) {
        node.trackCount += counts.total
        pendingCounts.set(node.path, (pendingCounts.get(node.path) ?? 0) + counts.pending)
        if (node.path === root) break
        node = nodes.get(dirname(node.path))
        guard += 1
      }
    }

    const applyStatus = (node: LibraryFolder): void => {
      const pending = pendingCounts.get(node.path) ?? 0
      if (node.trackCount === 0) node.syncStatus = 'local'
      else if (pending > 0) node.syncStatus = 'pending'
      else node.syncStatus = 'synced'
      node.children.forEach(applyStatus)
    }
    applyStatus(rootNode)

    const sortNode = (node: LibraryFolder): void => {
      node.children.sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }))
      node.children.forEach(sortNode)
    }
    sortNode(rootNode)

    result.push(rootNode)
  }

  return result
}


export function getTrack(id: string): Track | undefined {
  return getDb()
    .prepare(`SELECT ${TRACK_COLUMNS} FROM tracks WHERE id = ?`)
    .get(id) as unknown as Track | undefined
}

export function getStats(): LibraryStats {
  const row = getDb()
    .prepare(
      `
      SELECT
        COUNT(*) AS tracks,
        SUM(CASE WHEN bpm IS NOT NULL AND musical_key IS NOT NULL THEN 1 ELSE 0 END) AS analyzed,
        (SELECT COUNT(*) FROM playlists) AS playlists
      FROM tracks
    `
    )
    .get() as { tracks: number; analyzed: number | null; playlists: number } | undefined

  const dup = getDb().prepare(`
    SELECT COALESCE(SUM(cnt - 1), 0) AS dups
    FROM (SELECT COUNT(*) AS cnt FROM tracks WHERE file_hash IS NOT NULL AND file_hash != '' GROUP BY file_hash HAVING cnt > 1)
  `).get() as { dups: number } | undefined

  return {
    tracks: Number(row?.tracks ?? 0),
    analyzed: Number(row?.analyzed ?? 0),
    playlists: Number(row?.playlists ?? 0),
    duplicates: Number(dup?.dups ?? 0)
  }
}

export interface LibraryDistributions {
  bpm: Array<{ label: string; value: number }>
  key: Array<{ label: string; value: number }>
  genre: Array<{ label: string; value: number }>
}

export function getLibraryDistributions(): LibraryDistributions {
  const db = getDb()
  const genre = db.prepare(`
    SELECT TRIM(genre) AS label, COUNT(*) AS value
    FROM tracks
    WHERE genre IS NOT NULL AND TRIM(genre) != ''
    GROUP BY TRIM(genre)
    ORDER BY value DESC, label ASC
    LIMIT 10
  `).all() as Array<{ label: string; value: number }>

  const keyRows = db.prepare(`
    SELECT COALESCE(NULLIF(TRIM(camelot_key), ''), NULLIF(TRIM(musical_key), '')) AS label, COUNT(*) AS value
    FROM tracks
    WHERE (camelot_key IS NOT NULL AND TRIM(camelot_key) != '')
       OR (musical_key IS NOT NULL AND TRIM(musical_key) != '')
    GROUP BY label
    ORDER BY value DESC, label ASC
    LIMIT 12
  `).all() as Array<{ label: string; value: number }>

  // BPM buckets (20-wide)
  const bpm = db.prepare(`
    SELECT CAST((CAST(bpm AS INTEGER) / 10) * 10 AS TEXT) || '-' || CAST(((CAST(bpm AS INTEGER) / 10) * 10) + 9 AS TEXT) AS label,
           COUNT(*) AS value
    FROM tracks
    WHERE bpm IS NOT NULL AND bpm > 0
    GROUP BY (CAST(bpm AS INTEGER) / 10)
    ORDER BY (CAST(bpm AS INTEGER) / 10) ASC
    LIMIT 16
  `).all() as Array<{ label: string; value: number }>

  return { bpm, key: keyRows, genre }
}

export interface LibraryInsights {
  topGenres: Array<{ label: string; value: number }>
  mostPlayed: Array<{ label: string; value: number }>
  topArtists: Array<{ label: string; value: number }>
  longestTracks: Array<{ label: string; value: number; trackId?: string; artworkPath?: string | null; title?: string }>
  topPlaylists: Array<{ label: string; value: number }>
  heaviestTracks: Array<{ label: string; value: number; trackId?: string; artworkPath?: string | null; title?: string }>
}

export function getLibraryInsights(): LibraryInsights {
  const db = getDb()
  const topGenres = db.prepare(`
    SELECT TRIM(genre) AS label, COUNT(*) AS value
    FROM tracks
    WHERE genre IS NOT NULL AND TRIM(genre) != ''
    GROUP BY TRIM(genre)
    ORDER BY value DESC, label ASC
    LIMIT 8
  `).all() as Array<{ label: string; value: number }>

  const mostPlayed = db.prepare(`
    SELECT (COALESCE(NULLIF(TRIM(artist),''),'Artista desconocido') || ' — ' || title) AS label,
           COALESCE(play_count,0) AS value
    FROM tracks
    WHERE COALESCE(play_count,0) > 0
    ORDER BY value DESC, updated_at DESC
    LIMIT 8
  `).all() as Array<{ label: string; value: number }>

  const topArtists = db.prepare(`
    SELECT TRIM(artist) AS label, COUNT(*) AS value
    FROM tracks
    WHERE artist IS NOT NULL AND TRIM(artist) != '' AND TRIM(artist) != 'Artista desconocido'
    GROUP BY TRIM(artist)
    ORDER BY value DESC, label ASC
    LIMIT 8
  `).all() as Array<{ label: string; value: number }>

  const longestTracks = db.prepare(`
    SELECT title AS label,
           title,
           id AS trackId,
           artwork_path AS artworkPath,
           CAST(ROUND(COALESCE(duration,0)) AS INTEGER) AS value
    FROM tracks
    WHERE COALESCE(duration,0) > 0
    ORDER BY duration DESC
    LIMIT 8
  `).all() as Array<{ label: string; value: number; trackId?: string; artworkPath?: string | null; title?: string }>

  const topPlaylists = db.prepare(`
    SELECT p.name AS label, COUNT(pt.track_id) AS value
    FROM playlists p
    LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
    WHERE COALESCE(p.is_smart,0) = 0
    GROUP BY p.id
    ORDER BY value DESC, p.name ASC
    LIMIT 8
  `).all() as Array<{ label: string; value: number }>

  const heaviestTracks = db.prepare(`
    SELECT title AS label,
           title,
           id AS trackId,
           artwork_path AS artworkPath,
           CAST(ROUND(COALESCE(file_size,0) / 1048576.0) AS INTEGER) AS value
    FROM tracks
    WHERE COALESCE(file_size,0) > 0
    ORDER BY file_size DESC
    LIMIT 8
  `).all() as Array<{ label: string; value: number; trackId?: string; artworkPath?: string | null; title?: string }>

  return { topGenres, mostPlayed, topArtists, longestTracks, topPlaylists, heaviestTracks }
}

interface TrackRow extends Omit<Track, 'waveform'> {
  waveform?: string | null
}

export function getTrackDetail(id: string): Track | undefined {
  const row = getDb()
    .prepare(`SELECT ${TRACK_COLUMNS}, waveform FROM tracks WHERE id = ?`)
    .get(id) as unknown as TrackRow | undefined

  if (!row) return undefined

  let waveform: number[] = []
  if (typeof row.waveform === 'string' && row.waveform.length > 0) {
    try {
      const parsed = JSON.parse(row.waveform) as unknown
      if (Array.isArray(parsed)) {
        waveform = parsed.filter((value): value is number => typeof value === 'number')
      }
    } catch {
      waveform = []
    }
  }

  return { ...row, waveform }
}

export interface AnalysisTarget {
  id: string
  title: string
  filePath: string
}

export function getTracksForAnalysis(
  ids: string[] | null,
  force: boolean
): AnalysisTarget[] {
  if (Array.isArray(ids) && ids.length === 0) return []

  const conditions: string[] = ["file_path IS NOT NULL", "file_path != ''"]
  const parameters: string[] = []

  if (ids) {
    conditions.push(`id IN (${ids.map(() => '?').join(', ')})`)
    parameters.push(...ids)
  }

  if (!force) conditions.push('analyzed_at IS NULL')

  const where = `WHERE ${conditions.join(' AND ')}`

  return getDb()
    .prepare(
      `SELECT id, title, file_path AS filePath FROM tracks ${where} ORDER BY added_at`
    )
    .all(...parameters) as unknown as AnalysisTarget[]
}

export function saveAnalysis(trackId: string, result: AnalysisResult): void {
  const waveform = JSON.stringify(result.waveform.peaks)
  const analyzedAt = new Date().toISOString()
  const duration =
    result.duration != null && Number.isFinite(result.duration) && result.duration > 0
      ? result.duration
      : null

  getDb()
    .prepare(
      `
      UPDATE tracks SET
        bpm = COALESCE(?, bpm),
        musical_key = COALESCE(?, musical_key),
        camelot_key = COALESCE(?, camelot_key),
        energy = COALESCE(?, energy),
        duration = COALESCE(?, duration),
        beat_offset = ?,
        waveform = ?,
        bpm_confidence = ?,
        key_confidence = ?,
        analyzed_at = ?,
        updated_at = ?
      WHERE id = ?
    `
    )
    .run(
      result.bpm,
      result.musicalKey,
      result.camelot,
      result.energy,
      duration,
      result.beatOffset,
      waveform,
      result.bpmConfidence,
      result.keyConfidence,
      analyzedAt,
      analyzedAt,
      trackId
    )

  const snapshot = getTrackSyncSnapshot(trackId)
  if (snapshot) {
    addSyncOutbox('track', 'upsert', trackId, snapshot, Date.now())
  }
}

export function getCuePoints(trackId: string): CuePoint[] {
  return getDb()
    .prepare(
      `
      SELECT id, track_id AS trackId, kind, position, label, color
      FROM cue_points
      WHERE track_id = ?
      ORDER BY position
    `
    )
    .all(trackId) as unknown as CuePoint[]
}

export function getCuePoint(id: string): CuePoint | undefined {
  return getDb()
    .prepare(
      `SELECT id, track_id AS trackId, kind, position, label, color FROM cue_points WHERE id = ?`
    )
    .get(id) as unknown as CuePoint | undefined
}

export function addCuePoint(
  trackId: string,
  position: number,
  label?: string,
  color?: string,
  kind: CueKind = 'hot'
): CuePoint {
  const cue: CuePoint = {
    id: randomUUID(),
    trackId,
    kind,
    position,
    label,
    color
  }

  getDb()
    .prepare(
      `INSERT INTO cue_points (id, track_id, kind, position, label, color) VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(cue.id, cue.trackId, cue.kind, cue.position, cue.label ?? null, cue.color ?? null)

  return cue
}

export function updateCuePoint(
  id: string,
  patch: { position?: number; label?: string; color?: string; kind?: CueKind }
): CuePoint | undefined {
  const current = getCuePoint(id)
  if (!current) return undefined

  const next: CuePoint = {
    ...current,
    ...(patch.position != null ? { position: patch.position } : {}),
    ...(patch.label != null ? { label: patch.label } : {}),
    ...(patch.color != null ? { color: patch.color } : {}),
    ...(patch.kind != null ? { kind: patch.kind } : {})
  }

  getDb()
    .prepare(
      `UPDATE cue_points SET position = ?, label = ?, color = ?, kind = ? WHERE id = ?`
    )
    .run(next.position, next.label ?? null, next.color ?? null, next.kind, id)

  return next
}

export function deleteCuePoint(id: string): void {
  getDb().prepare('DELETE FROM cue_points WHERE id = ?').run(id)
}

export interface SmartRule {
  field: string
  operator: string
  value?: any
}

export interface SmartRules {
  match: 'all' | 'any'
  rules: SmartRule[]
}

/**
 * Accepts the current `{ match, rules }` shape as well as the legacy
 * array-only payload written by early SetForge builds.
 */
export function normalizeSmartRules(input: unknown): SmartRules {
  if (Array.isArray(input)) {
    return {
      match: 'all',
      rules: input.filter(
        (rule): rule is SmartRule =>
          Boolean(rule) && typeof rule === 'object' && typeof (rule as SmartRule).field === 'string'
      )
    }
  }

  if (input && typeof input === 'object') {
    const source = input as { match?: unknown; matchMode?: unknown; rules?: unknown; conditions?: unknown }
    const candidate = Array.isArray(source.rules)
      ? source.rules
      : Array.isArray(source.conditions)
        ? source.conditions
        : []
    const rawMatch = String(source.match ?? source.matchMode ?? 'all').toLowerCase()
    return {
      match: rawMatch === 'any' ? 'any' : 'all',
      rules: candidate.filter(
        (rule): rule is SmartRule =>
          Boolean(rule) && typeof rule === 'object' && typeof (rule as SmartRule).field === 'string'
      )
    }
  }

  return { match: 'all', rules: [] }
}

interface SmartEvalContext {
  playlistTracks?: Map<string, Set<string>>
  trackPlaylistMembership?: Set<string>
}

function getTrackField(track: any, field: string): any {
  const map: Record<string, any> = {
    Album: track.album, Artist: track.artist, Comments: track.comment, Composer: track.composer,
    Energy: track.energy, FilePath: track.filePath, Genre: track.genre, Grouping: track.grouping,
    Key: track.musicalKey || track.camelotKey, Kind: track.kind, Label: track.label, Mix: track.mix,
    Name: track.title, 'Not In Playlist': null, Remixer: track.remixer, Tags: track.tags,
    BitRate: track.bitrate, BPM: track.bpm, 'Duration (mins)': track.duration != null ? track.duration / 60 : null,
    PlayCount: track.playCount, Rating: track.rating, SampleRate: track.sampleRate, 'Size (MB)': track.fileSize != null ? track.fileSize / (1024 * 1024) : null,
    Year: track.year, Analyzed: track.analyzedAt != null, Favourite: Boolean(track.isFavourite),
    'Orphaned Track': (track.filePath == null || track.filePath === '') && !track.driveFileId,
    Color: track.trackColor || 'none', DateAdded: track.addedAt,
  }
  return map[field]
}

function normalizeText(value: any): string {
  return String(value ?? '').trim().toLowerCase()
}

function isMissing(value: any): boolean {
  return value == null || value === '' || (typeof value === 'number' && Number.isNaN(value))
}

function textList(target: any): string[] {
  if (Array.isArray(target)) {
    return target.map((value) => normalizeText(value)).filter((value) => value.length > 0)
  }
  return normalizeText(target)
    .split(/[,;|\n]/)
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
}

function evalTextRule(val: any, op: string, target: any): boolean {
  const s = normalizeText(val)
  if (op === 'Exists') {
    const want = target == null || target === '' ? true : target === true || normalizeText(target) === 'true'
    return (s.length > 0) === want
  }
  const t = normalizeText(target)
  if (t.length === 0) return false
  if (op === 'Includes') return s.includes(t)
  if (op === 'Equal' || op === 'Is') return s === t
  if (op === 'Not Equal' || op === 'Is Not') return s !== t
  if (op === 'Not Include') return !s.includes(t)
  if (op === 'Starts With') return s.startsWith(t)
  if (op === 'Ends With') return s.endsWith(t)
  if (op === 'In') return s.length > 0 && textList(target).includes(s)
  if (op === 'Not In') return s.length > 0 && !textList(target).includes(s)
  return false
}

function evalNumRule(val: any, op: string, target: any): boolean {
  if (op === 'Exists') return !isMissing(val) && !Number.isNaN(Number(val))
  if (op === 'Range') {
    const rawMin = (target as any)?.min
    const rawMax = (target as any)?.max
    if (isMissing(val) || isMissing(rawMin) || isMissing(rawMax)) return false
    const n = Number(val)
    const lo = Number(rawMin)
    const hi = Number(rawMax)
    if (Number.isNaN(n) || Number.isNaN(lo) || Number.isNaN(hi)) return false
    return n >= Math.min(lo, hi) && n <= Math.max(lo, hi)
  }
  if (isMissing(val) || isMissing(target)) return false
  const n = Number(val)
  const t = Number(target)
  if (Number.isNaN(n) || Number.isNaN(t)) return false
  if (op === 'Greater than') return n > t
  if (op === 'Equal') return n === t
  if (op === 'Less than') return n < t
  if (op === 'Greater than or Equal') return n >= t
  if (op === 'Less than or Equal') return n <= t
  if (op === 'Not Equal') return n !== t
  if (op === 'Is Around') {
    return Math.floor((n - 1) / 5) === Math.floor((t - 1) / 5)
  }
  return false
}

function evalBoolRule(val: any, op: string, target: any): boolean {
  const b = Boolean(val)
  const t = String(target).toLowerCase() === 'true'
  if (op === 'Is') return b === t
  return false
}

function timestamp(value: any): number | null {
  if (value == null || value === '') return null
  const parsed = new Date(String(value)).getTime()
  return Number.isNaN(parsed) ? null : parsed
}

function evalDateRule(val: any, op: string, target: any): boolean {
  if (op === 'Exists') return timestamp(val) != null
  const d = timestamp(val)
  const t = timestamp(target)
  if (d == null || t == null) return false
  if (op === 'Greater than') return d > t
  if (op === 'Less than') return d < t
  if (op === 'Equal') return d === t
  if (op === 'Not Equal') return d !== t
  return false
}

const TEXT_FIELDS = new Set(['Album','Artist','Comments','Composer','FilePath','Genre','Grouping','Key','Kind','Label','Mix','Name','Not In Playlist','Remixer','Tags'])
const NUM_FIELDS = new Set(['BitRate','BPM','Duration (mins)','Energy','PlayCount','Rating','SampleRate','Size (MB)','Year'])
const BOOL_FIELDS = new Set(['Analyzed','Favourite','Orphaned Track'])
const DATE_FIELDS = new Set(['DateAdded'])

function evalRule(track: any, rule: SmartRule, ctx?: SmartEvalContext): boolean {
  if (rule.field === 'Not In Playlist') {
    const pid = String(rule.value ?? '')
    if (!pid) return false
    const set = ctx?.playlistTracks?.get(pid)
    const inPlaylist = set ? set.has(track.id) : false
    const negative = ['Is Not', 'Not In', 'Not Equal', 'Not Include'].includes(rule.operator)
    return negative ? !inPlaylist : inPlaylist
  }

  if (rule.field === 'Orphaned Track') {
    const want = rule.value == null || rule.value === '' ? true : rule.value === true || normalizeText(rule.value) === 'true'
    if (ctx?.trackPlaylistMembership) {
      const inAnyPlaylist = ctx.trackPlaylistMembership.has(track.id)
      return want ? !inAnyPlaylist : inAnyPlaylist
    }
    const orphaned = (track.filePath == null || track.filePath === '') && !track.driveFileId
    return want ? orphaned : !orphaned
  }

  if (rule.field === 'Key') {
    const keys = [track.musicalKey, track.camelotKey].filter((value: any) => value != null && value !== '')
    if (keys.length === 0) return evalTextRule(null, rule.operator, rule.value)
    const negative = ['Not Include', 'Not Equal'].includes(rule.operator)
    return negative
      ? keys.every((value: any) => evalTextRule(value, rule.operator, rule.value))
      : keys.some((value: any) => evalTextRule(value, rule.operator, rule.value))
  }

  const val = getTrackField(track, rule.field)
  if (TEXT_FIELDS.has(rule.field)) return evalTextRule(val, rule.operator, rule.value)
  if (NUM_FIELDS.has(rule.field)) return evalNumRule(val, rule.operator, rule.value)
  if (BOOL_FIELDS.has(rule.field)) return evalBoolRule(val, rule.operator, rule.value)
  if (DATE_FIELDS.has(rule.field)) return evalDateRule(val, rule.operator, rule.value)
  if (rule.field === 'Color') {
    const c = normalizeText(val) || 'none'
    const t = normalizeText(rule.value) || 'none'
    return rule.operator === 'Not Equal' ? c !== t : c === t
  }
  return false
}

export function evaluateSmartRules(rules: SmartRules | unknown, tracks: any[], ctx?: SmartEvalContext): any[] {
  const normalized = normalizeSmartRules(rules)
  if (normalized.rules.length === 0) return []
  return tracks.filter((track) => {
    const results = normalized.rules.map((r) => evalRule(track, r, ctx))
    return normalized.match === 'any' ? results.some(Boolean) : results.every(Boolean)
  })
}

export function getSmartRules(playlistId: string): SmartRules | null {
  const row = getDb().prepare('SELECT smart_rules FROM playlists WHERE id = ? AND is_smart = 1').get(playlistId) as { smart_rules: string | null } | undefined
  if (!row?.smart_rules) return null
  try {
    const parsed = normalizeSmartRules(JSON.parse(row.smart_rules))
    return parsed.rules.length > 0 ? parsed : null
  } catch {
    return null
  }
}

export function createSmartPlaylist(id: string, name: string, rules: SmartRules): void {
  const now = new Date().toISOString()
  getDb().prepare(
    `INSERT INTO playlists (id, name, description, is_smart, smart_rules, created_at, updated_at, position)
     VALUES (?, ?, NULL, 1, ?, ?, ?, COALESCE((SELECT MAX(position) FROM playlists), 0) + 1)`
  ).run(id, name, JSON.stringify(rules), now, now)
}

export function updateSmartPlaylist(id: string, patch: { name?: string; rules?: SmartRules }): void {
  const now = new Date().toISOString()
  if (patch.rules) {
    getDb().prepare('UPDATE playlists SET name = COALESCE(?, name), smart_rules = ?, updated_at = ? WHERE id = ? AND is_smart = 1')
      .run(patch.name ?? null, JSON.stringify(patch.rules), now, id)
  } else {
    getDb().prepare('UPDATE playlists SET name = COALESCE(?, name), updated_at = ? WHERE id = ? AND is_smart = 1')
      .run(patch.name ?? null, now, id)
  }
}

export function createPlaylist(id: string, name: string, description?: string): void {
  const now = new Date().toISOString()
  getDb()
    .prepare(
      `INSERT INTO playlists (id, name, description, is_smart, created_at, updated_at, position)
       VALUES (?, ?, ?, 0, ?, ?, COALESCE((SELECT MAX(position) FROM playlists), 0) + 1)`
    )
    .run(id, name, description ?? null, now, now)
}

export function updatePlaylist(id: string, patch: { name?: string; description?: string }): void {
  getDb()
    .prepare(
      `UPDATE playlists SET name = COALESCE(?, name), description = COALESCE(?, description), updated_at = ? WHERE id = ?`
    )
    .run(patch.name ?? null, patch.description ?? null, new Date().toISOString(), id)
}

export function deletePlaylist(id: string): void {
  getDb().prepare('DELETE FROM playlists WHERE id = ?').run(id)
  getDb().prepare('DELETE FROM playlist_tracks WHERE playlist_id = ?').run(id)
}

export function deleteTrack(id: string): { filePath: string | null } {
  const db = getDb()
  const row = db.prepare('SELECT file_path AS filePath FROM tracks WHERE id = ?').get(id) as
    | { filePath: string | null }
    | undefined
  db.prepare('DELETE FROM tracks WHERE id = ?').run(id)
  clearSyncOutboxForEntity('track', id)
  clearSyncOutboxForEntity('cuePoint', id)
  db.prepare('DELETE FROM track_id_map WHERE remote_id = ? OR local_id = ?').run(id, id)
  return { filePath: row?.filePath ?? null }
}

export function addTrackToPlaylist(playlistId: string, trackId: string, position?: number): void {
  const playlist = getDb()
    .prepare('SELECT is_smart AS isSmart FROM playlists WHERE id = ?')
    .get(playlistId) as { isSmart: number | boolean } | undefined
  if (!playlist) throw new Error('La playlist no existe.')
  if (playlist.isSmart) {
    throw new Error('No se pueden añadir tracks a una Smart Playlist; sus tracks se calculan automáticamente.')
  }
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO playlist_tracks (playlist_id, track_id, position)
       VALUES (?, ?, COALESCE(?, (SELECT COALESCE(MAX(position), 0) + 1 FROM playlist_tracks WHERE playlist_id = ?)))`
    )
    .run(playlistId, trackId, position ?? null, playlistId)
}

export function duplicatePlaylist(sourceId: string, newId: string, newName?: string): void {
  const db = getDb()
  const source = db
    .prepare(
      `SELECT name, description, is_smart AS isSmart, smart_rules AS smartRules, folder_id AS folderId
       FROM playlists WHERE id = ?`
    )
    .get(sourceId) as
    | {
        name: string
        description: string | null
        isSmart: number | boolean
        smartRules: string | null
        folderId: string | null
      }
    | undefined
  if (!source) throw new Error('La playlist no existe.')

  const now = new Date().toISOString()
  const name = newName?.trim() || `${source.name} (copia)`
  const isSmart = Boolean(source.isSmart)
  db.prepare(
    `INSERT INTO playlists (id, name, description, is_smart, smart_rules, folder_id, created_at, updated_at, position)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT MAX(position) FROM playlists), 0) + 1)`
  ).run(
    newId,
    name,
    source.description,
    isSmart ? 1 : 0,
    isSmart ? source.smartRules : null,
    source.folderId,
    now,
    now
  )

  if (!isSmart) {
    db.prepare(
      `INSERT INTO playlist_tracks (playlist_id, track_id, position)
       SELECT ?, track_id, position FROM playlist_tracks WHERE playlist_id = ?`
    ).run(newId, sourceId)
  }
}

export function removeTrackFromPlaylist(playlistId: string, trackId: string): void {
  getDb().prepare('DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?').run(playlistId, trackId)
}

export function createPlaylistFolder(id: string, name: string): void {
  const now = new Date().toISOString()
  getDb()
    .prepare(
      `INSERT INTO playlist_folders (id, name, created_at, updated_at, position)
       VALUES (?, ?, ?, ?, COALESCE((SELECT MAX(position) FROM playlist_folders), 0) + 1)`
    )
    .run(id, name, now, now)
}

export function deletePlaylistFolder(id: string): void {
  const db = getDb()
  db.prepare('UPDATE playlists SET folder_id = NULL WHERE folder_id = ?').run(id)
  db.prepare('DELETE FROM playlist_folders WHERE id = ?').run(id)
}

export function getPlaylistFolders(): Array<PlaylistFolderSummary & { cloudSyncedAt: string | null }> {
  return getDb()
    .prepare(
      `SELECT f.id, f.name,
             (SELECT COUNT(*) FROM playlists p WHERE p.folder_id = f.id) AS playlistCount,
             f.created_at AS createdAt,
             f.updated_at AS updatedAt,
             f.cloud_synced_at AS cloudSyncedAt
       FROM playlist_folders f
       ORDER BY f.position ASC, f.name COLLATE NOCASE`
    )
    .all() as unknown as Array<PlaylistFolderSummary & { cloudSyncedAt: string | null }>
}

export function setPlaylistFolder(playlistId: string, folderId: string | null): void {
  const db = getDb()
  let targetFolderId = folderId
  if (targetFolderId) {
    const exists = db.prepare('SELECT 1 FROM playlist_folders WHERE id = ?').get(targetFolderId)
    if (!exists) targetFolderId = null
  }
  db.prepare('UPDATE playlists SET folder_id = ?, updated_at = ? WHERE id = ?').run(
    targetFolderId,
    new Date().toISOString(),
    playlistId
  )
}

interface SmartPlaylistSourceRow {
  id: string
  isSmart: number | boolean
  smartRules: string | null
}

function buildSmartPlaylistContext(
  rows: SmartPlaylistSourceRow[],
  allTracks: any[]
): {
  playlistTracks: Map<string, Set<string>>
  trackPlaylistMembership: Set<string>
  smartTracks: Map<string, any[]>
} {
  const base = new Map<string, Set<string>>()
  const ptRows = getDb()
    .prepare('SELECT playlist_id, track_id FROM playlist_tracks')
    .all() as Array<{ playlist_id: string; track_id: string }>
  for (const row of ptRows) {
    if (!base.has(row.playlist_id)) base.set(row.playlist_id, new Set())
    base.get(row.playlist_id)!.add(row.track_id)
  }

  const byId = new Map(rows.map((row) => [row.id, row]))
  const memo = new Map<string, Set<string>>()
  const smartTracks = new Map<string, any[]>()

  const resolve = (id: string, stack: Set<string>): Set<string> => {
    const cached = memo.get(id)
    if (cached) return cached
    const row = byId.get(id)
    if (!row) return new Set()

    if (!Boolean(row.isSmart)) {
      const set = base.get(id) ?? new Set<string>()
      memo.set(id, set)
      return set
    }

    // Prevent a smart playlist from recursively referencing itself.
    if (stack.has(id)) return new Set()
    const nextStack = new Set(stack)
    nextStack.add(id)

    let rules: SmartRules | null = null
    try {
      rules = row.smartRules ? normalizeSmartRules(JSON.parse(row.smartRules)) : null
    } catch {
      rules = null
    }
    if (!rules || rules.rules.length === 0) {
      const empty = new Set<string>()
      memo.set(id, empty)
      smartTracks.set(id, [])
      return empty
    }

    // MIXO evaluates "Not In Playlist" against other smart playlists too, so
    // resolve those memberships before evaluating this playlist.
    for (const rule of rules.rules) {
      if (rule.field === 'Not In Playlist' && typeof rule.value === 'string' && rule.value) {
        resolve(rule.value, nextStack)
      }
    }

    const ctxMap = new Map<string, Set<string>>(base)
    for (const [playlistId, set] of memo) ctxMap.set(playlistId, set)
    const membership = new Set<string>()
    for (const set of ctxMap.values()) {
      for (const trackId of set) membership.add(trackId)
    }

    const matched = evaluateSmartRules(rules, allTracks, {
      playlistTracks: ctxMap,
      trackPlaylistMembership: membership
    })
    const set = new Set(matched.map((track: any) => track.id as string))
    memo.set(id, set)
    smartTracks.set(id, matched)
    return set
  }

  for (const row of rows) resolve(row.id, new Set())

  const playlistTracks = new Map<string, Set<string>>(base)
  for (const [playlistId, set] of memo) playlistTracks.set(playlistId, set)
  const trackPlaylistMembership = new Set<string>()
  for (const set of playlistTracks.values()) {
    for (const trackId of set) trackPlaylistMembership.add(trackId)
  }

  return { playlistTracks, trackPlaylistMembership, smartTracks }
}

export function getPlaylists(): Array<{
  id: string
  name: string
  description?: string
  isSmart: boolean
  trackCount: number
  folderId: string | null
  updatedAt: string
  cloudSyncedAt: string | null
}> {
  const rows = getDb()
    .prepare(
      `SELECT p.id, p.name, p.description, p.is_smart AS isSmart,
             (SELECT COUNT(*) FROM playlist_tracks WHERE playlist_id = p.id) AS trackCount,
             p.folder_id AS folderId,
             p.updated_at AS updatedAt,
             p.cloud_synced_at AS cloudSyncedAt,
             p.smart_rules AS smartRules
      FROM playlists p
      ORDER BY p.position ASC, p.name COLLATE NOCASE`
    )
    .all() as unknown as Array<any>
  const hasSmart = rows.some((row) => Boolean(row.isSmart))
  const allTracks = hasSmart ? (getDb().prepare(`SELECT ${TRACK_COLUMNS} FROM tracks`).all() as any[]) : []
  const smartContext = hasSmart ? buildSmartPlaylistContext(rows, allTracks) : null

  return rows.map((row) => {
    let trackCount = Number(row.trackCount ?? 0)
    if (Boolean(row.isSmart)) {
      trackCount = smartContext?.smartTracks.get(row.id)?.length ?? 0
    }
    const { smartRules: _smartRules, ...rest } = row
    return { ...rest, trackCount }
  }) as any
}

export function getPlaylistTracks(playlistId: string): Track[] {
  const playlist = getDb()
    .prepare('SELECT is_smart AS isSmart FROM playlists WHERE id = ?')
    .get(playlistId) as { isSmart: number | boolean } | undefined

  if (playlist && Boolean(playlist.isSmart)) {
    const rows = getDb()
      .prepare('SELECT id, is_smart AS isSmart, smart_rules AS smartRules FROM playlists')
      .all() as unknown as SmartPlaylistSourceRow[]
    const allTracks = getDb().prepare(`SELECT ${TRACK_COLUMNS} FROM tracks`).all() as any[]
    const context = buildSmartPlaylistContext(rows, allTracks)
    return (context.smartTracks.get(playlistId) ?? []) as Track[]
  }

  return getDb()
    .prepare(
      `SELECT ${TRACK_COLUMNS}
       FROM playlist_tracks pt
       JOIN tracks t ON t.id = pt.track_id
       WHERE pt.playlist_id = ?
       ORDER BY pt.position ASC, t.title COLLATE NOCASE`
    )
    .all(playlistId) as unknown as Track[]
}

export function exportM3U8(trackIds: string[]): ExportResult {
  if (trackIds.length === 0) {
    return { format: 'm3u8', success: false, message: 'No hay tracks para exportar', errors: [] }
  }

  const db = getDb()
  const tracks = db
    .prepare(
      `SELECT ${TRACK_COLUMNS} FROM tracks WHERE id IN (${trackIds.map(() => '?').join(',')})`
    )
    .all(...trackIds) as unknown as Track[]

  if (tracks.length === 0) {
    return { format: 'm3u8', success: false, message: 'Tracks no encontrados', errors: [] }
  }

  let content = '#EXTM3U\n'
  const errors: string[] = []
  let exported = 0

  for (const track of tracks) {
    if (!track.filePath || !track.duration) {
      errors.push(`${track.title}: ruta o duración inválida`)
      continue
    }

    // Use just the filename for the M3U8 entry
    const filename = track.filePath.split('/').pop() || 'unknown'
    const relativePath = filename

    content += `#EXTINF:${track.duration},${track.title}\n`
    content += `${relativePath}\n`
    exported += 1
  }

  const filePath = `/tmp/setforge-export-m3u8-${Date.now()}.m3u8`
  const fs = require('node:fs')
  try {
    fs.writeFileSync(filePath, content)
  } catch (err) {
    return {
      format: 'm3u8',
      success: false,
      message: 'No se pudo escribir el archivo',
      errors: [...errors, err instanceof Error ? err.message : String(err)],
    }
  }

  return {
    format: 'm3u8',
    success: true,
    message: `${exported} tracks exportados`,
    filePath,
    stats: {
      totalTracks: tracks.length,
      exportedTracks: exported,
      skippedTracks: tracks.length - exported,
      errors,
    },
  }
}

export function exportRekordboxXML(trackIds: string[]): ExportResult {
  return {
    format: 'rekordbox-xml',
    success: false,
    message: 'Exportación a Rekordbox XML en desarrollo (Fase 5)',
    errors: ['Funcionalidad pendiente para una futura release'],
  }
}

export function exportTraktorNML(trackIds: string[]): ExportResult {
  return {
    format: 'traktor-nml',
    success: false,
    message: 'Exportación a Traktor NML en desarrollo (Fase 5)',
    errors: ['Funcionalidad pendiente para una futura release'],
  }
}

export function exportToUSB(trackIds: string[]): ExportResult {
  return {
    format: 'usb',
    success: false,
    message: 'Preparación de exportación a USB en desarrollo (Fase 5)',
    errors: ['Funcionalidad pendiente para una futura release'],
  }
}

export function addSyncOutbox(entity: string, operation: string, entityId: string, data: unknown, revision: number): void {
  const db = getDb()
  const updatedAt = new Date().toISOString()
  db.prepare(
    'INSERT OR REPLACE INTO sync_outbox (id, entity, operation, entity_id, data, updated_at, device_id, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(randomUUID(), entity, operation, entityId, data == null ? null : JSON.stringify(data), updatedAt, DEVICE_ID, revision)
}

export function getPendingSync(limit = 500): Array<{ id: string; entity: string; operation: string; entityId: string; data: unknown; updatedAt: string; deviceId: string; revision: number }> {
  const db = getDb()
  return db.prepare(
    `SELECT id, entity, operation, entity_id AS entityId, data, updated_at AS updatedAt, device_id AS deviceId, revision
     FROM sync_outbox ORDER BY updated_at ASC LIMIT ?`
  ).all(limit) as Array<{
    id: string
    entity: string
    operation: string
    entityId: string
    data: unknown
    updatedAt: string
    deviceId: string
    revision: number
  }>
}

export function clearSyncOutbox(ids: string[]): void {
  const db = getDb()
  if (ids.length === 0) return
  const placeholders = ids.map(() => '?').join(',')
  db.prepare(`DELETE FROM sync_outbox WHERE id IN (${placeholders})`).run(...ids)
}

export function clearSyncOutboxForEntity(entity: string, entityId: string): void {
  getDb().prepare('DELETE FROM sync_outbox WHERE entity = ? AND entity_id = ?').run(entity, entityId)
}

export function getPendingPlaylistIds(): Set<string> {
  const db = getDb()
  const rows = db
    .prepare("SELECT DISTINCT entity_id FROM sync_outbox WHERE entity = 'playlist'")
    .all() as Array<{ entity_id: string }>
  return new Set(rows.map((r) => r.entity_id))
}

export function getPendingOutboxKeys(): Set<string> {
  const db = getDb()
  const rows = db
    .prepare('SELECT entity, entity_id FROM sync_outbox')
    .all() as Array<{ entity: string; entity_id: string }>
  return new Set(rows.map((r) => `${r.entity}:${r.entity_id}`))
}

export function markPlaylistsCloudSynced(ids: string[]): void {
  if (ids.length === 0) return
  const db = getDb()
  const now = new Date().toISOString()
  const stmt = db.prepare('UPDATE playlists SET cloud_synced_at = ? WHERE id = ?')
  for (const id of ids) stmt.run(now, id)
}

export function markPlaylistFoldersCloudSynced(ids: string[]): void {
  if (ids.length === 0) return
  const db = getDb()
  const now = new Date().toISOString()
  const stmt = db.prepare('UPDATE playlist_folders SET cloud_synced_at = ? WHERE id = ?')
  for (const id of ids) stmt.run(now, id)
}

export function getUnsyncedPlaylistIds(): string[] {
  const db = getDb()
  const rows = db
    .prepare('SELECT id FROM playlists WHERE cloud_synced_at IS NULL')
    .all() as Array<{ id: string }>
  return rows.map((row) => row.id)
}

export function getUnsyncedPlaylistFolderIds(): string[] {
  const db = getDb()
  const rows = db
    .prepare('SELECT id FROM playlist_folders WHERE cloud_synced_at IS NULL')
    .all() as Array<{ id: string }>
  return rows.map((row) => row.id)
}


export interface PlaylistSyncSnapshot {
  id: string
  name: string
  description: string | null
  folderId: string | null
  isSmart?: boolean
  smartRules?: string | null
  tracks: Array<{ trackId: string; position: number }>
  updatedAt: string
}

export function getDeviceId(): string {
  return DEVICE_ID
}

export function getPlaylistSnapshot(id: string): PlaylistSyncSnapshot | null {
  const row = getDb()
    .prepare(
      `SELECT id, name, description, folder_id AS folderId, is_smart AS isSmart,
              smart_rules AS smartRules, updated_at AS updatedAt
       FROM playlists WHERE id = ?`
    )
    .get(id) as
    | {
        id: string
        name: string
        description: string | null
        folderId: string | null
        isSmart: number | boolean
        smartRules: string | null
        updatedAt: string
      }
    | undefined
  if (!row) return null

  const tracks = getDb()
    .prepare(
      `SELECT track_id AS trackId, position FROM playlist_tracks
       WHERE playlist_id = ? ORDER BY position ASC`
    )
    .all(id) as unknown as Array<{ trackId: string; position: number }>

  return { ...row, isSmart: Boolean(row.isSmart), tracks }
}

export function applyRemotePlaylist(snapshot: PlaylistSyncSnapshot): void {
  const db = getDb()
  const exists = db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(snapshot.id)
  const hasSmartFlag = snapshot.isSmart !== undefined
  const isSmart = Boolean(snapshot.isSmart)
  const smartRules = isSmart && snapshot.smartRules ? snapshot.smartRules : null
  const now = new Date().toISOString()

  if (!exists) {
    db.prepare(
      `INSERT INTO playlists (id, name, description, is_smart, smart_rules, created_at, updated_at, position)
       VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT MAX(position) FROM playlists), 0) + 1)`
    ).run(
      snapshot.id,
      snapshot.name,
      snapshot.description ?? null,
      isSmart ? 1 : 0,
      smartRules,
      now,
      now
    )
  } else if (hasSmartFlag) {
    db.prepare(
      'UPDATE playlists SET name = ?, description = ?, is_smart = ?, smart_rules = ? WHERE id = ?'
    ).run(
      snapshot.name,
      snapshot.description ?? null,
      isSmart ? 1 : 0,
      smartRules,
      snapshot.id
    )
  } else {
    db.prepare('UPDATE playlists SET name = ?, description = ? WHERE id = ?').run(
      snapshot.name,
      snapshot.description ?? null,
      snapshot.id
    )
  }

  setPlaylistFolder(snapshot.id, snapshot.folderId ?? null)
  db.prepare('DELETE FROM playlist_tracks WHERE playlist_id = ?').run(snapshot.id)

  if (!isSmart) {
    const insert = db.prepare(
      'INSERT OR REPLACE INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)'
    )
    for (const track of snapshot.tracks) {
      // Remote playlists may reference tracks that are not present on this device.
      const trackId = resolveTrackId(track.trackId)
      const known = db.prepare('SELECT 1 FROM tracks WHERE id = ?').get(trackId)
      if (known) insert.run(snapshot.id, trackId, track.position)
    }
  }

  db.prepare('UPDATE playlists SET cloud_synced_at = ? WHERE id = ?').run(now, snapshot.id)
}

export function upsertCueFromRemote(cue: {
  id: string
  trackId: string
  kind: CueKind
  position: number
  label?: string | null
  color?: string | null
}): void {
  const db = getDb()
  const trackId = resolveTrackId(cue.trackId)
  const known = db.prepare('SELECT 1 FROM tracks WHERE id = ?').get(trackId)
  if (!known) return

  db.prepare(
    `INSERT OR REPLACE INTO cue_points (id, track_id, kind, position, label, color)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(cue.id, trackId, cue.kind, cue.position, cue.label ?? null, cue.color ?? null)
}

export interface TrackSyncSnapshot {
  id: string
  title: string
  artist: string
  album: string
  albumArtist: string | null
  genre: string | null
  year: number | null
  trackNumber: number | null
  duration: number
  bpm: number | null
  musicalKey: string | null
  camelotKey: string | null
  energy: number | null
  rating: number | null
  comment: string | null
  fileSize: number
  fileHash: string | null
  driveFileId: string | null
  driveArtworkId: string | null
  driveWaveformId: string | null
  beatOffset: number
  bpmConfidence: number | null
  keyConfidence: number | null
  analyzedAt: string | null
  composer: string | null
  kind: string | null
  label: string | null
  mix: string | null
  remixer: string | null
  tags: string | null
  grouping: string | null
  bitrate: number | null
  playCount: number | null
  sampleRate: number | null
  trackColor: string | null
  isFavourite: number | boolean | null
  addedAt: string
  updatedAt: string
}

export function getTrackSyncSnapshot(id: string): TrackSyncSnapshot | null {
  const row = getDb()
    .prepare(
      `SELECT id, title, artist, album, album_artist AS albumArtist, genre, year,
              track_number AS trackNumber, duration, bpm, musical_key AS musicalKey,
              camelot_key AS camelotKey, energy, rating, comment,
              file_size AS fileSize, file_hash AS fileHash, drive_file_id AS driveFileId,
              drive_artwork_id AS driveArtworkId, drive_waveform_id AS driveWaveformId,
              beat_offset AS beatOffset, bpm_confidence AS bpmConfidence,
              key_confidence AS keyConfidence, analyzed_at AS analyzedAt,
              composer, kind, label, mix, remixer, tags, grouping, bitrate, play_count AS playCount, sample_rate AS sampleRate, track_color AS trackColor, is_favourite AS isFavourite,
              added_at AS addedAt, updated_at AS updatedAt
       FROM tracks WHERE id = ?`
    )
    .get(id) as TrackSyncSnapshot | undefined
  return row ?? null
}

function mapRemoteTrackId(remoteId: string, localId: string): void {
  if (remoteId === localId) return
  const db = getDb()
  db.prepare('INSERT OR REPLACE INTO track_id_map (remote_id, local_id) VALUES (?, ?)').run(
    remoteId,
    localId
  )
  // Retroactively fix references that arrived before the mapping existed.
  db.prepare(
    `UPDATE OR IGNORE playlist_tracks SET track_id = ? WHERE track_id = ?`
  ).run(localId, remoteId)
  db.prepare(
    `DELETE FROM playlist_tracks WHERE track_id = ? AND playlist_id IN (
      SELECT playlist_id FROM playlist_tracks WHERE track_id = ?
    )`
  ).run(remoteId, localId)
  db.prepare('UPDATE cue_points SET track_id = ? WHERE track_id = ?').run(localId, remoteId)
}

export function resolveTrackId(id: string): string {
  const row = getDb().prepare('SELECT local_id FROM track_id_map WHERE remote_id = ?').get(id) as
    | { local_id: string }
    | undefined
  return row?.local_id ?? id
}

export function applyRemoteTrack(snapshot: TrackSyncSnapshot): void {
  const db = getDb()
  const byId = db.prepare('SELECT id FROM tracks WHERE id = ?').get(snapshot.id) as
    | { id: string }
    | undefined
  const byHash =
    !byId && snapshot.fileHash
      ? (db.prepare('SELECT id FROM tracks WHERE file_hash = ?').get(snapshot.fileHash) as
          | { id: string }
          | undefined)
      : undefined
  const targetId = byId?.id ?? byHash?.id
  if (!targetId) {
    db.prepare(
      `INSERT INTO tracks (
        id, title, artist, album, album_artist, genre, year, track_number, duration,
        bpm, musical_key, camelot_key, energy, rating, comment,
        file_path, file_size, file_hash, artwork_path, drive_file_id, drive_artwork_id, drive_waveform_id, waveform,
        beat_offset, analyzed_at, bpm_confidence, key_confidence,
        composer, kind, label, mix, remixer, tags, grouping, bitrate, play_count, sample_rate, track_color, is_favourite,
        added_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        artist = excluded.artist,
        album = excluded.album,
        album_artist = excluded.album_artist,
        genre = excluded.genre,
        year = excluded.year,
        track_number = excluded.track_number,
        duration = excluded.duration,
        bpm = COALESCE(excluded.bpm, tracks.bpm),
        musical_key = COALESCE(excluded.musical_key, tracks.musical_key),
        camelot_key = COALESCE(excluded.camelot_key, tracks.camelot_key),
        energy = COALESCE(excluded.energy, tracks.energy),
        rating = COALESCE(excluded.rating, tracks.rating),
        comment = COALESCE(excluded.comment, tracks.comment),
        file_size = excluded.file_size,
        file_hash = COALESCE(excluded.file_hash, tracks.file_hash),
        drive_file_id = COALESCE(excluded.drive_file_id, tracks.drive_file_id),
        drive_artwork_id = COALESCE(excluded.drive_artwork_id, tracks.drive_artwork_id),
        drive_waveform_id = COALESCE(excluded.drive_waveform_id, tracks.drive_waveform_id),
        beat_offset = COALESCE(excluded.beat_offset, tracks.beat_offset),
        bpm_confidence = COALESCE(excluded.bpm_confidence, tracks.bpm_confidence),
        key_confidence = COALESCE(excluded.key_confidence, tracks.key_confidence),
        analyzed_at = COALESCE(excluded.analyzed_at, tracks.analyzed_at),
        composer = COALESCE(excluded.composer, tracks.composer),
        kind = COALESCE(excluded.kind, tracks.kind),
        label = COALESCE(excluded.label, tracks.label),
        mix = COALESCE(excluded.mix, tracks.mix),
        remixer = COALESCE(excluded.remixer, tracks.remixer),
        tags = COALESCE(excluded.tags, tracks.tags),
        grouping = COALESCE(excluded.grouping, tracks.grouping),
        bitrate = COALESCE(excluded.bitrate, tracks.bitrate),
        play_count = COALESCE(tracks.play_count, excluded.play_count),
        sample_rate = COALESCE(excluded.sample_rate, tracks.sample_rate),
        track_color = COALESCE(excluded.track_color, tracks.track_color),
        is_favourite = COALESCE(tracks.is_favourite, excluded.is_favourite),
        updated_at = excluded.updated_at`
    ).run(
      snapshot.id,
      snapshot.title,
      snapshot.artist,
      snapshot.album,
      snapshot.albumArtist,
      snapshot.genre,
      snapshot.year,
      snapshot.trackNumber,
      snapshot.duration,
      snapshot.bpm,
      snapshot.musicalKey,
      snapshot.camelotKey,
      snapshot.energy,
      snapshot.rating,
      snapshot.comment,
      snapshot.fileSize,
      snapshot.fileHash,
      snapshot.driveFileId ?? null,
      snapshot.driveArtworkId ?? null,
      snapshot.driveWaveformId ?? null,
      snapshot.beatOffset,
      snapshot.bpmConfidence,
      snapshot.keyConfidence,
      snapshot.analyzedAt,
      snapshot.composer ?? null,
      snapshot.kind ?? null,
      snapshot.label ?? null,
      snapshot.mix ?? null,
      snapshot.remixer ?? null,
      snapshot.tags ?? null,
      snapshot.grouping ?? null,
      snapshot.bitrate ?? null,
      snapshot.playCount ?? 0,
      snapshot.sampleRate ?? null,
      snapshot.trackColor ?? null,
      snapshot.isFavourite ? 1 : 0,
      snapshot.addedAt,
      snapshot.updatedAt
    )
    return
  }

  if (targetId !== snapshot.id) {
    mapRemoteTrackId(snapshot.id, targetId)
  }

  db.prepare(
    `UPDATE tracks SET
      title = ?,
      artist = ?,
      album = ?,
      album_artist = ?,
      genre = ?,
      year = ?,
      track_number = ?,
      duration = ?,
      bpm = COALESCE(?, bpm),
      musical_key = COALESCE(?, musical_key),
      camelot_key = COALESCE(?, camelot_key),
      energy = COALESCE(?, energy),
      rating = COALESCE(?, rating),
      comment = COALESCE(?, comment),
      file_size = ?,
      file_hash = COALESCE(?, file_hash),
      drive_file_id = COALESCE(?, drive_file_id),
      drive_artwork_id = COALESCE(?, drive_artwork_id),
      drive_waveform_id = COALESCE(?, drive_waveform_id),
      beat_offset = COALESCE(?, beat_offset),
      bpm_confidence = COALESCE(?, bpm_confidence),
      key_confidence = COALESCE(?, key_confidence),
      analyzed_at = COALESCE(?, analyzed_at),
      composer = COALESCE(?, composer),
      kind = COALESCE(?, kind),
      label = COALESCE(?, label),
      mix = COALESCE(?, mix),
      remixer = COALESCE(?, remixer),
      tags = COALESCE(?, tags),
      grouping = COALESCE(?, grouping),
      bitrate = COALESCE(?, bitrate),
      play_count = COALESCE(?, play_count),
      sample_rate = COALESCE(?, sample_rate),
      track_color = COALESCE(?, track_color),
      is_favourite = COALESCE(?, is_favourite),
      updated_at = ?
     WHERE id = ?`
  ).run(
    snapshot.title,
    snapshot.artist,
    snapshot.album,
    snapshot.albumArtist,
    snapshot.genre,
    snapshot.year,
    snapshot.trackNumber,
    snapshot.duration,
    snapshot.bpm,
    snapshot.musicalKey,
    snapshot.camelotKey,
    snapshot.energy,
    snapshot.rating,
    snapshot.comment,
    snapshot.fileSize,
    snapshot.fileHash,
    snapshot.driveFileId ?? null,
    snapshot.driveArtworkId ?? null,
    snapshot.driveWaveformId ?? null,
    snapshot.beatOffset,
    snapshot.bpmConfidence,
    snapshot.keyConfidence,
    snapshot.analyzedAt,
    snapshot.composer ?? null,
    snapshot.kind ?? null,
    snapshot.label ?? null,
    snapshot.mix ?? null,
    snapshot.remixer ?? null,
    snapshot.tags ?? null,
    snapshot.grouping ?? null,
    snapshot.bitrate ?? null,
    snapshot.playCount ?? null,
    snapshot.sampleRate ?? null,
    snapshot.trackColor ?? null,
    snapshot.isFavourite == null ? null : (snapshot.isFavourite ? 1 : 0),
    snapshot.updatedAt,
    targetId
  )
}

export interface PlaylistFolderSyncSnapshot {
  id: string
  name: string
  createdAt: string
  updatedAt: string
}

export function getPlaylistFolderSyncSnapshot(id: string): PlaylistFolderSyncSnapshot | null {
  const row = getDb()
    .prepare(
      `SELECT id, name, created_at AS createdAt, updated_at AS updatedAt
       FROM playlist_folders WHERE id = ?`
    )
    .get(id) as PlaylistFolderSyncSnapshot | undefined
  return row ?? null
}

export function applyRemotePlaylistFolder(snapshot: PlaylistFolderSyncSnapshot): void {
  const db = getDb()
  const exists = db
    .prepare('SELECT 1 FROM playlist_folders WHERE id = ?')
    .get(snapshot.id) as { 1: number } | undefined
  if (!exists) {
    db.prepare(
      `INSERT INTO playlist_folders (id, name, created_at, updated_at, position)
       VALUES (?, ?, ?, ?, COALESCE((SELECT MAX(position) FROM playlist_folders), 0) + 1)`
    ).run(snapshot.id, snapshot.name, snapshot.createdAt, snapshot.updatedAt)
  } else {
    db.prepare('UPDATE playlist_folders SET name = ?, updated_at = ? WHERE id = ?').run(
      snapshot.name,
      snapshot.updatedAt,
      snapshot.id
    )
  }
  db.prepare('UPDATE playlist_folders SET cloud_synced_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    snapshot.id
  )
}

export function getTracksPendingDriveUpload(limit = 20): Array<{
  id: string
  filePath: string
  fileHash: string
  title: string
}> {
  return getDb()
    .prepare(
      `SELECT id, file_path AS filePath, file_hash AS fileHash, title
       FROM tracks
       WHERE file_path IS NOT NULL AND file_path != ''
         AND file_hash IS NOT NULL AND file_hash != ''
         AND (drive_file_id IS NULL OR drive_file_id = '')
       LIMIT ?`
    )
    .all(limit) as Array<{ id: string; filePath: string; fileHash: string; title: string }>
}

export function getTracksPendingCompressedUpload(limit = 20): Array<{
  id: string
  title: string
}> {
  return getDb()
    .prepare(
      `SELECT id, title
       FROM tracks
       WHERE file_path IS NOT NULL AND file_path != ''
         AND (drive_audio_id IS NULL OR drive_audio_id = '')
       LIMIT ?`
    )
    .all(limit) as Array<{ id: string; title: string }>
}

export function getTracksWithDuplicateDriveFiles(limit = 20): Array<{
  id: string
  driveFileId: string
  driveAudioId: string
}> {
  return getDb()
    .prepare(
      `SELECT id, drive_file_id AS driveFileId, drive_audio_id AS driveAudioId
       FROM tracks
       WHERE drive_file_id IS NOT NULL AND drive_file_id != ''
         AND drive_audio_id IS NOT NULL AND drive_audio_id != ''
         AND drive_file_id != drive_audio_id
       LIMIT ?`
    )
    .all(limit) as Array<{ id: string; driveFileId: string; driveAudioId: string }>
}

export function getTracksPendingArtworkUpload(limit = 20): Array<{  id: string
  artworkPath: string
  fileHash: string | null
  title: string
}> {
  return getDb()
    .prepare(
      `SELECT id, artwork_path AS artworkPath, file_hash AS fileHash, title
       FROM tracks
       WHERE artwork_path IS NOT NULL AND artwork_path != ''
         AND (drive_artwork_id IS NULL OR drive_artwork_id = '')
       LIMIT ?`
    )
    .all(limit) as Array<{ id: string; artworkPath: string; fileHash: string | null; title: string }>
}

export function getTracksPendingWaveformUpload(limit = 20): Array<{
  id: string
  waveform: string
  fileHash: string | null
  title: string
}> {
  return getDb()
    .prepare(
      `SELECT id, waveform, file_hash AS fileHash, title
       FROM tracks
       WHERE waveform IS NOT NULL AND waveform != ''
         AND (drive_waveform_id IS NULL OR drive_waveform_id = '')
       LIMIT ?`
    )
    .all(limit) as Array<{ id: string; waveform: string; fileHash: string | null; title: string }>
}

export function markTrackDriveArtworkId(trackId: string, driveFileId: string): void {
  getDb().prepare('UPDATE tracks SET drive_artwork_id = ?, updated_at = ? WHERE id = ?').run(driveFileId, new Date().toISOString(), trackId)
}

export function markTrackDriveWaveformId(trackId: string, driveFileId: string): void {
  getDb().prepare('UPDATE tracks SET drive_waveform_id = ?, updated_at = ? WHERE id = ?').run(driveFileId, new Date().toISOString(), trackId)
}

export function getTracksPendingArtworkDownload(limit = 20): Array<{
  id: string
  driveArtworkId: string
  artworkPath: string | null
  title: string
}> {
  return getDb()
    .prepare(
      `SELECT id, drive_artwork_id AS driveArtworkId, artwork_path AS artworkPath, title
       FROM tracks
       WHERE drive_artwork_id IS NOT NULL AND drive_artwork_id != ''
         AND (
           artwork_path IS NULL OR artwork_path = ''
           OR (artwork_path NOT GLOB '/*' AND artwork_path NOT GLOB '*:*')
         )
       LIMIT ?`
    )
    .all(limit) as Array<{ id: string; driveArtworkId: string; artworkPath: string | null; title: string }>
}

export function getTracksPendingWaveformDownload(limit = 20): Array<{
  id: string
  driveWaveformId: string
  title: string
}> {
  return getDb()
    .prepare(
      `SELECT id, drive_waveform_id AS driveWaveformId, title
       FROM tracks
       WHERE drive_waveform_id IS NOT NULL AND drive_waveform_id != ''
         AND (waveform IS NULL OR waveform = '')
       LIMIT ?`
    )
    .all(limit) as Array<{ id: string; driveWaveformId: string; title: string }>
}

export function setTrackArtworkPath(trackId: string, artworkPath: string): void {
  getDb().prepare('UPDATE tracks SET artwork_path = ?, updated_at = ? WHERE id = ?').run(artworkPath, new Date().toISOString(), trackId)
}

export function setTrackWaveform(trackId: string, waveform: string): void {
  getDb().prepare('UPDATE tracks SET waveform = ?, updated_at = ? WHERE id = ?').run(waveform, new Date().toISOString(), trackId)
}

export function setTrackLocalPath(trackId: string, filePath: string): void {
  getDb()
    .prepare('UPDATE tracks SET file_path = ?, updated_at = ? WHERE id = ?')
    .run(filePath, new Date().toISOString(), trackId)
}

export function clearTrackLocalPath(trackId: string): void {
  const db = getDb()
  const row = db.prepare('SELECT file_path FROM tracks WHERE id = ?').get(trackId) as { file_path: string | null } | undefined
  const original = row?.file_path ?? null
  db.prepare('UPDATE tracks SET original_file_path = COALESCE(original_file_path, ?), file_path = NULL, updated_at = ? WHERE id = ?')
    .run(original, new Date().toISOString(), trackId)
}

export function getTrackOriginalFilePath(trackId: string): string | null {
  const row = getDb().prepare('SELECT original_file_path FROM tracks WHERE id = ?').get(trackId) as { original_file_path: string | null } | undefined
  return row?.original_file_path ?? null
}

export function getTracksMissingFileHash(limit = 20): Array<{ id: string; filePath: string }> {
  return getDb()
    .prepare(
      `SELECT id, file_path AS filePath
       FROM tracks
       WHERE file_path IS NOT NULL AND file_path != '' AND (file_hash IS NULL OR file_hash = '')
       LIMIT ?`
    )
    .all(limit) as Array<{ id: string; filePath: string }>
}

export function setTrackFileHash(trackId: string, fileHash: string): void {
  getDb()
    .prepare('UPDATE tracks SET file_hash = ?, updated_at = ? WHERE id = ?')
    .run(fileHash, new Date().toISOString(), trackId)
}



export function getCloudDownloadCounts(): { downloaded: number; pending: number } {
  const db = getDb()
  const downloaded = (db.prepare(
    `SELECT COUNT(*) AS n FROM tracks WHERE drive_file_id IS NOT NULL AND drive_file_id != '' AND file_path IS NOT NULL AND file_path != ''`
  ).get() as { n: number }).n
  const pending = (db.prepare(
    `SELECT COUNT(*) AS n FROM tracks WHERE drive_file_id IS NOT NULL AND drive_file_id != '' AND (file_path IS NULL OR file_path = '')`
  ).get() as { n: number }).n
  return { downloaded, pending }
}

export function getDownloadedCloudAudioPaths(): Array<{ id: string; filePath: string }> {
  return getDb().prepare(
    `SELECT id, file_path AS filePath FROM tracks WHERE file_path IS NOT NULL AND file_path != ''`
  ).all() as Array<{ id: string; filePath: string }>
}
export function clearCloudDownloadCachePaths(cloudBaseDir: string): { removedAudio: number; removedArtwork: number; removedWaveforms: number } {
  const db = getDb()
  const now = new Date().toISOString()
  let removedAudio = 0
  let removedArtwork = 0
  let removedWaveforms = 0

  const audioRows = db.prepare(
    `SELECT id, file_path AS filePath FROM tracks
     WHERE drive_file_id IS NOT NULL AND drive_file_id != ''
       AND file_path IS NOT NULL AND file_path != ''`
  ).all() as Array<{ id: string; filePath: string }>
  const clearAudio = db.prepare('UPDATE tracks SET file_path = NULL, updated_at = ? WHERE id = ?')
  for (const row of audioRows) {
    if (row.filePath.startsWith(cloudBaseDir)) {
      try { if (existsSync(row.filePath)) rmSync(row.filePath, { force: true }) } catch { /* ignore */ }
      clearAudio.run(now, row.id)
      removedAudio++
    }
  }

  const artRows = db.prepare(
    `SELECT id, artwork_path AS artworkPath FROM tracks
     WHERE drive_artwork_id IS NOT NULL AND drive_artwork_id != ''
       AND artwork_path IS NOT NULL AND artwork_path != ''`
  ).all() as Array<{ id: string; artworkPath: string }>
  const clearArt = db.prepare('UPDATE tracks SET artwork_path = NULL, updated_at = ? WHERE id = ?')
  for (const row of artRows) {
    const abs = row.artworkPath.startsWith('/') ? row.artworkPath : join(cloudBaseDir, 'Artwork', row.artworkPath)
    if (abs.startsWith(cloudBaseDir)) {
      try { if (existsSync(abs)) rmSync(abs, { force: true }) } catch { /* ignore */ }
      clearArt.run(now, row.id)
      removedArtwork++
    }
  }

  const wfRows = db.prepare(
    `SELECT id FROM tracks WHERE drive_waveform_id IS NOT NULL AND drive_waveform_id != ''`
  ).all() as Array<{ id: string }>
  for (const row of wfRows) {
    const wfPath = join(cloudBaseDir, 'Waveforms', `${row.id}.json`)
    if (existsSync(wfPath)) {
      try { rmSync(wfPath, { force: true }); removedWaveforms++ } catch { /* ignore */ }
    }
  }

  return { removedAudio, removedArtwork, removedWaveforms }
}
export function getTrackCloudRelativePath(trackId: string): string {
  const row = getDb()
    .prepare(
      `SELECT pf.name AS folderName, p.name AS playlistName
       FROM playlist_tracks pt
       JOIN playlists p ON p.id = pt.playlist_id
       LEFT JOIN playlist_folders pf ON pf.id = p.folder_id
       WHERE pt.track_id = ?
       ORDER BY pf.name IS NULL, pf.name COLLATE NOCASE, p.name COLLATE NOCASE
       LIMIT 1`
    )
    .get(trackId) as { folderName: string | null; playlistName: string } | undefined
  const safe = (s: string) => s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 120)
  if (!row) return ''
  const parts = [] as string[]
  if (row.folderName) parts.push(safe(row.folderName))
  if (row.playlistName) parts.push(safe(row.playlistName))
  return parts.join('/')
}
