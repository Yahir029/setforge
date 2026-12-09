import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, mkdirSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import { readdir, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { app } from 'electron'
import { parseFile } from 'music-metadata'
import { camelotForKey } from '@setforge/core'
import type { Track } from '@setforge/core'
import type { ImportProgress, ImportSummary } from '../shared/ipc'
import { deleteTrack, hasTrack, upsertTrack } from './db'

const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.flac',
  '.wav',
  '.aiff',
  '.aif',
  '.m4a',
  '.aac',
  '.ogg',
  '.oga',
  '.opus',
  '.wma'
])

const ARTWORK_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp'
}

const IMPORT_CONCURRENCY = 4

let artworkDirectory: string | null = null

export function getArtworkDir(): string {
  if (!artworkDirectory) {
    artworkDirectory = join(app.getPath('music'), 'SETFORGE', 'Artwork')
    mkdirSync(artworkDirectory, { recursive: true })
  }
  return artworkDirectory
}

function trackIdForPath(filePath: string): string {
  return createHash('sha1').update(resolve(filePath)).digest('hex').slice(0, 20)
}

export async function computeFileHash(filePath: string): Promise<string> {
  return await new Promise<string>((resolveHash, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolveHash(hash.digest('hex')))
  })
}

function cleanText(value?: string | null): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

function joinValues(values?: Array<string | null | undefined>): string | undefined {
  const cleaned = (values ?? [])
    .map((value) => cleanText(value))
    .filter((value): value is string => Boolean(value))
  return cleaned.length > 0 ? Array.from(new Set(cleaned)).join(', ') : undefined
}

function extractTags(metadata: any): string | undefined {
  const values: string[] = []
  const mood = metadata?.common?.mood
  if (typeof mood === 'string') {
    values.push(...mood.split(/[;,]/).map((value) => value.trim()))
  }
  const native = (metadata?.native ?? {}) as Record<
    string,
    Array<{ id?: unknown; value?: unknown }>
  >
  for (const entries of Object.values(native)) {
    for (const entry of entries) {
      const id = String(entry.id ?? '').toLowerCase()
      if (!id.includes('tag') && !id.includes('mood') && !id.includes('keyword')) continue
      if (typeof entry.value === 'string') {
        values.push(...entry.value.split(/[;,]/).map((value) => value.trim()))
      }
    }
  }
  return joinValues(values)
}

function artworkExtension(format: string): string {
  return ARTWORK_EXTENSIONS[format.toLowerCase()] ?? 'jpg'
}

async function saveArtwork(
  trackId: string,
  picture: { format: string; data: Uint8Array }
): Promise<string | null> {
  if (!picture.data || picture.data.length === 0) return null

  const filename = `${trackId}.${artworkExtension(picture.format)}`
  await writeFile(join(getArtworkDir(), filename), picture.data)
  return filename
}

async function collectAudioFiles(root: string): Promise<string[]> {
  const files: string[] = []
  const pending: string[] = [root]

  while (pending.length > 0) {
    const directory = pending.pop()
    if (!directory) continue

    let entries: Dirent[]
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue

      const fullPath = join(directory, entry.name)
      if (entry.isDirectory()) {
        pending.push(fullPath)
      } else if (entry.isFile() && AUDIO_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        files.push(fullPath)
      }
    }
  }

  return files
}

async function importFile(filePath: string): Promise<{ created: boolean; trackId: string; duration: number }> {
  const absolutePath = resolve(filePath)
  const fileInfo = await stat(absolutePath)
  const trackId = trackIdForPath(absolutePath)
  const existed = hasTrack(trackId)

  const [metadata, fileHash] = await Promise.all([
    parseFile(absolutePath, { duration: true }),
    computeFileHash(absolutePath).catch(() => null)
  ])
  const common = metadata.common
  const picture = common.picture?.[0]
  const artworkPath = picture ? await saveArtwork(trackId, picture) : null
  const now = new Date().toISOString()

  const genre = common.genres?.map((value) => value.trim()).filter(Boolean).join(', ')
  const musicalKey = cleanText(common.key)
  const firstRating = common.rating?.[0]
  const comment = common.comments
    ?.map((value) => value.text?.trim())
    .filter(Boolean)
    .join(' ')

  const track: Track = {
    id: trackId,
    title: cleanText(common.title) ?? basename(absolutePath, extname(absolutePath)),
    artist:
      cleanText(common.artist) ?? cleanText(common.albumArtist) ?? 'Artista desconocido',
    album: cleanText(common.album),
    albumArtist: cleanText(common.albumArtist),
    genre: genre || undefined,
    year: common.year ?? undefined,
    trackNumber: common.trackNumber ?? undefined,
    duration: metadata.format.duration ?? 0,
    bpm: common.bpm ?? undefined,
    musicalKey,
    camelotKey: camelotForKey(musicalKey) ?? undefined,
    energy: undefined,
    rating: firstRating?.rating != null ? Math.round(firstRating.rating * 5) : undefined,
    comment: cleanText(comment),
    filePath: absolutePath,
    fileSize: fileInfo.size,
    fileHash: fileHash ?? undefined,
    artworkPath: artworkPath ?? undefined,
    composer: joinValues(common.composers) ?? undefined,
    kind: cleanText(metadata.format.container) ?? cleanText(metadata.format.codec) ?? undefined,
    label: joinValues(common.labels) ?? undefined,
    mix: joinValues([...(common.mixers ?? []), ...(common.djMixers ?? [])]) ?? undefined,
    remixer: joinValues(common.remixers) ?? undefined,
    tags: extractTags(metadata) ?? undefined,
    grouping: cleanText(common.grouping) ?? undefined,
    bitrate: metadata.format.bitrate ? Math.round(metadata.format.bitrate / 1000) : undefined,
    sampleRate: metadata.format.sampleRate ?? undefined,
    addedAt: now,
    updatedAt: now
  }

  upsertTrack(track)
  return { created: !existed, trackId, duration: track.duration ?? 0 }
}

export async function importM3U(
  filePath: string,
  onProgress: (progress: ImportProgress) => void,
  options?: { excludeTracksUnder10s?: boolean }
): Promise<ImportSummary & { playlistId?: string; playlistName?: string }> {
  const source = resolve(filePath)
  const info = await stat(source).catch(() => null)
  if (!info?.isFile()) throw new Error('El archivo M3U no es válido.')

  const raw = await (await import('node:fs/promises')).readFile(source, 'utf8')
  const baseDir = dirname(source)
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  const files: string[] = []
  for (const line of lines) {
    const cleaned = line.replace(/^file:\/\//i, '')
    const abs = cleaned.startsWith('/') ? cleaned : resolve(baseDir, cleaned)
    if (AUDIO_EXTENSIONS.has(extname(abs).toLowerCase())) files.push(abs)
  }

  if (files.length === 0) {
    throw new Error('No se encontraron pistas de audio válidas en el M3U.')
  }

  const summary: ImportSummary & { playlistId?: string; playlistName?: string } = {
    total: files.length,
    imported: 0,
    updated: 0,
    failed: 0,
    errors: []
  }

  let processed = 0
  let cursor = 0
  const importedIds: string[] = []
  onProgress({ phase: 'importing', processed: 0, total: files.length })

  const worker = async (): Promise<void> => {
    while (cursor < files.length) {
      const index = cursor++
      const file = files[index]
      if (!file) return
      try {
        const exists = await stat(file).then(s => s.isFile()).catch(() => false)
        if (!exists) throw new Error('archivo no encontrado')
        const result = await importFile(file)
        if (options?.excludeTracksUnder10s && (result.duration ?? 0) > 0 && (result.duration ?? 0) < 10) {
          deleteTrack(result.trackId)
        } else {
          if (result.created) summary.imported += 1
          else summary.updated += 1
          importedIds.push(result.trackId)
        }
      } catch (error) {
        summary.failed += 1
        if (summary.errors.length < 20) {
          const message = error instanceof Error ? error.message : 'error desconocido'
          summary.errors.push(`${basename(file)}: ${message}`)
        }
      } finally {
        processed += 1
        onProgress({ phase: 'importing', processed, total: files.length, currentFile: basename(file) })
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(IMPORT_CONCURRENCY, files.length) }, () => worker()))

  // Create playlist from M3U
  const playlistName = basename(source, extname(source)) || 'M3U Import'
  const { createPlaylist, addTrackToPlaylist, getPlaylists } = await import('./db')
  const existing = getPlaylists().find((p) => p.name.toLowerCase() === playlistName.toLowerCase())
  const playlistId = existing?.id ?? randomUUID()
  if (!existing) createPlaylist(playlistId, playlistName)
  for (const trackId of importedIds) {
    try { addTrackToPlaylist(playlistId, trackId) } catch {}
  }
  summary.playlistId = playlistId
  summary.playlistName = playlistName

  onProgress({ phase: 'done', processed, total: files.length })
  return summary
}

export async function importFolder(
  folderPath: string,
  onProgress: (progress: ImportProgress) => void,
  options?: { excludeTracksUnder10s?: boolean; importFoldersAsPlaylists?: boolean }
): Promise<ImportSummary> {
  const root = resolve(folderPath)
  const folderInfo = await stat(root).catch(() => null)

  if (!folderInfo?.isDirectory()) {
    throw new Error('La ruta seleccionada no es una carpeta válida.')
  }

  onProgress({ phase: 'scanning', processed: 0, total: 0 })
  const files = await collectAudioFiles(root)

  if (files.length === 0) {
    throw new Error('No se encontraron archivos de audio en esa carpeta.')
  }

  const summary: ImportSummary = {
    total: files.length,
    imported: 0,
    updated: 0,
    failed: 0,
    errors: []
  }

  let processed = 0
  let cursor = 0
  const importedByPlaylist = new Map<string, string[]>()

  onProgress({ phase: 'importing', processed: 0, total: files.length })

  const worker = async (): Promise<void> => {
    while (cursor < files.length) {
      const index = cursor
      cursor += 1

      const file = files[index]
      if (!file) return

      try {
        const result = await importFile(file)
        if (options?.excludeTracksUnder10s && (result.duration ?? 0) > 0 && (result.duration ?? 0) < 10) {
          deleteTrack(result.trackId)
          // Count as skipped by not incrementing imported/updated.
        } else {
          if (result.created) {
            summary.imported += 1
          } else {
            summary.updated += 1
          }
          if (options?.importFoldersAsPlaylists) {
            const rel = relative(root, dirname(file))
            const playlistName = rel && rel !== '.' ? rel.split(sep)[0] || basename(root) : basename(root)
            const list = importedByPlaylist.get(playlistName) ?? []
            list.push(result.trackId)
            importedByPlaylist.set(playlistName, list)
          }
        }
      } catch (error) {
        summary.failed += 1
        if (summary.errors.length < 20) {
          const message = error instanceof Error ? error.message : 'error desconocido'
          summary.errors.push(`${basename(file)}: ${message}`)
        }
      } finally {
        processed += 1
        onProgress({
          phase: 'importing',
          processed,
          total: files.length,
          currentFile: basename(file)
        })
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(IMPORT_CONCURRENCY, files.length) },
    () => worker()
  )

  await Promise.all(workers)

  if (options?.importFoldersAsPlaylists && importedByPlaylist.size > 0) {
    const { createPlaylist, addTrackToPlaylist, getPlaylists } = await import('./db')
    const existing = new Map(getPlaylists().map((p) => [p.name.toLowerCase(), p.id]))
    for (const [name, trackIds] of importedByPlaylist) {
      let playlistId = existing.get(name.toLowerCase())
      if (!playlistId) {
        const createdId = randomUUID()
        createPlaylist(createdId, name)
        existing.set(name.toLowerCase(), createdId)
        playlistId = createdId
      }
      const finalPlaylistId = playlistId
      for (const trackId of trackIds) {
        try { addTrackToPlaylist(finalPlaylistId, trackId) } catch { /* ignore */ }
      }
    }
  }

  onProgress({ phase: 'done', processed, total: files.length })

  return summary
}
