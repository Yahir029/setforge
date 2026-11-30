import { protocol } from 'electron'
import { readFile } from 'node:fs/promises'
import { extname, isAbsolute, relative, resolve } from 'node:path'
import { getArtworkDir } from './library'

const MIME_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp'
}

function mimeForExtension(extension: string): string {
  return MIME_BY_EXTENSION[extension.toLowerCase()] ?? 'application/octet-stream'
}

export function registerMediaProtocol(): void {
  protocol.handle('setforge-media', async (request) => {
    const url = new URL(request.url)
    if (url.hostname !== 'artwork') {
      return new Response('Not found', { status: 404 })
    }

    const filename = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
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
  })
}

export function artworkUrl(filename: string): string {
  return `setforge-media://artwork/${encodeURIComponent(filename)}`
}
