import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { LibraryStats, Track } from '@setforge/core'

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
  energy,
  rating,
  comment,
  file_path AS filePath,
  file_size AS fileSize,
  file_hash AS fileHash,
  artwork_path AS artworkPath,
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

  if (version >= 1) return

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
        duration, bpm, musical_key, energy, rating, comment,
        file_path, file_size, file_hash, artwork_path, added_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        energy = COALESCE(excluded.energy, tracks.energy),
        rating = COALESCE(tracks.rating, excluded.rating),
        comment = excluded.comment,
        file_path = excluded.file_path,
        file_size = excluded.file_size,
        file_hash = COALESCE(excluded.file_hash, tracks.file_hash),
        artwork_path = COALESCE(excluded.artwork_path, tracks.artwork_path),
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
      track.energy ?? null,
      track.rating ?? null,
      track.comment ?? null,
      track.filePath,
      track.fileSize ?? null,
      track.fileHash ?? null,
      track.artworkPath ?? null,
      track.addedAt,
      track.updatedAt
    )
}

export function getTracks(query = '', limit = 500, offset = 0): Track[] {
  const db = getDb()
  const term = query.trim()

  if (term) {
    const like = `%${term}%`
    return db
      .prepare(
        `
        SELECT ${TRACK_COLUMNS}
        FROM tracks
        WHERE title LIKE ? OR artist LIKE ? OR album LIKE ? OR genre LIKE ?
        ORDER BY artist COLLATE NOCASE, title COLLATE NOCASE
        LIMIT ? OFFSET ?
      `
      )
      .all(like, like, like, like, limit, offset) as unknown as Track[]
  }

  return db
    .prepare(
      `
      SELECT ${TRACK_COLUMNS}
      FROM tracks
      ORDER BY artist COLLATE NOCASE, title COLLATE NOCASE
      LIMIT ? OFFSET ?
    `
    )
    .all(limit, offset) as unknown as Track[]
}

export function countTracks(query = ''): number {
  const db = getDb()
  const term = query.trim()

  if (term) {
    const like = `%${term}%`
    const row = db
      .prepare(
        `
        SELECT COUNT(*) AS total
        FROM tracks
        WHERE title LIKE ? OR artist LIKE ? OR album LIKE ? OR genre LIKE ?
      `
      )
      .get(like, like, like, like) as { total: number } | undefined
    return Number(row?.total ?? 0)
  }

  const row = db.prepare('SELECT COUNT(*) AS total FROM tracks').get() as
    | { total: number }
    | undefined
  return Number(row?.total ?? 0)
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

  return {
    tracks: Number(row?.tracks ?? 0),
    analyzed: Number(row?.analyzed ?? 0),
    playlists: Number(row?.playlists ?? 0),
    duplicates: 0
  }
}
