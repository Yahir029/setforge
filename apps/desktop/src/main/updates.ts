import { app, BrowserWindow, shell } from 'electron'
import { is } from '@electron-toolkit/utils'
import { autoUpdater } from 'electron-updater'
import type { UpdateStatus } from '../shared/ipc'

const RELEASES_URL = 'https://github.com/Yahir029/setforge/releases/latest'

let status: UpdateStatus = {
  state: 'idle',
  currentVersion: app.getVersion(),
  availableVersion: null,
  downloadedVersion: null,
  releaseDate: null,
  releaseNotes: null,
  downloadPercent: null,
  bytesPerSecond: null,
  transferred: null,
  total: null,
  message: null,
  checkedAt: null
}

let initialized = false
let checking: Promise<UpdateStatus> | null = null
let downloading: Promise<void> | null = null

function emit(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send('updates:status', status)
    }
  }
}

function setStatus(patch: Partial<UpdateStatus>): UpdateStatus {
  status = { ...status, ...patch, currentVersion: app.getVersion() }
  emit()
  return status
}

function normalizeNotes(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null
  if (Array.isArray(value)) {
    const text = value
      .map((entry) => {
        if (typeof entry === 'string') return entry
        if (entry && typeof entry === 'object' && 'note' in entry) {
          const note = (entry as { note?: unknown }).note
          return typeof note === 'string' ? note : ''
        }
        return ''
      })
      .filter(Boolean)
      .join('\n\n')
      .trim()
    return text || null
  }
  if (value && typeof value === 'object' && 'note' in value) {
    const note = (value as { note?: unknown }).note
    return typeof note === 'string' && note.trim() ? note.trim() : null
  }
  return null
}

function canUseUpdater(): boolean {
  return !is.dev
}

function ensureInitialized(): void {
  if (initialized) return
  initialized = true

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false

  autoUpdater.on('checking-for-update', () => {
    setStatus({ state: 'checking', message: null })
  })

  autoUpdater.on('update-available', (info) => {
    setStatus({
      state: 'available',
      availableVersion: info.version ?? null,
      downloadedVersion: null,
      releaseDate: info.releaseDate ?? null,
      releaseNotes: normalizeNotes((info as { releaseNotes?: unknown }).releaseNotes),
      downloadPercent: null,
      bytesPerSecond: null,
      transferred: null,
      total: null,
      message: null,
      checkedAt: new Date().toISOString()
    })
  })

  autoUpdater.on('update-not-available', (info) => {
    setStatus({
      state: 'not-available',
      availableVersion: info.version ?? app.getVersion(),
      downloadedVersion: null,
      releaseDate: info.releaseDate ?? null,
      releaseNotes: normalizeNotes((info as { releaseNotes?: unknown }).releaseNotes),
      downloadPercent: null,
      bytesPerSecond: null,
      transferred: null,
      total: null,
      message: null,
      checkedAt: new Date().toISOString()
    })
  })

  autoUpdater.on('download-progress', (progress) => {
    setStatus({
      state: 'downloading',
      downloadPercent: typeof progress.percent === 'number' ? progress.percent : null,
      bytesPerSecond: typeof progress.bytesPerSecond === 'number' ? progress.bytesPerSecond : null,
      transferred: typeof progress.transferred === 'number' ? progress.transferred : null,
      total: typeof progress.total === 'number' ? progress.total : null,
      message: null
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    setStatus({
      state: 'downloaded',
      availableVersion: info.version ?? status.availableVersion,
      downloadedVersion: info.version ?? null,
      releaseDate: info.releaseDate ?? status.releaseDate,
      releaseNotes: normalizeNotes((info as { releaseNotes?: unknown }).releaseNotes) ?? status.releaseNotes,
      downloadPercent: 100,
      message: null,
      checkedAt: new Date().toISOString()
    })
  })

  autoUpdater.on('error', (error) => {
    const raw = error instanceof Error ? error.message : String(error)
    const message = /404|releases\.atom|authentication token/i.test(raw)
      ? 'No se pudo comprobar actualizaciones (el repositorio de releases no es público o no tiene metadata accesible).'
      : raw
    setStatus({
      state: 'error',
      message,
      checkedAt: new Date().toISOString()
    })
  })
}

export function getUpdateStatus(): UpdateStatus {
  return status
}

export async function checkForUpdates(): Promise<UpdateStatus> {
  if (!canUseUpdater()) {
    return setStatus({
      state: 'not-available',
      message: 'Las actualizaciones automáticas solo están disponibles en la app instalada.',
      checkedAt: new Date().toISOString()
    })
  }

  ensureInitialized()
  if (checking) return checking

  checking = (async () => {
    try {
      await autoUpdater.checkForUpdates()
      return status
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return setStatus({ state: 'error', message, checkedAt: new Date().toISOString() })
    } finally {
      checking = null
    }
  })()

  return checking
}

export async function downloadUpdate(): Promise<void> {
  if (!canUseUpdater()) {
    throw new Error('Las actualizaciones automáticas solo están disponibles en la app instalada.')
  }
  ensureInitialized()
  if (status.state === 'downloaded') return
  if (downloading) return downloading

  downloading = (async () => {
    try {
      await autoUpdater.downloadUpdate()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setStatus({ state: 'error', message, checkedAt: new Date().toISOString() })
      throw error
    } finally {
      downloading = null
    }
  })()

  return downloading
}

export function installUpdate(): void {
  if (!canUseUpdater()) {
    throw new Error('Las actualizaciones automáticas solo están disponibles en la app instalada.')
  }
  ensureInitialized()
  // quitAndInstall closes windows and runs the installer / swaps the AppImage.
  setImmediate(() => {
    autoUpdater.quitAndInstall(false, true)
  })
}

export async function openReleasePage(): Promise<void> {
  await shell.openExternal(RELEASES_URL)
}

export function initUpdates(): void {
  if (!canUseUpdater()) return
  ensureInitialized()
  // Non-blocking startup check.
  void checkForUpdates()
}
