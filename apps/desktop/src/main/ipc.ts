import { randomUUID } from 'node:crypto'
import {
  accessSync,
  constants as fsConstants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmdirSync,
  statSync,
  statfsSync,
  writeFileSync
} from 'node:fs'
import { rename, rm, unlink, readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { APP_VERSION, type CueKind, type CuePoint, type Track } from '@setforge/core'
import type {
  CloudStatus,
  CuePatch,
  DriveInfo,
  ExportNowRequest,
  ExportNowResult,
  LibraryPage,
  TrackDetail,
  TrackMetaPatch,
  CloudSyncResult
} from '../shared/ipc'
import type { SyncChange } from '@setforge/sync'
import { accessAccounts } from './access'
import { analyzeTracks } from './analysis'
import { cloudSync, uploadAudioToDrive } from './cloud'
import { hasFirebaseCredentials, hasGoogleOAuthConfig, loadFirebaseConfig, loadGoogleOAuthConfig } from './cloudConfig'
import { runtimeSettings } from './runtime'
import { getLogsDir, logInfo, persistRuntimeSettings } from './logger'
import { checkForUpdates, downloadUpdate, getUpdateStatus, installUpdate, openReleasePage } from './updates'
import { backfillMissingArtwork } from './metadata'
import {
  addCuePoint,
  addExcludedLibraryPath,
  clearLibraryExclusionsForPath,
  addSyncOutbox,
  addTrackToPlaylist,
  clearSyncOutboxForEntity,
  countTracks,
  countFavouriteTracks,
  getFavouriteTracks,
  createPlaylist,
  createSmartPlaylist,
  updateSmartPlaylist,
  duplicatePlaylist,
  getSmartRules,
  createPlaylistFolder,
  deleteCuePoint,
  deletePlaylistFolder,
  deletePlaylist,
  deleteTrack,
  exportM3U8,
  exportRekordboxXML,
  exportToUSB,
  exportTraktorNML,
  getCuePoints,
  getFolderTree,
  getPlaylistFolders,
  getPlaylistFolderSyncSnapshot,
  getPlaylistSnapshot,
  getPlaylistTracks,
  getPlaylists,
  getPendingPlaylistIds,
  getStats,
  getLibraryInsights,
  getLibraryDistributions,
  getTrack,
  getTrackDetail,
  incrementTrackPlayCount,
  updateTrackMeta,
  updateTrackBeatgrid,
  getTrackCloudRelativePath,
  setTrackLocalPath,
  clearTrackLocalPath,
  clearCloudDownloadCachePaths,
  getCloudDownloadCounts,
  getDownloadedCloudAudioPaths,
  getDb,
  closeDb,
  setTrackArtworkPath,
  setTrackWaveform,
  getTracks,
  removeTrackFromPlaylist,
  setPlaylistFolder,
  updateCuePoint,
  updatePlaylist
} from './db'
import { downloadFromDrive, getCachedAudioPath, getCloudCacheDir, getDriveStorageQuota, getSetforgeBaseDir } from './drive'
import { importFolder, importM3U } from './library'

function parseTrackIds(value: unknown): string[] | null {
  if (value == null) return null
  if (!Array.isArray(value)) throw new Error('Lista de tracks inválida.')
  return value.filter((id): id is string => typeof id === 'string')
}

function parsePosition(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error('Posición inválida.')
  }
  return value
}

/**
 * Mirror local mutations into the sync outbox. Remote changes are applied
 * directly through the db helpers, so they never loop back into the outbox.
 */
function queuePlaylistSync(id: string): void {
  const snapshot = getPlaylistSnapshot(id)
  if (!snapshot) return
  addSyncOutbox('playlist', 'upsert', id, snapshot, Date.now())
}

function queueCueSync(operation: 'upsert' | 'delete', id: string, cue?: CuePoint): void {
  addSyncOutbox('cuePoint', operation, id, cue ?? null, Date.now())
}

function queueFolderSync(id: string): void {
  const snapshot = getPlaylistFolderSyncSnapshot(id)
  if (!snapshot) return
  addSyncOutbox('playlistFolder', 'upsert', id, snapshot, Date.now())
}

function getPlaylistsWithSync() {
  const playlists = getPlaylists()
  return playlists.map((p) => ({
    ...p,
    syncStatus: p.cloudSyncedAt ? ('synced' as const) : ('pending' as const)
  }))
}

function getPlaylistFoldersWithSync() {
  return getPlaylistFolders().map((f) => ({
    ...f,
    syncStatus: f.cloudSyncedAt ? ('synced' as const) : ('pending' as const)
  }))
}

type ExportEngine = 'm3u' | 'rekordbox-xml' | 'traktor-nml' | 'unsupported'

const EXPORT_ENGINES: Record<string, ExportEngine> = {
  'm3u-playlists': 'm3u',
  ultramixer: 'm3u',
  mixxx: 'm3u',
  djuced: 'm3u',
  dex: 'm3u',
  'cross-dj': 'm3u',
  'rekordbox-xml': 'rekordbox-xml',
  traktor: 'traktor-nml'
}

const EXPORT_TARGET_LABELS: Record<string, string> = {
  'rekordbox-usb': 'Rekordbox USB',
  'engine-dj-usb': 'Engine DJ USB',
  'virtualdj-usb': 'VirtualDJ USB',
  'rekordbox-xml': 'Rekordbox XML',
  rekordbox: 'Rekordbox DB',
  traktor: 'Traktor NML',
  serato: 'Serato',
  virtualdj: 'VirtualDJ',
  'engine-dj': 'Engine DJ',
  'djay-pro': 'djay Pro',
  itunes: 'iTunes / Music',
  djxml: 'DJXML',
  'track-tags': 'Track Tags',
  'm3u-playlists': 'M3U Playlists',
  ultramixer: 'Ultramixer',
  mixxx: 'Mixxx',
  djuced: 'DJUCED',
  dex: 'DEX',
  'cross-dj': 'Cross DJ'
}

function listExternalDrives(): DriveInfo[] {
  const candidates = new Set<string>()

  const scan = (root: string): void => {
    try {
      for (const name of readdirSync(root)) {
        if (name.startsWith('.')) continue
        const full = join(root, name)
        try {
          if (!statSync(full).isDirectory()) continue
          accessSync(full, fsConstants.W_OK)
          candidates.add(full)
        } catch {
          // Not writable or vanished; ignore it.
        }
      }
    } catch {
      // Root does not exist on this platform.
    }
  }

  if (process.platform === 'win32') {
    for (const letter of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
      const root = `${letter}:\\`
      try {
        if (statSync(root).isDirectory()) candidates.add(root)
      } catch {
        // Drive letter not mounted.
      }
    }
  } else if (process.platform === 'darwin') {
    scan('/Volumes')
  } else {
    const user = process.env.USER ?? ''
    if (user) {
      scan(`/media/${user}`)
      scan(`/run/media/${user}`)
    }
    scan('/mnt')
    if (candidates.size === 0) {
      try {
        for (const userDir of readdirSync('/media')) scan(join('/media', userDir))
      } catch {
        // /media not present.
      }
    }
  }

  const sorted = [...candidates].sort((a, b) => a.length - b.length)
  const filtered = sorted.filter(
    (path) => !sorted.some((other) => other !== path && path.startsWith(`${other}/`))
  )

  return filtered.map((path) => {
    let totalBytes: number | undefined
    let freeBytes: number | undefined
    try {
      const stats = statfsSync(path)
      totalBytes = Number(stats.blocks) * Number(stats.bsize)
      freeBytes = Number(stats.bavail) * Number(stats.bsize)
    } catch {
      // Some virtual drives do not report filesystem stats.
    }
    return { name: basename(path) || path, path, totalBytes, freeBytes }
  })
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function exportFileName(name: string, fallback = 'playlist'): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned || fallback
}

function getAllLibraryTracks(): Track[] {
  const all: Track[] = []
  let offset = 0
  for (;;) {
    const page = getTracks('', 1000, offset)
    all.push(...page)
    offset += page.length
    if (page.length < 1000) break
  }
  return all
}

function buildRekordboxXML(groups: Array<{ name: string; tracks: Track[] }>): {
  content: string
  exported: number
  skipped: number
} {
  const collection: Track[] = []
  const seen = new Set<string>()
  for (const group of groups) {
    for (const track of group.tracks) {
      if (!track.filePath || seen.has(track.id)) continue
      seen.add(track.id)
      collection.push(track)
    }
  }
  const trackKeys = new Map(collection.map((track, index) => [track.id, String(index + 1)]))
  const lines: string[] = []
  lines.push('<?xml version="1.0" encoding="UTF-8"?>')
  lines.push('<DJ_PLAYLISTS Version="1.0.0">')
  lines.push(`  <PRODUCT Name="SetForge" Version="${APP_VERSION}" Company="SetForge"/>`)
  lines.push(`  <COLLECTION Entries="${collection.length}">`)
  for (const track of collection) {
    const extension = (track.filePath ?? '').split('.').pop()?.toUpperCase() || 'Audio'
    const location = pathToFileURL(track.filePath as string).href
    const attributes: Array<[string, string | number]> = [
      ['TrackID', trackKeys.get(track.id) ?? '0'],
      ['Name', track.title],
      ['Artist', track.artist],
      ['Composer', track.composer ?? ''],
      ['Album', track.album ?? ''],
      ['Grouping', track.grouping ?? ''],
      ['Genre', track.genre ?? ''],
      ['Kind', `${extension} File`],
      ['Size', track.fileSize ?? 0],
      ['TotalTime', Math.max(0, Math.round(track.duration ?? 0))],
      ['DiscNumber', 0],
      ['TrackNumber', track.trackNumber ?? 0],
      ['Year', track.year ?? 0],
      ['AverageBpm', Number(track.bpm ?? 0).toFixed(2)],
      ['DateAdded', track.addedAt.slice(0, 10)],
      ['BitRate', track.bitrate ?? 0],
      ['SampleRate', track.sampleRate ?? 0],
      ['Comments', track.comment ?? ''],
      ['PlayCount', track.playCount ?? 0],
      ['Rating', 0],
      ['Location', location],
      ['Remixer', track.remixer ?? ''],
      ['Tonality', track.camelotKey ?? track.musicalKey ?? ''],
      ['Label', track.label ?? ''],
      ['Mix', track.mix ?? '']
    ]
    const serialized = attributes
      .map(([key, value]) => ` ${key}="${xmlEscape(String(value))}"`)
      .join('')
    lines.push(`    <TRACK${serialized}/>`)
  }
  lines.push('  </COLLECTION>')
  lines.push('  <PLAYLISTS>')
  lines.push(`    <NODE Type="0" Name="$ROOT" Count="${groups.length}">`)
  for (const group of groups) {
    const keys = group.tracks
      .map((track) => trackKeys.get(track.id))
      .filter((key): key is string => Boolean(key))
    lines.push(
      `      <NODE Name="${xmlEscape(group.name)}" Type="1" KeyType="0" Entries="${keys.length}">`
    )
    for (const key of keys) lines.push(`        <TRACK Key="${key}"/>`)
    lines.push('      </NODE>')
  }
  lines.push('    </NODE>')
  lines.push('  </PLAYLISTS>')
  lines.push('</DJ_PLAYLISTS>')
  return {
    content: `${lines.join('\n')}\n`,
    exported: collection.length,
    skipped: groups.reduce(
      (total, group) => total + group.tracks.filter((track) => !track.filePath).length,
      0
    )
  }
}

function buildTraktorNML(groups: Array<{ name: string; tracks: Track[] }>): {
  content: string
  exported: number
  skipped: number
} {
  const collection: Track[] = []
  const seen = new Set<string>()
  for (const group of groups) {
    for (const track of group.tracks) {
      if (!track.filePath || seen.has(track.id)) continue
      seen.add(track.id)
      collection.push(track)
    }
  }
  const lines: string[] = []
  lines.push('<?xml version="1.0" encoding="UTF-8" standalone="no"?>')
  lines.push('<NML VERSION="19">')
  lines.push('  <HEAD COMPANY="SetForge" PROGRAM="SetForge"/>')
  lines.push('  <MUSICFOLDERS/>')
  lines.push(`  <COLLECTION ENTRIES="${collection.length}">`)
  for (const track of collection) {
    const location = pathToFileURL(track.filePath as string).href
    lines.push(
      `    <ENTRY TITLE="${xmlEscape(track.title)}" ARTIST="${xmlEscape(track.artist)}" ALBUM="${xmlEscape(track.album ?? '')}" GENRE="${xmlEscape(track.genre ?? '')}" COMMENT="${xmlEscape(track.comment ?? '')}" KEY="${xmlEscape(track.musicalKey ?? '')}" BPM="${Number(track.bpm ?? 0).toFixed(6)}" LENGTH="${Math.max(0, track.duration ?? 0).toFixed(6)}" LOCATION="${xmlEscape(location)}"/>`
    )
  }
  lines.push('  </COLLECTION>')
  lines.push('  <PLAYLISTS>')
  lines.push('    <NODE TYPE="FOLDER" NAME="$ROOT">')
  lines.push(`      <SUBNODES COUNT="${groups.length}">`)
  for (const group of groups) {
    const tracks = group.tracks.filter((track) => Boolean(track.filePath))
    lines.push(`        <NODE TYPE="PLAYLIST" NAME="${xmlEscape(group.name)}">`)
    lines.push(`          <PLAYLIST ENTRIES="${tracks.length}" TYPE="LIST">`)
    for (const track of tracks) {
      const location = pathToFileURL(track.filePath as string).href
      lines.push(
        `            <ENTRY><PRIMARYKEY TYPE="TRACK" KEY="${xmlEscape(location)}"/></ENTRY>`
      )
    }
    lines.push('          </PLAYLIST>')
    lines.push('        </NODE>')
  }
  lines.push('      </SUBNODES>')
  lines.push('    </NODE>')
  lines.push('  </PLAYLISTS>')
  lines.push('</NML>')
  return {
    content: `${lines.join('\n')}\n`,
    exported: collection.length,
    skipped: groups.reduce(
      (total, group) => total + group.tracks.filter((track) => !track.filePath).length,
      0
    )
  }
}

let accessSessionHandler: ((signedIn: boolean) => void) | null = null

export function setAccessSessionHandler(handler: (signedIn: boolean) => void): void {
  accessSessionHandler = handler
}

function notifyAccessSession(signedIn: boolean): void {
  const handler = accessSessionHandler
  if (!handler) return
  // Let the IPC response reach the renderer before windows are swapped.
  setTimeout(() => handler(signedIn), 0)
}

export function registerIpcHandlers(): void {
  ipcMain.handle('access:status', async () => accessAccounts.status())

  ipcMain.handle('access:login', async (_event, email: unknown, password: unknown) => {
    if (typeof email !== 'string' || typeof password !== 'string') {
      throw new Error('Credenciales inválidas.')
    }
    const status = await accessAccounts.login(email, password)
    notifyAccessSession(status.signedIn)
    return status
  })

  ipcMain.handle('access:register', async (_event, input: unknown) => {
    if (typeof input !== 'object' || input === null) {
      throw new Error('Datos de registro inválidos.')
    }
    const data = input as { name?: unknown; email?: unknown; password?: unknown }
    if (typeof data.email !== 'string' || typeof data.password !== 'string') {
      throw new Error('Correo y contraseña son obligatorios.')
    }
    const status = await accessAccounts.register({
      name: typeof data.name === 'string' ? data.name : undefined,
      email: data.email,
      password: data.password
    })
    notifyAccessSession(status.signedIn)
    return status
  })

  ipcMain.handle('access:login-google', async (_event, input: unknown) => {
    if (typeof input !== 'object' || input === null) {
      throw new Error('Datos de Google inválidos.')
    }
    const data = input as { idToken?: unknown }
    if (typeof data.idToken !== 'string') {
      throw new Error('Google no devolvió un token de identidad.')
    }
    const status = await accessAccounts.loginWithGoogle({ idToken: data.idToken })
    notifyAccessSession(status.signedIn)
    return status
  })

  ipcMain.handle('access:reset-password', async (_event, email: unknown) => {
    if (typeof email !== 'string') {
      throw new Error('Escribe tu correo electrónico.')
    }
    return accessAccounts.resetPassword(email)
  })

  ipcMain.handle(
    'access:change-password',
    async (_event, currentPassword: unknown, newPassword: unknown) => {
      if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
        throw new Error('Datos inválidos.')
      }
      return accessAccounts.changePassword(currentPassword, newPassword)
    }
  )

  ipcMain.handle('access:sign-out', async () => {
    const status = await accessAccounts.signOut()
    await cloudSync.disconnect()
    notifyAccessSession(false)
    return status
  })

  ipcMain.handle('access:delete-account', async () => {
    const status = await accessAccounts.deleteAccount()
    await cloudSync.disconnect()
    notifyAccessSession(false)
    return status
  })

  ipcMain.handle('library:pick-folder', async (_event, titleValue: unknown) => {
    const title =
      typeof titleValue === 'string' && titleValue.trim()
        ? titleValue
        : 'Selecciona tu carpeta de música'
    const window = BrowserWindow.getFocusedWindow()
    const result = window
      ? await dialog.showOpenDialog(window, { title, properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ title, properties: ['openDirectory'] })

    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle(
    'library:pick-file',
    async (_event, title: unknown, extensions: unknown) => {
      const filters =
        Array.isArray(extensions) && extensions.length > 0
          ? [
              {
                name: 'Archivos compatibles',
                extensions: extensions.filter((value): value is string => typeof value === 'string')
              }
            ]
          : undefined
      const options = {
        title: typeof title === 'string' ? title : 'Selecciona un archivo',
        properties: ['openFile' as const],
        filters
      }
      const window = BrowserWindow.getFocusedWindow()
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options)

      return result.canceled ? null : (result.filePaths[0] ?? null)
    }
  )

  ipcMain.handle(
    'library:pick-save-file',
    async (_event, title: unknown, defaultPath: unknown, extensions: unknown) => {
      const filters =
        Array.isArray(extensions) && extensions.length > 0
          ? [
              {
                name: 'Archivos compatibles',
                extensions: extensions.filter((value): value is string => typeof value === 'string')
              }
            ]
          : undefined
      const options = {
        title: typeof title === 'string' ? title : 'Guardar exportación',
        defaultPath: typeof defaultPath === 'string' ? defaultPath : undefined,
        filters
      }
      const window = BrowserWindow.getFocusedWindow()
      const result = window
        ? await dialog.showSaveDialog(window, options)
        : await dialog.showSaveDialog(options)

      return result.canceled ? null : (result.filePath ?? null)
    }
  )

  ipcMain.handle('library:open-path', async (_event, target: unknown) => {
    if (typeof target !== 'string' || target.trim() === '') {
      throw new Error('Ruta inválida.')
    }
    await shell.openPath(target)
  })

  ipcMain.handle('library:reveal-path', async (_event, target: unknown) => {
    if (typeof target !== 'string' || target.trim() === '') {
      throw new Error('Ruta inválida.')
    }
    shell.showItemInFolder(target)
  })

  ipcMain.handle('app:open-logs', async () => {
    const logs = getLogsDir()
    await shell.openPath(logs)
  })

  ipcMain.handle('app:set-enable-logs', async (_event, enabled: unknown) => {
    runtimeSettings.enableLogs = enabled === true
    persistRuntimeSettings()
    if (runtimeSettings.enableLogs) {
      logInfo('[runtime] File logging enabled by user')
    }
    return { enableLogs: runtimeSettings.enableLogs }
  })

  const getBackupsRoot = (): string => {
    const dir = join(getSetforgeBaseDir(), 'Backups', 'SetForge Library Backup')
    mkdirSync(dir, { recursive: true })
    return dir
  }
  const dirSize = (dir: string): number => {
    if (!existsSync(dir)) return 0
    let total = 0
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) total += dirSize(full)
      else { try { total += statSync(full).size } catch {} }
    }
    return total
  }
  const statSyncSafe = (p: string) => { try { return statSync(p) } catch { return null } }
  const copyFileSyncSafe = (src: string, dst: string) => { try { copyFileSync(src, dst) } catch {} }
  const listBackups = () => {
    const root = getBackupsRoot()
    const entries = readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
    // also support legacy flat .db backups
    const legacy = readdirSync(join(getSetforgeBaseDir(), 'Backups')).filter((n) => n.endsWith('.db'))
    const items = entries.map((name) => {
      const full = join(root, name)
      const st = statSyncSafe(full)
      const dbFile = readdirSync(full).find((f) => f.endsWith('.db'))
      return { name, path: full, size: dirSize(full), createdAt: st?.mtimeMs ? new Date(st.mtimeMs).toISOString() : null, dbFile: dbFile ?? null, legacy: false }
    })
    for (const name of legacy) {
      const full = join(getSetforgeBaseDir(), 'Backups', name)
      const st = statSyncSafe(full)
      items.push({ name, path: full, size: st?.size ?? 0, createdAt: st?.mtimeMs ? new Date(st.mtimeMs).toISOString() : null, dbFile: name, legacy: true })
    }
    return items.sort((a, b) => (b.createdAt ?? b.name).localeCompare(a.createdAt ?? a.name))
  }

  ipcMain.handle('backups:list', async () => {
    const items = listBackups()
    const totalBytes = items.reduce((s, i) => s + i.size, 0)
    return { items, totalBytes, dir: getBackupsRoot() }
  })

  ipcMain.handle('backups:open-folder', async () => {
    const dir = getBackupsRoot()
    await shell.openPath(dir)
    return { ok: true, dir }
  })

  ipcMain.handle('backups:create', async (_event, options: unknown) => {
    const opts = (options ?? {}) as { maxBackups?: string | number }
    const root = getBackupsRoot()
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const stamp = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(now.getMinutes())}`
    const backupDir = join(root, stamp)
    mkdirSync(join(backupDir, 'Artwork'), { recursive: true })
    mkdirSync(join(backupDir, 'Waveforms'), { recursive: true })

    // DB backup
    const db = getDb()
    try { db.exec('PRAGMA wal_checkpoint(FULL)') } catch {}
    const dbDest = join(backupDir, `${stamp}-backup.db`)
    db.exec(`VACUUM INTO '${dbDest.replace(/'/g, "''")}'`)

    // Artwork + Waveforms (copy referenced files from SETFORGE dirs)
    const base = getSetforgeBaseDir()
    const srcArtwork = join(base, 'Artwork')
    const srcWaveforms = join(base, 'Waveforms')
    const copyDirFiles = (src: string, dst: string) => {
      if (!existsSync(src)) return
      for (const name of readdirSync(src)) {
        const s = join(src, name)
        try { if (statSync(s).isFile()) copyFileSyncSafe(s, join(dst, name)) } catch {}
      }
    }
    copyDirFiles(srcArtwork, join(backupDir, 'Artwork'))
    copyDirFiles(srcWaveforms, join(backupDir, 'Waveforms'))

    // Also export a small metadata JSON manifest
    try {
      const manifest = {
        app: 'SetForge',
        createdAt: now.toISOString(),
        stats: getStats(),
        tracks: getTracks('', 100000, 0).length
      }
      const { writeFileSync } = await import('node:fs')
      writeFileSync(join(backupDir, `${stamp}-backup.json`), JSON.stringify(manifest, null, 2), 'utf8')
    } catch {}

    // prune
    const maxRaw = opts.maxBackups ?? '10'
    const max = maxRaw === 'Unlimited' ? Infinity : Math.max(1, Number(maxRaw) || 10)
    const items = listBackups().filter((i) => !i.legacy)
    if (Number.isFinite(max) && items.length > max) {
      for (const item of items.slice(max)) {
        try { await rm(item.path, { recursive: true, force: true }) } catch {}
      }
    }
    return { ok: true, path: backupDir }
  })

  ipcMain.handle('backups:restore', async (_event, name: unknown) => {
    if (typeof name !== 'string' || !name.trim()) throw new Error('Backup inválido.')
    const root = getBackupsRoot()
    const full = join(root, basename(name))
    const legacyFull = join(getSetforgeBaseDir(), 'Backups', basename(name))
    const isLegacy = !existsSync(full) && existsSync(legacyFull)
    const sourceDir = isLegacy ? legacyFull : full
    if (!existsSync(sourceDir)) throw new Error('La copia no existe.')

    const dbFile = isLegacy
      ? basename(name)
      : (readdirSync(sourceDir).find((f) => f.endsWith('.db')) ?? null)
    if (!dbFile) throw new Error('La copia no contiene base de datos.')
    const sourceDb = isLegacy ? legacyFull : join(sourceDir, dbFile)

    const userDir = app.getPath('userData')
    const dbPath = join(userDir, 'setforge.db')
    // pre-restore safety backup
    const preDir = join(root, `pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`)
    mkdirSync(preDir, { recursive: true })
    try { getDb().exec(`VACUUM INTO '${join(preDir, 'pre-restore-backup.db').replace(/'/g, "''")}'`) } catch {}
    closeDb()
    for (const suffix of ['', '-wal', '-shm']) {
      try { if (existsSync(dbPath + suffix)) await unlink(dbPath + suffix) } catch {}
    }
    copyFileSyncSafe(sourceDb, dbPath)

    // Restore artwork/waveforms if present
    const base = getSetforgeBaseDir()
    const restoreDirFiles = (src: string, dst: string) => {
      if (!existsSync(src) || !statSyncSafe(src)?.isDirectory()) return
      mkdirSync(dst, { recursive: true })
      for (const n of readdirSync(src)) {
        const s = join(src, n)
        try { if (statSync(s).isFile()) copyFileSyncSafe(s, join(dst, n)) } catch {}
      }
    }
    if (!isLegacy) {
      restoreDirFiles(join(sourceDir, 'Artwork'), join(base, 'Artwork'))
      restoreDirFiles(join(sourceDir, 'Waveforms'), join(base, 'Waveforms'))
    }
    getDb()
    return { ok: true }
  })

  ipcMain.handle('backups:delete', async (_event, name: unknown) => {
    if (typeof name !== 'string' || !name.trim()) throw new Error('Backup inválido.')
    const root = getBackupsRoot()
    const full = join(root, basename(name))
    const legacyFull = join(getSetforgeBaseDir(), 'Backups', basename(name))
    const target = existsSync(full) ? full : legacyFull
    if (!existsSync(target)) throw new Error('La copia no existe.')
    const st = statSyncSafe(target)
    if (st?.isDirectory()) await rm(target, { recursive: true, force: true })
    else await unlink(target)
    return { ok: true }
  })

  ipcMain.handle('library:import-folder', async (event, folderPath: unknown, options: unknown) => {
    if (typeof folderPath !== 'string' || folderPath.trim() === '') {
      throw new Error('Ruta de carpeta inválida.')
    }

    const sender = event.sender
    const root = folderPath.trim()
    clearLibraryExclusionsForPath(root)
    const opts = (options ?? {}) as { excludeTracksUnder10s?: boolean; importFoldersAsPlaylists?: boolean }
    return importFolder(folderPath, (progress) => {
      if (!sender.isDestroyed()) {
        sender.send('library:import-progress', progress)
      }
    }, opts)
  })

  ipcMain.handle('library:import-m3u', async (event, filePath: unknown, options: unknown) => {
    if (typeof filePath !== 'string' || filePath.trim() === '') {
      throw new Error('Ruta de archivo inválida.')
    }
    const sender = event.sender
    const opts = (options ?? {}) as { excludeTracksUnder10s?: boolean }
    return importM3U(filePath.trim(), (progress) => {
      if (!sender.isDestroyed()) {
        sender.send('library:import-progress', progress)
      }
    }, opts)
  })

  ipcMain.handle(
    'library:get-tracks',
    (
      _event,
      query: unknown,
      limit: unknown,
      offset: unknown,
      folderPath: unknown
    ): LibraryPage => {
      const term = typeof query === 'string' ? query : ''
      const pageSize =
        typeof limit === 'number' && Number.isFinite(limit)
          ? Math.min(Math.max(Math.trunc(limit), 1), 1000)
          : 500
      const start =
        typeof offset === 'number' && Number.isFinite(offset)
          ? Math.max(Math.trunc(offset), 0)
          : 0
      const folder = typeof folderPath === 'string' && folderPath !== '' ? folderPath : null

      return {
        tracks: getTracks(term, pageSize, start, folder),
        total: countTracks(term, folder)
      }
    }
  )

  ipcMain.handle('library:get-folders', () => getFolderTree())

  ipcMain.handle('library:create-folder', (_event, parentPath: unknown, name: unknown) => {
    if (typeof parentPath !== 'string' || parentPath.trim() === '') throw new Error('Ruta inválida.')
    if (typeof name !== 'string' || name.trim() === '') throw new Error('Nombre inválido.')
    const target = join(parentPath.trim(), name.trim())
    if (existsSync(target)) throw new Error('Ya existe una carpeta con ese nombre.')
    mkdirSync(target, { recursive: false })
    return { path: target }
  })

  ipcMain.handle('library:delete-folder', async (_event, folderPath: unknown) => {
    if (typeof folderPath !== 'string' || folderPath.trim() === '') throw new Error('Ruta inválida.')
    const target = folderPath.trim()
    if (!existsSync(target)) return { ok: true }
    await rm(target, { recursive: true, force: true })
    return { ok: true }
  })

  ipcMain.handle('library:exclude-folder', (_event, folderPath: unknown) => {
    if (typeof folderPath !== 'string' || folderPath.trim() === '') throw new Error('Ruta inválida.')
    addExcludedLibraryPath(folderPath.trim())
    return { ok: true }
  })

  ipcMain.handle('library:get-stats', () => getStats())
  ipcMain.handle('library:get-insights', () => getLibraryInsights())
  ipcMain.handle('library:get-distributions', () => getLibraryDistributions())

  ipcMain.handle('library:reveal-track', (_event, id: unknown) => {
    if (typeof id !== 'string') return
    const track = getTrack(id)
    if (track?.filePath) {
      shell.showItemInFolder(track.filePath)
    }
  })

  ipcMain.handle('library:download-track', async (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Track inválido.')
    const track = getTrack(id)
    if (!track) throw new Error('Track no encontrado.')
    const token = cloudSync.getDriveAccessToken()

    // Download audio if missing
    let filePath = track.filePath ?? null
    if (!filePath) {
      if (!track.driveFileId) throw new Error('El track no tiene archivo en la nube.')
      if (!token) throw new Error('Vuelve a iniciar sesión con Google para acceder a Drive.')
      // Todas las descargas de la nube van a SETFORGE/Music, sin importar
      // dónde estaba el archivo original.
      const ext = '.mp3'
      const baseName = [track.artist, track.title].filter(Boolean).join(' - ') || track.title || track.id
      const uniqueKey = (track.fileHash ?? track.id).slice(0, 12)
      const dest = getCachedAudioPath(track.fileHash ?? track.id, ext, '', `${baseName} [${uniqueKey}]`)
      await downloadFromDrive(token, track.driveFileId, dest)
      setTrackLocalPath(track.id, dest)
      clearLibraryExclusionsForPath(dest)
      filePath = dest
    }

    // Download artwork/waveform if missing
    if (token) {
      if (track.driveArtworkId && !track.artworkPath) {
        try {
          const artDir = join(getSetforgeBaseDir(), 'Artwork')
          mkdirSync(artDir, { recursive: true })
          for (const name of readdirSync(artDir)) {
            if (name.startsWith(`${track.id}.`)) await unlink(join(artDir, name)).catch(() => {})
          }
          const filename = `${track.id}.jpg`
          await downloadFromDrive(token, track.driveArtworkId, join(artDir, filename))
          setTrackArtworkPath(track.id, filename)
        } catch { /* best effort */ }
      }
      if (track.driveWaveformId && !track.waveform) {
        try {
          const wfDir = join(getSetforgeBaseDir(), 'Waveforms')
          mkdirSync(wfDir, { recursive: true })
          const dest = join(wfDir, `${track.id}.json`)
          await downloadFromDrive(token, track.driveWaveformId, dest)
          const wf = await readFile(dest, 'utf8')
          setTrackWaveform(track.id, wf)
        } catch { /* best effort */ }
      }
    }

    return { ok: true, filePath: filePath ?? '' }
  })

  ipcMain.handle(
    'library:delete-track',
    async (_event, id: unknown, opts: unknown) => {
      if (typeof id !== 'string') throw new Error('Track inválido.')
      const options = (opts ?? {}) as { cloud?: boolean; deleteFile?: boolean }
      const cloud = cloudSync.status()
      const canDeleteCloud =
        Boolean(cloud.userId) && (cloud.status === 'synced' || cloud.status === 'syncing')
      const wantCloud = options.cloud === true && canDeleteCloud

      const track = getTrack(id)
      const hasCloudCopy = Boolean(track?.driveFileId)
      // En "Solo local" (deleteFile undefined) también se borra el archivo
      // físico. Las rutas de carpeta envían deleteFile: false explícitamente
      // porque su opción "Solo de la app" conserva los archivos.
      const shouldDeleteFile = options.deleteFile !== false

      // "Solo local": si la pista tiene copia en la nube, se conserva el
      // registro y solo se limpia la ruta local. La pista queda como "solo
      // nube" y, si se descarga de nuevo, va a SETFORGE/Music.
      if (!wantCloud && hasCloudCopy) {
        clearTrackLocalPath(id)
        clearSyncOutboxForEntity('track', id)
        if (shouldDeleteFile && track?.filePath && existsSync(track.filePath)) {
          await unlink(track.filePath).catch(() => {})
        }
        return { ok: true, keptCloudOnly: true }
      }

      const { filePath } = deleteTrack(id)
      if (wantCloud) {
        addSyncOutbox('track', 'delete', id, null, Date.now())
      } else {
        clearSyncOutboxForEntity('track', id)
      }

      if (shouldDeleteFile && filePath && existsSync(filePath)) {
        await unlink(filePath).catch(() => {})
      }

      // Cleanup cached artwork/waveform files for the deleted track.
      try {
        const base = getSetforgeBaseDir()
        const artworkDir = join(base, 'Artwork')
        if (existsSync(artworkDir)) {
          for (const name of readdirSync(artworkDir)) {
            if (name.startsWith(`${id}.`)) await unlink(join(artworkDir, name)).catch(() => {})
          }
        }
        const wf = join(base, 'Waveforms', `${id}.json`)
        if (existsSync(wf)) await unlink(wf).catch(() => {})
      } catch {
        // Best-effort cleanup.
      }

      return { ok: true, keptCloudOnly: false }
    }
  )

  ipcMain.handle('library:cloud-delete-track', (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Track inválido.')
    addSyncOutbox('track', 'delete', id, null, Date.now())
    return { ok: true }
  })

  ipcMain.handle('library:clear-local-track', (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Track inválido.')
    const track = getTrack(id)
    if (!track) throw new Error('Track no encontrado.')
    if (!track.driveFileId) throw new Error('El track no tiene copia en la nube; no se puede quitar solo local.')
    clearTrackLocalPath(id)
    return { ok: true }
  })

  ipcMain.handle('library:get-track-detail', (_event, id: unknown): TrackDetail => {
    if (typeof id !== 'string') throw new Error('Track inválido.')

    const track = getTrackDetail(id)
    if (!track) throw new Error('El track ya no existe en la biblioteca.')

    return { track, cuePoints: getCuePoints(id) }
  })

  ipcMain.handle('library:update-track-meta', (_event, id: unknown, patch: unknown) => {
    if (typeof id !== 'string') throw new Error('Track inválido.')
    if (patch == null || typeof patch !== 'object') throw new Error('Cambios inválidos.')
    if (!getTrack(id)) throw new Error('El track ya no existe en la biblioteca.')

    const input = patch as Record<string, unknown>
    const update: TrackMetaPatch = {}

    if (input.isFavourite !== undefined) {
      if (typeof input.isFavourite !== 'boolean') throw new Error('Favorito inválido.')
      update.isFavourite = input.isFavourite
    }
    if (input.trackColor !== undefined) {
      if (input.trackColor !== null && typeof input.trackColor !== 'string') {
        throw new Error('Color inválido.')
      }
      update.trackColor = input.trackColor as string | null
    }

    const textFields = [
      'title',
      'artist',
      'album',
      'albumArtist',
      'genre',
      'label',
      'comment',
      'composer',
      'remixer',
      'grouping',
      'tags',
      'kind',
      'mix',
      'musicalKey'
    ] as const
    for (const field of textFields) {
      const value = input[field]
      if (value === undefined) continue
      if (value !== null && typeof value !== 'string') {
        throw new Error(`Valor inválido para ${field}.`)
      }
      ;(update as Record<string, unknown>)[field] = value
    }

    const numberFields = ['year', 'trackNumber', 'bpm', 'energy', 'rating'] as const
    for (const field of numberFields) {
      const value = input[field]
      if (value === undefined) continue
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
        throw new Error(`Valor inválido para ${field}.`)
      }
      if (field === 'rating' && value !== null) {
        update.rating = Math.max(0, Math.min(5, Math.round(value as number)))
        continue
      }
      if (field === 'bpm' && value !== null && (value as number) <= 0) {
        update.bpm = null
        continue
      }
      if (field === 'energy' && value !== null) {
        update.energy = Math.max(0, Math.min(10, value as number))
        continue
      }
      ;(update as Record<string, unknown>)[field] = value
    }

    if (input.resetDerived === true) {
      update.resetDerived = true
    }
    updateTrackMeta(id, update)
    return { ok: true }
  })

  ipcMain.handle('library:update-track-beatgrid', (_event, id: unknown, patch: unknown) => {
    if (typeof id !== 'string') throw new Error('Track inválido.')
    if (patch == null || typeof patch !== 'object') throw new Error('Cambios inválidos.')
    const input = patch as { bpm?: unknown; beatOffset?: unknown }
    const update: { bpm?: number | null; beatOffset?: number | null } = {}
    if (input.bpm !== undefined) {
      if (input.bpm !== null && (typeof input.bpm !== 'number' || !Number.isFinite(input.bpm) || input.bpm <= 0)) {
        throw new Error('BPM inválido.')
      }
      update.bpm = input.bpm
    }
    if (input.beatOffset !== undefined) {
      if (input.beatOffset !== null && (typeof input.beatOffset !== 'number' || !Number.isFinite(input.beatOffset))) {
        throw new Error('Beat offset inválido.')
      }
      update.beatOffset = input.beatOffset
    }
    updateTrackBeatgrid(id, update)
    return { ok: true }
  })

  ipcMain.handle('library:increment-play-count', (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Track inválido.')
    incrementTrackPlayCount(id)
    return { ok: true }
  })

  ipcMain.handle(
    'library:analyze-tracks',
    async (event, ids: unknown, force: unknown, options: unknown) => {
      const trackIds = parseTrackIds(ids)
      const sender = event.sender
      const opts = (options ?? {}) as { simultaneousAnalysis?: number; bpmDetectionRange?: string; keyAnalysis?: string; autoAddCueOnFirstBeat?: boolean; fetchOnlineMetadata?: boolean; resetWrongMetadata?: boolean }

      return analyzeTracks(trackIds, force === true, (progress) => {
        if (!sender.isDestroyed()) {
          sender.send('library:analysis-progress', progress)
        }
      }, opts)
    }
  )

  ipcMain.handle('library:backfill-artwork', async (_event, limit: unknown) => {
    const safeLimit = typeof limit === 'number' && Number.isFinite(limit)
      ? Math.max(1, Math.min(500, Math.floor(limit)))
      : 40
    return backfillMissingArtwork(safeLimit)
  })

  ipcMain.handle(
    'library:add-cue',
    (_event, trackId: unknown, position: unknown, label: unknown, color: unknown) => {
      if (typeof trackId !== 'string') throw new Error('Track inválido.')
      if (!getTrack(trackId)) throw new Error('El track ya no existe en la biblioteca.')

      const cue = addCuePoint(
        trackId,
        parsePosition(position),
        typeof label === 'string' && label.trim() ? label.trim() : undefined,
        typeof color === 'string' ? color : undefined
      )
      queueCueSync('upsert', cue.id, cue)
      return cue
    }
  )

  ipcMain.handle('library:update-cue', (_event, id: unknown, patch: unknown) => {
    if (typeof id !== 'string') throw new Error('Cue inválido.')
    if (typeof patch !== 'object' || patch == null) throw new Error('Cambios inválidos.')

    const input = patch as Record<string, unknown>
    const clean: CuePatch & { kind?: CueKind } = {}

    if (input.position != null) clean.position = parsePosition(input.position)
    if (typeof input.label === 'string') clean.label = input.label
    if (typeof input.color === 'string') clean.color = input.color
    if (input.kind === 'hot' || input.kind === 'memory') clean.kind = input.kind

    const updated = updateCuePoint(id, clean)
    if (!updated) throw new Error('El cue ya no existe.')
    queueCueSync('upsert', updated.id, updated)
    return updated
  })

  ipcMain.handle('library:delete-cue', (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Cue inválido.')
    deleteCuePoint(id)
    queueCueSync('delete', id)
  })

  ipcMain.handle('library:export-m3u8', (_event, ids: unknown) => {
    const trackIds = parseTrackIds(ids)
    if (!trackIds || trackIds.length === 0) {
      return { format: 'm3u8', success: false, message: 'Selecciona al menos un track' }
    }
    return exportM3U8(trackIds)
  })

  ipcMain.handle('library:auto-export', async (_event, options: unknown) => {
    const opts = (options ?? {}) as { folderPath?: string; format?: string }
    const folderPath = typeof opts.folderPath === 'string' && opts.folderPath.trim() ? opts.folderPath.trim() : null
    if (!folderPath) throw new Error('Selecciona una carpeta de auto-exportación.')
    mkdirSync(folderPath, { recursive: true })
    const { writeFileSync } = await import('node:fs')

    const format = (opts.format ?? 'Playlist M3U').toLowerCase()
    const sanitize = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'playlist'
    const toM3u8 = (items: Array<{ duration?: number; artist: string; title: string; filePath?: string | null }>) => {
      const lines = ['#EXTM3U']
      for (const t of items) {
        if (!t.filePath) continue
        lines.push(`#EXTINF:${Math.max(0, Math.round(t.duration ?? 0))},${t.artist} - ${t.title}`)
        lines.push(t.filePath)
      }
      return lines.join('\n') + '\n'
    }

    const all: Track[] = []
    let offset = 0
    for (;;) {
      const page = getTracks('', 500, offset)
      all.push(...page)
      offset += page.length
      if (page.length < 500) break
    }

    const groups = [
      { name: 'All Tracks', tracks: all },
      ...getPlaylists().map((playlist) => ({
        name: playlist.name,
        tracks: getPlaylistTracks(playlist.id) as Track[]
      }))
    ]

    if (format.includes('rekordbox')) {
      const built = buildRekordboxXML(groups)
      writeFileSync(join(folderPath, 'SetForge Library.xml'), built.content, 'utf8')
      return {
        ok: true,
        playlists: groups.length,
        tracks: built.exported,
        folderPath
      }
    }

    if (format.includes('traktor')) {
      const built = buildTraktorNML(groups)
      writeFileSync(join(folderPath, 'SetForge Library.nml'), built.content, 'utf8')
      return {
        ok: true,
        playlists: groups.length,
        tracks: built.exported,
        folderPath
      }
    }

    let count = 0
    for (const group of groups) {
      writeFileSync(
        join(folderPath, `${sanitize(group.name)}.m3u8`),
        toM3u8(group.tracks),
        'utf8'
      )
      count += 1
    }
    return {
      ok: true,
      playlists: count,
      tracks: all.filter((track) => track.filePath).length,
      folderPath
    }
  })

  ipcMain.handle('library:export-rekordbox-xml', (_event, ids: unknown) => {
    const trackIds = parseTrackIds(ids)
    if (!trackIds || trackIds.length === 0) {
      return { format: 'rekordbox-xml', success: false, message: 'Selecciona al menos un track' }
    }
    return exportRekordboxXML(trackIds)
  })

  ipcMain.handle('library:export-traktor-nml', (_event, ids: unknown) => {
    const trackIds = parseTrackIds(ids)
    if (!trackIds || trackIds.length === 0) {
      return { format: 'traktor-nml', success: false, message: 'Selecciona al menos un track' }
    }
    return exportTraktorNML(trackIds)
  })

  ipcMain.handle('library:export-usb', (_event, ids: unknown) => {
    const trackIds = parseTrackIds(ids)
    if (!trackIds || trackIds.length === 0) {
      return { format: 'usb', success: false, message: 'Selecciona al menos un track' }
    }
    return exportToUSB(trackIds)
  })

  ipcMain.handle('library:favourite-count', () => countFavouriteTracks())

  ipcMain.handle('library:export-now', (_event, raw: unknown): ExportNowResult => {
    const request = (raw ?? {}) as Partial<ExportNowRequest>
    const format = typeof request.format === 'string' ? request.format : ''
    const destination =
      typeof request.destination === 'string' ? request.destination.trim() : ''
    const playlistIds = Array.isArray(request.playlistIds)
      ? request.playlistIds.filter((id): id is string => typeof id === 'string')
      : []
    const includeAll = Boolean(request.includeAll)
    const includeFavourites = Boolean(request.includeFavourites)
    const label = EXPORT_TARGET_LABELS[format] ?? format ?? 'Exportación'
    const engine = EXPORT_ENGINES[format] ?? 'unsupported'

    const failure = (message: string): ExportNowResult => ({
      ok: false,
      message,
      filesWritten: 0,
      tracksExported: 0,
      skipped: 0,
      errors: []
    })

    if (engine === 'unsupported') {
      return failure(`La exportación a ${label} estará disponible próximamente.`)
    }
    if (!destination) {
      return failure('Selecciona una ubicación de destino.')
    }
    if (!includeAll && !includeFavourites && playlistIds.length === 0) {
      return failure('Selecciona al menos una lista para exportar.')
    }

    const groups: Array<{ name: string; tracks: Track[] }> = []
    let allTracks: Track[] | null = null
    const all = (): Track[] => (allTracks ??= getAllLibraryTracks())

    if (includeAll) groups.push({ name: 'Todos los tracks', tracks: all() })
    if (includeFavourites) {
      groups.push({
        name: 'Favoritos',
        tracks: includeAll ? all().filter((track) => Boolean(track.isFavourite)) : getFavouriteTracks()
      })
    }
    const playlists = getPlaylists()
    for (const playlistId of playlistIds) {
      const playlist = playlists.find((entry) => entry.id === playlistId)
      groups.push({
        name: playlist?.name ?? 'Playlist',
        tracks: getPlaylistTracks(playlistId)
      })
    }
    if (groups.length === 0) {
      return failure('No hay listas seleccionadas para exportar.')
    }

    try {
      if (engine === 'm3u') {
        mkdirSync(destination, { recursive: true })
        const exportedIds = new Set<string>()
        let filesWritten = 0
        let skipped = 0
        const errors: string[] = []
        for (const group of groups) {
          const lines = ['#EXTM3U']
          for (const track of group.tracks) {
            if (!track.filePath) {
              skipped += 1
              continue
            }
            lines.push(
              `#EXTINF:${Math.max(0, Math.round(track.duration ?? 0))},${track.artist} - ${track.title}`
            )
            lines.push(track.filePath)
            exportedIds.add(track.id)
          }
          const filePath = join(destination, `${exportFileName(group.name)}.m3u8`)
          writeFileSync(filePath, `${lines.join('\n')}\n`, 'utf8')
          filesWritten += 1
        }
        return {
          ok: true,
          message: `${exportedIds.size} tracks exportados en ${filesWritten} lista(s) M3U8.`,
          filePath: destination,
          filesWritten,
          tracksExported: exportedIds.size,
          skipped,
          errors
        }
      }

      const built =
        engine === 'rekordbox-xml' ? buildRekordboxXML(groups) : buildTraktorNML(groups)
      mkdirSync(dirname(destination), { recursive: true })
      writeFileSync(destination, built.content, 'utf8')
      return {
        ok: true,
        message: `${built.exported} tracks exportados a ${basename(destination)}.`,
        filePath: destination,
        filesWritten: 1,
        tracksExported: built.exported,
        skipped: built.skipped,
        errors: []
      }
    } catch (error) {
      return failure(
        `No se pudo exportar a ${label}: ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }
  })

  ipcMain.handle('system:paths', () => ({
    home: app.getPath('home'),
    music: app.getPath('music'),
    desktop: app.getPath('desktop'),
    documents: app.getPath('documents')
  }))

  ipcMain.handle('system:disk-free', () => {
    try {
      const base = getSetforgeBaseDir()
      const st = statfsSync(base)
      return { freeBytes: Number(st.bavail) * Number(st.bsize), path: base }
    } catch {
      try {
        const home = app.getPath('home')
        const st = statfsSync(home)
        return { freeBytes: Number(st.bavail) * Number(st.bsize), path: home }
      } catch {
        return { freeBytes: null, path: null }
      }
    }
  })

  ipcMain.handle('system:list-drives', () => listExternalDrives())

  ipcMain.handle('system:set-confirm-quit', (_event, value: unknown) => {
    runtimeSettings.confirmBeforeQuit = value !== false
    return { ok: true }
  })

  ipcMain.handle('updates:status', () => getUpdateStatus())
  ipcMain.handle('updates:check', async () => await checkForUpdates())
  ipcMain.handle('updates:download', async () => {
    await downloadUpdate()
    return { ok: true }
  })
  ipcMain.handle('updates:install', () => {
    installUpdate()
  })
  ipcMain.handle('updates:open-release-page', async () => {
    await openReleasePage()
  })

  ipcMain.handle('playlists:list', () => getPlaylistsWithSync())

  ipcMain.handle('playlists:create', (_event, name: unknown, description: unknown) => {
    if (typeof name !== 'string' || name.trim() === '') {
      throw new Error('El nombre de la playlist es obligatorio.')
    }
    const id = randomUUID()
    createPlaylist(
      id,
      name.trim(),
      typeof description === 'string' && description.trim() ? description.trim() : undefined
    )
    queuePlaylistSync(id)
    return getPlaylistsWithSync()
  })

  ipcMain.handle('playlists:create-smart', (_event, name: unknown, rules: unknown) => {
    if (typeof name !== 'string' || !name.trim()) throw new Error('El nombre de la Smart Playlist es obligatorio.')
    if (typeof rules !== 'object' || rules == null) throw new Error('Reglas inválidas.')
    const id = randomUUID()
    createSmartPlaylist(id, name.trim(), rules as any)
    queuePlaylistSync(id)
    return getPlaylistsWithSync()
  })

  ipcMain.handle('playlists:update-smart', (_event, id: unknown, patch: unknown) => {
    if (typeof id !== 'string') throw new Error('Playlist inválida.')
    if (typeof patch !== 'object' || patch == null) throw new Error('Cambios inválidos.')
    const input = patch as any
    updateSmartPlaylist(id, { name: typeof input.name === 'string' ? input.name.trim() : undefined, rules: input.rules })
    queuePlaylistSync(id)
    return getPlaylistsWithSync()
  })

  ipcMain.handle('playlists:get-smart-rules', (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Playlist inválida.')
    return getSmartRules(id)
  })

  ipcMain.handle('playlists:duplicate', (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Playlist inválida.')
    const newId = randomUUID()
    duplicatePlaylist(id, newId)
    queuePlaylistSync(newId)
    return getPlaylistsWithSync()
  })

  ipcMain.handle('playlists:update', (_event, id: unknown, patch: unknown) => {
    if (typeof id !== 'string') throw new Error('Playlist inválida.')
    if (typeof patch !== 'object' || patch == null) throw new Error('Cambios inválidos.')

    const input = patch as Record<string, unknown>
    const clean: { name?: string; description?: string } = {}
    if (typeof input.name === 'string' && input.name.trim()) clean.name = input.name.trim()
    if (typeof input.description === 'string') clean.description = input.description

    updatePlaylist(id, clean)
    queuePlaylistSync(id)
    return getPlaylistsWithSync()
  })

  ipcMain.handle('playlists:remove', (_event, id: unknown, opts: unknown) => {
    if (typeof id !== 'string') throw new Error('Playlist inválida.')
    const options = (opts ?? {}) as { cloud?: boolean }
    const cloud = cloudSync.status()
    const canDeleteCloud =
      Boolean(cloud.userId) && (cloud.status === 'synced' || cloud.status === 'syncing')
    const wantCloud = options.cloud === true && canDeleteCloud
    deletePlaylist(id)
    if (wantCloud) {
      addSyncOutbox('playlist', 'delete', id, null, Date.now())
    } else {
      clearSyncOutboxForEntity('playlist', id)
    }
    return getPlaylistsWithSync()
  })

  ipcMain.handle(
    'playlists:add-track',
    (_event, playlistId: unknown, trackId: unknown, position: unknown) => {
      if (typeof playlistId !== 'string') throw new Error('Playlist inválida.')
      if (typeof trackId !== 'string') throw new Error('Track inválido.')
      addTrackToPlaylist(
        playlistId,
        trackId,
        typeof position === 'number' && Number.isFinite(position) ? position : undefined
      )
      queuePlaylistSync(playlistId)
      return getPlaylistsWithSync()
    }
  )

  ipcMain.handle(
    'playlists:remove-track',
    (_event, playlistId: unknown, trackId: unknown) => {
      if (typeof playlistId !== 'string') throw new Error('Playlist inválida.')
      if (typeof trackId !== 'string') throw new Error('Track inválido.')
      removeTrackFromPlaylist(playlistId, trackId)
      queuePlaylistSync(playlistId)
      return getPlaylistsWithSync()
    }
  )

  ipcMain.handle('playlists:get-tracks', (_event, playlistId: unknown) => {
    if (typeof playlistId !== 'string') throw new Error('Playlist inválida.')
    return getPlaylistTracks(playlistId)
  })

  ipcMain.handle('playlist-folders:list', () => getPlaylistFoldersWithSync())

  ipcMain.handle('playlist-folders:create', (_event, name: unknown) => {
    if (typeof name !== 'string' || name.trim() === '') {
      throw new Error('El nombre de la carpeta es obligatorio.')
    }
    const id = randomUUID()
    createPlaylistFolder(id, name.trim())
    queueFolderSync(id)
    return getPlaylistFoldersWithSync()
  })

  ipcMain.handle('playlist-folders:remove', (_event, id: unknown, opts: unknown) => {
    if (typeof id !== 'string') throw new Error('Carpeta inválida.')
    const options = (opts ?? {}) as { cloud?: boolean }
    const cloud = cloudSync.status()
    const canDeleteCloud =
      Boolean(cloud.userId) && (cloud.status === 'synced' || cloud.status === 'syncing')
    const wantCloud = options.cloud === true && canDeleteCloud
    deletePlaylistFolder(id)
    if (wantCloud) {
      addSyncOutbox('playlistFolder', 'delete', id, null, Date.now())
    } else {
      clearSyncOutboxForEntity('playlistFolder', id)
    }
    return getPlaylistFoldersWithSync()
  })

  ipcMain.handle(
    'playlists:set-folder',
    (_event, playlistId: unknown, folderId: unknown) => {
      if (typeof playlistId !== 'string') throw new Error('Playlist inválida.')
      const target =
        typeof folderId === 'string' && folderId.trim() !== '' ? folderId.trim() : null
      setPlaylistFolder(playlistId, target)
      queuePlaylistSync(playlistId)
      return getPlaylistsWithSync()
    }
  )

  ipcMain.handle('cloud:status', async (): Promise<CloudStatus> => cloudSync.status())

  ipcMain.handle('cloud:config', async () => cloudSync.status().config ?? loadFirebaseConfig())

  ipcMain.handle('cloud:upload-audio-to-drive', async (_event, trackId: string, quality?: 'low' | 'medium' | 'high') => {
    try {
      const result = await uploadAudioToDrive(trackId, quality ?? 'high')
      return result
    } catch (error) {
      const message = error instanceof Error ? error.message : 'error desconocido'
      return { success: false, error: message }
    }
  })

  ipcMain.handle('cloud:sign-in-google', async (_event, idToken: unknown, driveAccessToken: unknown) => {
    if (typeof idToken !== 'string' || idToken.trim() === '') {
      throw new Error('Token de Google inválido.')
    }
    const wasConnected = Boolean(cloudSync.status().userId)
    if (!wasConnected) {
      const firebaseConfig = loadFirebaseConfig()
      if (!hasFirebaseCredentials(firebaseConfig)) {
        throw new Error('Falta la configuración de Firebase.')
      }
      await cloudSync.start(firebaseConfig, accessAccounts.auth ?? undefined)
    }
    try {
      const result = await cloudSync.connectDrive(
        idToken,
        typeof driveAccessToken === 'string' && driveAccessToken ? driveAccessToken : undefined
      )
      cloudSync.setCloudEnabledPreference(true)
      return result
    } catch (error) {
      // Don't leave metadata sync half-enabled if the user cancelled Drive connect.
      if (!wasConnected && !cloudSync.getDriveAccessToken()) {
        await cloudSync.disconnect()
      }
      throw error
    }
  })

  ipcMain.handle('cloud:has-google-oauth', async () => {
    const oauth = loadGoogleOAuthConfig()
    return hasGoogleOAuthConfig(oauth)
  })

  ipcMain.handle('cloud:connect-drive-oauth', async () => {
    if (!accessAccounts.status().signedIn) {
      throw new Error('Inicia sesión para conectar la nube.')
    }
    const wasConnected = Boolean(cloudSync.status().userId)
    if (!wasConnected) {
      const firebaseConfig = loadFirebaseConfig()
      if (!hasFirebaseCredentials(firebaseConfig)) {
        throw new Error('Falta la configuración de Firebase.')
      }
      await cloudSync.start(firebaseConfig, accessAccounts.auth ?? undefined)
    }
    try {
      // Drive can use a different Google account than the SetForge access account.
      const result = await cloudSync.connectDriveWithOAuth()
      cloudSync.setCloudEnabledPreference(true)
      return result
    } catch (error) {
      // Don't leave metadata sync half-enabled if the user cancelled Drive connect.
      if (!wasConnected && !cloudSync.getDriveAccessToken()) {
        await cloudSync.disconnect()
      }
      throw error
    }
  })

  ipcMain.handle('cloud:connect', async (): Promise<CloudStatus> => {
    if (!accessAccounts.status().signedIn) {
      throw new Error('Inicia sesión para conectar la nube.')
    }
    if (!cloudSync.status().userId) {
      const firebaseConfig = loadFirebaseConfig()
      if (!hasFirebaseCredentials(firebaseConfig)) {
        throw new Error('Falta la configuración de Firebase.')
      }
      await cloudSync.start(firebaseConfig, accessAccounts.auth ?? undefined)
    }
    cloudSync.setCloudEnabledPreference(true)
    return cloudSync.status()
  })

  ipcMain.handle('cloud:sync', async (): Promise<CloudSyncResult> => cloudSync.syncNow())

  ipcMain.handle('cloud:push', async (): Promise<number> => cloudSync.pushPending())

  ipcMain.handle('cloud:pull', async (): Promise<SyncChange[]> => cloudSync.pull())

  ipcMain.handle('cloud:sign-out', async (): Promise<void> => {
    // Disconnect cloud (metadata sync + Drive). Access stays.
    await cloudSync.disconnect()
  })

  ipcMain.handle('cloud:open-download-folder', async (): Promise<void> => {
    const dir = getCloudCacheDir()
    await shell.openPath(dir)
  })

  ipcMain.handle('cloud:clear-downloads', async () => {
    const baseDir = getSetforgeBaseDir()
    return clearCloudDownloadCachePaths(baseDir)
  })

  ipcMain.handle('cloud:set-options', (_event, options: unknown) => {
    const opts = (options ?? {}) as { selectiveUpload?: boolean; skipUploadTracks?: boolean }
    cloudSync.setSyncOptions(opts)
    return { ok: true }
  })

  ipcMain.handle('cloud:drive-quota', async () => {
    const token = await cloudSync.getValidDriveAccessToken()
    if (!token) return { connected: false, freeBytes: null, limitBytes: null, usageBytes: null }
    const quota = await getDriveStorageQuota(token)
    return { connected: true, ...quota }
  })

  ipcMain.handle('cloud:download-status', async () => {
    const counts = getCloudDownloadCounts()
    return { ...counts, downloadDir: getCloudCacheDir() }
  })

  ipcMain.handle('cloud:verify-downloads', async () => {
    const counts = getCloudDownloadCounts()
    return { ok: true, ...counts, downloadDir: getCloudCacheDir() }
  })

  ipcMain.handle('cloud:cleanup-orphan-downloads', async () => {
    const baseDir = getSetforgeBaseDir()
    const musicDir = getCloudCacheDir()
    const artworkDir = join(baseDir, 'Artwork')
    const waveformDir = join(baseDir, 'Waveforms')
    const referencedAudio = new Set(getDownloadedCloudAudioPaths().map((t) => t.filePath))
    const referencedArtwork = new Set(
      getDb().prepare(`SELECT artwork_path AS p FROM tracks WHERE artwork_path IS NOT NULL AND artwork_path != ''`).all()
        .map((r: any) => {
          const p = String(r.p)
          return p.startsWith('/') ? p : join(artworkDir, p)
        })
    )
    const referencedWaveforms = new Set(
      getDb().prepare(`SELECT id FROM tracks WHERE drive_waveform_id IS NOT NULL AND drive_waveform_id != ''`).all()
        .map((r: any) => join(waveformDir, `${String(r.id)}.json`))
    )

    let removed = 0
    const walk = (dir: string): string[] => {
      if (!existsSync(dir)) return []
      const out: string[] = []
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) out.push(...walk(full))
        else out.push(full)
      }
      return out
    }

    for (const file of walk(musicDir)) {
      if (!referencedAudio.has(file)) { try { await unlink(file); removed++ } catch {} }
    }
    for (const file of walk(artworkDir)) {
      if (!referencedArtwork.has(file)) { try { await unlink(file); removed++ } catch {} }
    }
    for (const file of walk(waveformDir)) {
      if (!referencedWaveforms.has(file)) { try { await unlink(file); removed++ } catch {} }
    }
    return { removed }
  })

  ipcMain.handle('cloud:flatten-downloads', async () => {
    const musicDir = getCloudCacheDir()
    const tracks = getDownloadedCloudAudioPaths().filter((t) => t.filePath.startsWith(musicDir + '/'))
    let moved = 0
    for (const t of tracks) {
      const rel = t.filePath.slice(musicDir.length + 1)
      if (!rel.includes('/')) continue
      const baseName = rel.split('/').pop() || `${t.id}.mp3`
      const dest = join(musicDir, baseName)
      if (dest === t.filePath) continue
      try {
        if (!existsSync(dest)) {
          await rename(t.filePath, dest)
        } else {
          await unlink(t.filePath).catch(() => {})
        }
        getDb().prepare('UPDATE tracks SET file_path = ?, updated_at = ? WHERE id = ?').run(dest, new Date().toISOString(), t.id)
        moved++
      } catch {
        /* best-effort */
      }
    }
    const prune = (dir: string): void => {
      if (!existsSync(dir)) return
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          prune(full)
          try { if (readdirSync(full).length === 0) rmdirSync(full) } catch { /* ignore */ }
        }
      }
    }
    prune(musicDir)
    return { moved }
  })

  ipcMain.handle('cloud:start', async (_event, config: unknown) => {
    if (typeof config !== 'object' || config === null) {
      throw new Error('Configuración de nube inválida.')
    }
    const cloudConfig = config as {
      apiKey?: string
      authDomain?: string
      projectId?: string
      appId?: string
    }
    await cloudSync.start({
      apiKey: cloudConfig.apiKey ?? '',
      authDomain: cloudConfig.authDomain ?? '',
      projectId: cloudConfig.projectId ?? '',
      appId: cloudConfig.appId ?? ''
    })
    return cloudSync.status()
  })

  ipcMain.handle('cloud:start-auto-sync', async (_event, intervalMs: unknown) => {
    const interval =
      typeof intervalMs === 'number' && Number.isFinite(intervalMs) && intervalMs >= 10_000
        ? intervalMs
        : 60_000
    cloudSync.startAutoSync(interval)
    return cloudSync.status()
  })

  ipcMain.handle('cloud:stop-auto-sync', async () => {
    cloudSync.stopAutoSync()
    return cloudSync.status()
  })

  cloudSync.onStatus((state) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('cloud:status', state)
    }
  })
  cloudSync.onProgress((progress) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('cloud:sync-progress', progress)
    }
  })
}
