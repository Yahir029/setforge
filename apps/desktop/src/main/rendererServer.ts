import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep } from 'node:path'

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
}

let server: Server | null = null
let rendererUrl: string | null = null

/**
 * Serves the packaged renderer over `http://localhost` instead of `file://`.
 *
 * Firebase Authentication rejects `file://` origins (`auth/unauthorized-domain`)
 * and Google's OAuth popup needs a real http origin. `localhost` is authorized
 * by default in every Firebase project, so the app keeps working offline while
 * the popup can talk back to the renderer.
 */
export async function startRendererServer(root: string): Promise<string> {
  if (rendererUrl) return rendererUrl

  const rootDir = resolve(root)
  const httpServer = createServer(async (request, response) => {
    try {
      const rawPath = decodeURIComponent((request.url ?? '/').split('?')[0] ?? '/')
      const relative = normalize(rawPath).replace(/^[/\\]+/, '')
      let filePath = resolve(rootDir, relative === '' ? 'index.html' : relative)

      if (filePath !== rootDir && !filePath.startsWith(rootDir + sep)) {
        response.writeHead(403)
        response.end('Forbidden')
        return
      }

      let data: Buffer
      try {
        data = await readFile(filePath)
      } catch {
        // Single-page app: unknown paths render the shell.
        filePath = join(rootDir, 'index.html')
        data = await readFile(filePath)
      }

      response.writeHead(200, {
        'Content-Type': MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
      })
      response.end(data)
    } catch {
      response.writeHead(500)
      response.end('Internal error')
    }
  })

  await new Promise<void>((resolveListen, rejectListen) => {
    httpServer.once('error', rejectListen)
    httpServer.listen(0, '127.0.0.1', () => {
      httpServer.off('error', rejectListen)
      resolveListen()
    })
  })

  const address = httpServer.address()
  const port = typeof address === 'object' && address ? address.port : 0

  server = httpServer
  rendererUrl = `http://localhost:${port}/`
  return rendererUrl
}

export function stopRendererServer(): void {
  server?.close()
  server = null
  rendererUrl = null
}
