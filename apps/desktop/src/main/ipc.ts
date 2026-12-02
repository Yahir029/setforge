import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import type { CueKind, CuePoint } from '@setforge/core'
import type {
  CloudStatus,
  CuePatch,
  LibraryPage,
  TrackDetail,
  CloudSyncResult
} from '../shared/ipc'
import type { SyncChange } from '@setforge/sync'
import { analyzeTracks } from './analysis'
import { cloudSync } from './cloud'
import {
  addCuePoint,
  addLibraryRoot,
  addSyncOutbox,
  addTrackToPlaylist,
  countTracks,
  createPlaylist,
  createPlaylistFolder,
  deleteCuePoint,
  deletePlaylistFolder,
  deletePlaylist,
  exportM3U8,
  exportRekordboxXML,
  exportToUSB,
  exportTraktorNML,
  getCuePoints,
  getFolderTree,
  getPlaylistFolders,
  getPlaylistSnapshot,
  getPlaylistTracks,
  getPlaylists,
  getStats,
  getTrack,
  getTrackDetail,
  getTracks,
  removeTrackFromPlaylist,
  setPlaylistFolder,
  updateCuePoint,
  updatePlaylist
} from './db'
import { importFolder } from './library'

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

export function registerIpcHandlers(): void {
  ipcMain.handle('library:pick-folder', async () => {
    const title = 'Selecciona tu carpeta de música'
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
    const logs = app.getPath('logs')
    mkdirSync(logs, { recursive: true })
    await shell.openPath(logs)
  })

  ipcMain.handle('library:import-folder', async (event, folderPath: unknown) => {
    if (typeof folderPath !== 'string' || folderPath.trim() === '') {
      throw new Error('Ruta de carpeta inválida.')
    }

    const sender = event.sender
    addLibraryRoot(folderPath.trim())
    return importFolder(folderPath, (progress) => {
      if (!sender.isDestroyed()) {
        sender.send('library:import-progress', progress)
      }
    })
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

  ipcMain.handle('library:get-stats', () => getStats())

  ipcMain.handle('library:reveal-track', (_event, id: unknown) => {
    if (typeof id !== 'string') return
    const track = getTrack(id)
    if (track) {
      shell.showItemInFolder(track.filePath)
    }
  })

  ipcMain.handle('library:get-track-detail', (_event, id: unknown): TrackDetail => {
    if (typeof id !== 'string') throw new Error('Track inválido.')

    const track = getTrackDetail(id)
    if (!track) throw new Error('El track ya no existe en la biblioteca.')

    return { track, cuePoints: getCuePoints(id) }
  })

  ipcMain.handle(
    'library:analyze-tracks',
    async (event, ids: unknown, force: unknown) => {
      const trackIds = parseTrackIds(ids)
      const sender = event.sender

      return analyzeTracks(trackIds, force === true, (progress) => {
        if (!sender.isDestroyed()) {
          sender.send('library:analysis-progress', progress)
        }
      })
    }
  )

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

  ipcMain.handle('playlists:list', () => getPlaylists())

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
    return getPlaylists()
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
    return getPlaylists()
  })

  ipcMain.handle('playlists:remove', (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Playlist inválida.')
    deletePlaylist(id)
    addSyncOutbox('playlist', 'delete', id, null, Date.now())
    return getPlaylists()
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
      return getPlaylists()
    }
  )

  ipcMain.handle(
    'playlists:remove-track',
    (_event, playlistId: unknown, trackId: unknown) => {
      if (typeof playlistId !== 'string') throw new Error('Playlist inválida.')
      if (typeof trackId !== 'string') throw new Error('Track inválido.')
      removeTrackFromPlaylist(playlistId, trackId)
      queuePlaylistSync(playlistId)
      return getPlaylists()
    }
  )

  ipcMain.handle('playlists:get-tracks', (_event, playlistId: unknown) => {
    if (typeof playlistId !== 'string') throw new Error('Playlist inválida.')
    return getPlaylistTracks(playlistId)
  })

  ipcMain.handle('playlist-folders:list', () => getPlaylistFolders())

  ipcMain.handle('playlist-folders:create', (_event, name: unknown) => {
    if (typeof name !== 'string' || name.trim() === '') {
      throw new Error('El nombre de la carpeta es obligatorio.')
    }
    createPlaylistFolder(randomUUID(), name.trim())
    return getPlaylistFolders()
  })

  ipcMain.handle('playlist-folders:remove', (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Carpeta inválida.')
    deletePlaylistFolder(id)
    return getPlaylistFolders()
  })

  ipcMain.handle(
    'playlists:set-folder',
    (_event, playlistId: unknown, folderId: unknown) => {
      if (typeof playlistId !== 'string') throw new Error('Playlist inválida.')
      const target =
        typeof folderId === 'string' && folderId.trim() !== '' ? folderId.trim() : null
      setPlaylistFolder(playlistId, target)
      queuePlaylistSync(playlistId)
      return getPlaylists()
    }
  )

  ipcMain.handle('cloud:status', async (): Promise<CloudStatus> => cloudSync.status())

  ipcMain.handle('cloud:config', async () => cloudSync.status().config)

  ipcMain.handle('cloud:sign-in-google', async (_event, idToken: unknown) => {
    if (typeof idToken !== 'string' || idToken.trim() === '') {
      throw new Error('Token de Google inválido.')
    }
    return cloudSync.signInWithGoogle(idToken)
  })

  ipcMain.handle('cloud:sync', async (): Promise<CloudSyncResult> => cloudSync.syncNow())

  ipcMain.handle('cloud:push', async (): Promise<number> => cloudSync.pushPending())

  ipcMain.handle('cloud:pull', async (): Promise<SyncChange[]> => cloudSync.pull())

  ipcMain.handle(
    'cloud:sign-in',
    async (_event, email: unknown, password: unknown) => {
      if (typeof email !== 'string' || typeof password !== 'string') {
        throw new Error('Credenciales inválidas.')
      }
      const { userId } = await cloudSync.signIn(email, password)
      return { userId }
    }
  )

  ipcMain.handle('cloud:sign-out', async (): Promise<void> => {
    await cloudSync.signOut()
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
}
