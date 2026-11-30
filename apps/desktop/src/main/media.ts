import { protocol } from 'electron'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { extname, isAbsolute, relative, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { getTrack } from './db'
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
    'Cache-Control': 'no-store'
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

  let size: number
  try {
    const info = await stat(track.filePath)
    if (!info.isFile()) return new Response('Not found', { status: 404 })
    size = info.size
  } catch {
    return new Response('Not found', { status: 404 })
  }

  if (size === 0) return new Response('Empty file', { status: 416 })

  const mime = audioMimeForExtension(extname(track.filePath))
  const rangeHeader = request.headers.get('range')

  if (!rangeHeader) {
    return streamResponse(track.filePath, { size, mime, partial: false })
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

  return streamResponse(track.filePath, { start, end, size, mime, partial: true })
}

async function serveArtwork(filename: string): Promise<Response> {
  const directory = getArtworkDir()
  const fullPath = resolve(directory, filename)
  const relativePath = relative(directory, fullPath)

  if (relativePath.startsWith('..') || isAbsolute(relativePath)) {
    return new Response('Forbidden', { status: 403 })
  }

  try {
    const data = await readFile(fullPath)
    return new Response(data, {
      headers: {
        'Content-Type': mimeForExtension(extname(fullPath)),
        'Cache-Control': 'public, max-age=86400'
      }
    })
  } catch {
    return new Response('Not found', { status: 404 })
  }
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
