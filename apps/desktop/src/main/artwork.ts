import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import { setTrackArtworkPath } from './db'
import { logWarn } from './logger'

const ARTWORK_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp'
}

const MAX_ARTWORK_BYTES = 25 * 1024 * 1024
const ARTWORK_TIMEOUT_MS = 12_000

let artworkDirectory: string | null = null

export function getArtworkDir(): string {
  if (!artworkDirectory) {
    artworkDirectory = join(app.getPath('music'), 'SETFORGE', 'Artwork')
    mkdirSync(artworkDirectory, { recursive: true })
  }
  return artworkDirectory
}

export function artworkExtension(formatOrMime: string): string {
  const normalized = (formatOrMime || '').split(';')[0].trim().toLowerCase()
  return ARTWORK_EXTENSIONS[normalized] ?? 'jpg'
}

/** Persists raw image bytes for a track and returns the stored filename. */
export async function saveArtworkData(
  trackId: string,
  data: Uint8Array | Buffer,
  formatOrMime: string
): Promise<string | null> {
  if (!data || data.length === 0 || data.length > MAX_ARTWORK_BYTES) return null
  const filename = `${trackId}.${artworkExtension(formatOrMime)}`
  await writeFile(join(getArtworkDir(), filename), data)
  return filename
}

/**
 * Downloads a cover image, stores it in the SETFORGE Artwork folder and links
 * it to the track. Returns the filename when the image was saved.
 */
export async function downloadArtwork(trackId: string, url: string): Promise<string | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ARTWORK_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'SetForge/0.1 (artwork)' }
    })
    if (!response.ok) return null

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
    if (!contentType.startsWith('image/')) return null

    const declaredSize = Number(response.headers.get('content-length') ?? 0)
    if (declaredSize > MAX_ARTWORK_BYTES) return null

    const buffer = Buffer.from(await response.arrayBuffer())
    const filename = await saveArtworkData(trackId, buffer, contentType)
    if (!filename) return null

    setTrackArtworkPath(trackId, filename)
    return filename
  } catch (error) {
    logWarn('[artwork] No se pudo descargar la carátula', { trackId, url, error })
    return null
  } finally {
    clearTimeout(timer)
  }
}
