import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import { readdir, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import { app } from 'electron'
import { parseFile } from 'music-metadata'
import { camelotForKey } from '@setforge/core'
import type { Track } from '@setforge/core'
import type { ImportProgress, ImportSummary } from '../shared/ipc'
import { hasTrack, upsertTrack } from './db'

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
    artworkDirectory = join(app.getPath('userData'), 'artwork')
    mkdirSync(artworkDirectory, { recursive: true })
  }
  return artworkDirectory
}

function trackIdForPath(filePath: string): string {
  return createHash('sha1').update(resolve(filePath)).digest('hex').slice(0, 20)
}

function cleanText(value?: string | null): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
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

async function importFile(filePath: string): Promise<boolean> {
  const absolutePath = resolve(filePath)
  const fileInfo = await stat(absolutePath)
  const trackId = trackIdForPath(absolutePath)
  const existed = hasTrack(trackId)

  const metadata = await parseFile(absolutePath, { duration: true })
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
    artworkPath: artworkPath ?? undefined,
    addedAt: now,
    updatedAt: now
  }

  upsertTrack(track)
  return !existed
}

export async function importFolder(
  folderPath: string,
  onProgress: (progress: ImportProgress) => void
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

  onProgress({ phase: 'importing', processed: 0, total: files.length })

  const worker = async (): Promise<void> => {
    while (cursor < files.length) {
      const index = cursor
      cursor += 1

      const file = files[index]
      if (!file) return

      try {
        const created = await importFile(file)
        if (created) {
          summary.imported += 1
        } else {
          summary.updated += 1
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
  onProgress({ phase: 'done', processed, total: files.length })

  return summary
}
