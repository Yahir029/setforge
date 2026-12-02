import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'
import { app } from 'electron'
import type { AnalysisResult } from '@setforge/audio'
import type {
  CueKind,
  CuePoint,
  ExportResult,
  LibraryStats,
  PlaylistFolderSummary,
  Track
} from '@setforge/core'
import type { LibraryFolder } from '../shared/ipc'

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
  beat_offset AS beatOffset,
  analyzed_at AS analyzedAt,
  bpm_confidence AS bpmConfidence,
  key_confidence AS keyConfidence,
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
        file_path, file_size, file_hash, artwork_path, added_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      track.filePath,
      track.fileSize ?? null,
      track.fileHash ?? null,
      track.artworkPath ?? null,
      track.addedAt,
      track.updatedAt
    )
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

export function getLibraryRoots(): string[] {
  return getDb()
    .prepare('SELECT path FROM library_roots ORDER BY path')
    .all()
    .map((row) => (row as { path: string }).path)
}

export function addLibraryRoot(path: string): void {
  getDb().prepare('INSERT OR IGNORE INTO library_roots (path) VALUES (?)').run(path)
}

export function getFolderTree(): LibraryFolder[] {
  const rows = getDb().prepare('SELECT file_path AS filePath FROM tracks').all() as Array<{
    filePath: string
  }>

  const dirs = rows.map((row) => dirname(row.filePath))

  const contains = (parent: string, child: string): boolean => {
    if (parent === child) return true
    const prefix = parent.endsWith(sep) ? parent : `${parent}${sep}`
    return child.startsWith(prefix)
  }

  // Backfill roots if none stored yet.
  let rootPaths = getLibraryRoots()
  if (rootPaths.length === 0 && dirs.length > 0) {
    let root = dirs[0]
    for (const dir of dirs) {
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

    const allDirs: string[] = []
    const walk = (directory: string, depth: number): void => {
      if (depth > 12) return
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
        walk(join(directory, entry.name), depth + 1)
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

    const directCounts = new Map<string, number>()
    for (const dir of dirs) {
      if (!contains(root, dir)) continue
      directCounts.set(dir, (directCounts.get(dir) ?? 0) + 1)
    }

    for (const [dir, count] of directCounts) {
      let node = nodes.get(dir)
      let guard = 0
      while (node && guard < 4096) {
        node.trackCount += count
        if (node.path === root) break
        node = nodes.get(dirname(node.path))
        guard += 1
      }
    }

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

  return {
    tracks: Number(row?.tracks ?? 0),
    analyzed: Number(row?.analyzed ?? 0),
    playlists: Number(row?.playlists ?? 0),
    duplicates: 0
  }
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

  const conditions: string[] = []
  const parameters: string[] = []

  if (ids) {
    conditions.push(`id IN (${ids.map(() => '?').join(', ')})`)
    parameters.push(...ids)
  }

  if (!force) conditions.push('analyzed_at IS NULL')

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  return getDb()
    .prepare(
      `SELECT id, title, file_path AS filePath FROM tracks ${where} ORDER BY added_at`
    )
    .all(...parameters) as unknown as AnalysisTarget[]
}

export function saveAnalysis(trackId: string, result: AnalysisResult): void {
  const waveform = JSON.stringify(result.waveform.peaks)
  const analyzedAt = new Date().toISOString()

  getDb()
    .prepare(
      `
      UPDATE tracks SET
        bpm = COALESCE(?, bpm),
        musical_key = COALESCE(?, musical_key),
        camelot_key = COALESCE(?, camelot_key),
        energy = COALESCE(?, energy),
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
      result.beatOffset,
      waveform,
      result.bpmConfidence,
      result.keyConfidence,
      analyzedAt,
      analyzedAt,
      trackId
    )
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

export function addTrackToPlaylist(playlistId: string, trackId: string, position?: number): void {
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO playlist_tracks (playlist_id, track_id, position)
       VALUES (?, ?, COALESCE(?, (SELECT COALESCE(MAX(position), 0) + 1 FROM playlist_tracks WHERE playlist_id = ?)))`
    )
    .run(playlistId, trackId, position ?? null, playlistId)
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

export function getPlaylistFolders(): PlaylistFolderSummary[] {
  return getDb()
    .prepare(
      `SELECT f.id, f.name,
             (SELECT COUNT(*) FROM playlists p WHERE p.folder_id = f.id) AS playlistCount,
             f.created_at AS createdAt,
             f.updated_at AS updatedAt
       FROM playlist_folders f
       ORDER BY f.position ASC, f.name COLLATE NOCASE`
    )
    .all() as unknown as PlaylistFolderSummary[]
}

export function setPlaylistFolder(playlistId: string, folderId: string | null): void {
  getDb()
    .prepare('UPDATE playlists SET folder_id = ?, updated_at = ? WHERE id = ?')
    .run(folderId, new Date().toISOString(), playlistId)
}

export function getPlaylists(): Array<{
  id: string
  name: string
  description?: string
  isSmart: boolean
  trackCount: number
  folderId: string | null
  updatedAt: string
}> {
  return getDb()
    .prepare(
      `SELECT p.id, p.name, p.description, p.is_smart AS isSmart,
             (SELECT COUNT(*) FROM playlist_tracks WHERE playlist_id = p.id) AS trackCount,
             p.folder_id AS folderId,
             p.updated_at AS updatedAt
      FROM playlists p
      ORDER BY p.position ASC, p.name COLLATE NOCASE`
    )
    .all() as unknown as Array<{
      id: string
      name: string
      description?: string
      isSmart: boolean
      trackCount: number
      folderId: string | null
      updatedAt: string
    }>
}

export function getPlaylistTracks(playlistId: string): Track[] {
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
    'SELECT id, entity, operation, entity_id, data, updated_at, device_id, revision FROM sync_outbox ORDER BY updated_at ASC LIMIT ?'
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


export interface PlaylistSyncSnapshot {
  id: string
  name: string
  description: string | null
  folderId: string | null
  tracks: Array<{ trackId: string; position: number }>
  updatedAt: string
}

export function getDeviceId(): string {
  return DEVICE_ID
}

export function getPlaylistSnapshot(id: string): PlaylistSyncSnapshot | null {
  const row = getDb()
    .prepare(
      `SELECT id, name, description, folder_id AS folderId, updated_at AS updatedAt
       FROM playlists WHERE id = ?`
    )
    .get(id) as
    | { id: string; name: string; description: string | null; folderId: string | null; updatedAt: string }
    | undefined
  if (!row) return null

  const tracks = getDb()
    .prepare(
      `SELECT track_id AS trackId, position FROM playlist_tracks
       WHERE playlist_id = ? ORDER BY position ASC`
    )
    .all(id) as unknown as Array<{ trackId: string; position: number }>

  return { ...row, tracks }
}

export function applyRemotePlaylist(snapshot: PlaylistSyncSnapshot): void {
  const db = getDb()
  const exists = db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(snapshot.id)

  if (!exists) {
    createPlaylist(snapshot.id, snapshot.name, snapshot.description ?? undefined)
  } else {
    updatePlaylist(snapshot.id, {
      name: snapshot.name,
      ...(snapshot.description != null ? { description: snapshot.description } : {})
    })
  }

  setPlaylistFolder(snapshot.id, snapshot.folderId ?? null)
  db.prepare('DELETE FROM playlist_tracks WHERE playlist_id = ?').run(snapshot.id)

  const insert = db.prepare(
    'INSERT OR REPLACE INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)'
  )
  for (const track of snapshot.tracks) {
    // Remote playlists may reference tracks that are not present on this device.
    const known = db.prepare('SELECT 1 FROM tracks WHERE id = ?').get(track.trackId)
    if (known) insert.run(snapshot.id, track.trackId, track.position)
  }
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
  const known = db.prepare('SELECT 1 FROM tracks WHERE id = ?').get(cue.trackId)
  if (!known) return

  db.prepare(
    `INSERT OR REPLACE INTO cue_points (id, track_id, kind, position, label, color)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(cue.id, cue.trackId, cue.kind, cue.position, cue.label ?? null, cue.color ?? null)
}
