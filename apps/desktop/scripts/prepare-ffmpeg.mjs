import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

/**
 * Prepares per-platform FFmpeg binaries for electron-builder.
 *
 * ffmpeg-static only downloads the binary for the host platform, so packaging
 * a Windows installer from Linux produced an unusable Linux ELF binary inside
 * the Windows build. We copy the host binary and fetch the Windows build
 * explicitly; electron-builder then ships only the matching file.
 */

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = join(here, '..')
const buildDir = join(desktopRoot, 'build', 'ffmpeg')

const require = createRequire(import.meta.url)
const ffmpegStaticPath = require('ffmpeg-static')
const ffmpegPkg = JSON.parse(readFileSync(join(dirname(ffmpegStaticPath), 'package.json'), 'utf8'))
const releaseTag = ffmpegPkg['ffmpeg-static']?.['binary-release-tag'] ?? 'b6.1.1'

function ensureDir(filePath) {
  mkdirSync(dirname(filePath), { recursive: true })
}

function isUsable(filePath, minBytes = 5 * 1024 * 1024) {
  try {
    return existsSync(filePath) && statSync(filePath).size >= minBytes
  } catch {
    return false
  }
}

// Host binary (Linux/macOS) used when building for that platform.
if (process.platform !== 'win32' && isUsable(ffmpegStaticPath, 1)) {
  const platformDir = process.platform === 'darwin' ? 'mac' : 'linux'
  const destination = join(buildDir, platformDir, 'ffmpeg')
  if (!isUsable(destination, 1)) {
    ensureDir(destination)
    copyFileSync(ffmpegStaticPath, destination)
    chmodSync(destination, 0o755)
    console.log(`[prepare-ffmpeg] Copiado ${process.platform}: ${destination}`)
  }
}

// Windows binary, always fetched so Linux/macOS hosts can cross-package.
const winDestination = join(buildDir, 'win', 'ffmpeg.exe')
if (!isUsable(winDestination)) {
  const url = `https://github.com/eugeneware/ffmpeg-static/releases/download/${releaseTag}/ffmpeg-win32-x64.gz`
  console.log(`[prepare-ffmpeg] Descargando ${url}`)
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) {
    throw new Error(`No se pudo descargar FFmpeg para Windows (${response.status}).`)
  }
  const compressed = Buffer.from(await response.arrayBuffer())
  const binary = gunzipSync(compressed)
  ensureDir(winDestination)
  writeFileSync(winDestination, binary)
  console.log(`[prepare-ffmpeg] Guardado ${winDestination} (${binary.length} bytes)`)
}
