import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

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
 * Resolve the FFmpeg binary.
 *
 * Packaged builds ship the correct per-platform binary as an extra resource
 * (`resources/ffmpeg/ffmpeg[.exe]`). `ffmpeg-static` is only a development
 * fallback: its install script downloads the binary for the host platform, so
 * cross-built Windows installers used to end up with a Linux ELF binary.
 */
export function resolveFfmpegPath(): string {
  const bundledName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  const bundled = join(process.resourcesPath, 'ffmpeg', bundledName)
  if (existsSync(bundled)) return bundled

  if (!app.isPackaged) {
    try {
      // Loaded lazily so `ffmpeg-static` can stay a devDependency and is not
      // packed into release installers (it is ~80 MB per platform).
      const ffmpegStatic = require('ffmpeg-static') as string | null
      if (ffmpegStatic) {
        const unpacked = unpackedPath(ffmpegStatic)
        if (existsSync(unpacked)) return unpacked
      }
    } catch {
      // Fall through to the system FFmpeg.
    }
  }

  return 'ffmpeg'
}
