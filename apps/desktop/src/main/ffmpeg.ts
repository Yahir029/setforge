import { existsSync } from 'node:fs'
import ffmpegStatic from 'ffmpeg-static'

/**
 * Rewrite an `app.asar` path to its unpacked twin when the file lives outside
 * the archive. Worker threads and FFmpeg cannot read from inside asar.
 */
export function unpackedPath(candidate: string): string {
  const unpacked = candidate.replace('app.asar', 'app.asar.unpacked')
  if (unpacked !== candidate && existsSync(unpacked)) return unpacked
  return candidate
}

/**
 * Resolve the bundled FFmpeg binary. In packaged builds the binary lives
 * outside the asar archive, so rewrite the path when needed.
 */
export function resolveFfmpegPath(): string {
  const candidate = ffmpegStatic

  if (candidate) {
    const unpacked = unpackedPath(candidate)
    if (existsSync(unpacked)) return unpacked
  }

  return 'ffmpeg'
}
