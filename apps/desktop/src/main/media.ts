import { app, protocol } from 'electron'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { extname, isAbsolute, relative, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { getDb, getTrack, getTrackCloudRelativePath } from './db'
import { cloudSync } from './cloud'
import { downloadFromDrive, getCachedAudioPath, DriveAuthError } from './drive'
import { getArtworkDir } from './library'

const IMAGE_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp'
}

const AUDIO_MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wma': 'audio/x-ms-wma'
}

function mimeForExtension(extension: string): string {
  return IMAGE_MIME[extension.toLowerCase()] ?? 'application/octet-stream'
}

function audioMimeForExtension(extension: string): string {
  return AUDIO_MIME[extension.toLowerCase()] ?? 'audio/mpeg'
}

function streamResponse(
  filePath: string,
  options: { start?: number; end?: number; size: number; mime: string; partial: boolean }
): Response {
  const { start, end, size, mime, partial } = options
  const stream = start != null && end != null
    ? createReadStream(filePath, { start, end })
    : createReadStream(filePath)

  const headers: Record<string, string> = {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*'
  }

  if (partial && start != null && end != null) {
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`
    headers['Content-Length'] = String(end - start + 1)
  } else {
    headers['Content-Length'] = String(size)
  }

  return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
    status: partial ? 206 : 200,
    headers
  })
}

async function serveAudio(trackId: string, request: Request): Promise<Response> {
  const track = getTrack(trackId)
  if (!track) return new Response('Not found', { status: 404 })

  let filePath = track.filePath
  if ((!filePath || filePath === '') && track.driveFileId) {
    const token = cloudSync.getDriveAccessToken()
    if (!token) {
      return new Response('Google Drive no conectado', { status: 401 })
    }
    const ext = '.mp3'
    const rel = getTrackCloudRelativePath(track.id)
    const baseName = [track.artist, track.title].filter(Boolean).join(' - ') || track.id
    const cached = getCachedAudioPath(track.fileHash ?? track.id, ext, rel, baseName)
    try {
      await stat(cached)
      filePath = cached
    } catch {
      try {
        await downloadFromDrive(token, track.driveFileId, cached)
        filePath = cached
        getDb()
          .prepare("UPDATE tracks SET file_path = ?, updated_at = ? WHERE id = ? AND (file_path IS NULL OR file_path = '')")
          .run(cached, new Date().toISOString(), track.id)
      } catch (error) {
        if (error instanceof DriveAuthError) {
          const recovered = await cloudSync.recoverDriveAuth()
          if (recovered) {
            const fresh = cloudSync.getDriveAccessToken()
            if (fresh) {
              try {
                await downloadFromDrive(fresh, track.driveFileId, cached)
                filePath = cached
                getDb()
                  .prepare("UPDATE tracks SET file_path = ?, updated_at = ? WHERE id = ? AND (file_path IS NULL OR file_path = '')")
                  .run(cached, new Date().toISOString(), track.id)
              } catch (retryError) {
                if (retryError instanceof DriveAuthError) {
                  cloudSync.clearDriveAccessToken(`Google Drive: ${retryError.message}. Vuelve a iniciar sesión con Google.`)
                }
                return new Response('Google Drive no conectado', { status: 401 })
              }
            } else {
              return new Response('Google Drive no conectado', { status: 401 })
            }
          } else {
            return new Response('Google Drive no conectado', { status: 401 })
          }
        }
        console.error('[media] No se pudo descargar audio de Drive:', error)
        return new Response('Download failed', { status: 502 })
      }
    }
  }

  if (!filePath) return new Response('Not found', { status: 404 })

  let size: number
  try {
    const info = await stat(filePath)
    if (!info.isFile()) return new Response('Not found', { status: 404 })
    size = info.size
  } catch {
    return new Response('Not found', { status: 404 })
  }

  if (size === 0) return new Response('Empty file', { status: 416 })

  const mime = audioMimeForExtension(extname(filePath))
  const rangeHeader = request.headers.get('range')

  if (!rangeHeader) {
    return streamResponse(filePath, { size, mime, partial: false })
  }

  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
  if (!match) return new Response('Invalid range', { status: 416 })

  const rawStart = match[1] ?? ''
  const rawEnd = match[2] ?? ''
  let start: number
  let end: number

  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) {
      return new Response('Invalid range', { status: 416 })
    }
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(rawStart)
    end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1)
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      start >= size ||
      end < start
    ) {
      return new Response('Range not satisfiable', {
        status: 416,
        headers: { 'Content-Range': `bytes */${size}` }
      })
    }
  }

  return streamResponse(filePath, { start, end, size, mime, partial: true })
}

async function serveArtwork(filename: string): Promise<Response> {
  const tryRead = async (fullPath: string): Promise<Response | null> => {
    try {
      const data = await readFile(fullPath)
      return new Response(data, {
        headers: {
          'Content-Type': mimeForExtension(extname(fullPath)),
          'Cache-Control': 'public, max-age=86400'
        }
      })
    } catch {
      return null
    }
  }

  // Absolute path (legacy or cloud-downloaded full path)
  if (isAbsolute(filename)) {
    return (await tryRead(filename)) ?? new Response('Not found', { status: 404 })
  }

  const directory = getArtworkDir()
  const fullPath = resolve(directory, filename)
  const relativePath = relative(directory, fullPath)
  if (relativePath.startsWith('..') || isAbsolute(relativePath)) {
    return new Response('Forbidden', { status: 403 })
  }

  const res = await tryRead(fullPath)
  if (res) return res

  // Fallback: old userData/artwork location
  const oldDir = resolve(app.getPath('userData'), 'artwork')
  const oldPath = resolve(oldDir, filename)
  const oldRel = relative(oldDir, oldPath)
  if (!oldRel.startsWith('..') && !isAbsolute(oldRel)) {
    const oldRes = await tryRead(oldPath)
    if (oldRes) return oldRes
  }

  return new Response('Not found', { status: 404 })
}

export function registerMediaProtocol(): void {
  protocol.handle('setforge-media', async (request) => {
    const url = new URL(request.url)
    const target = decodeURIComponent(url.pathname.replace(/^\/+/, ''))

    if (url.hostname === 'artwork') return serveArtwork(target)
    if (url.hostname === 'audio') return serveAudio(target, request)

    return new Response('Not found', { status: 404 })
  })
}
