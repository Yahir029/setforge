import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import type { CueKind } from '@setforge/core'
import type { CuePatch, LibraryPage, TrackDetail } from '../shared/ipc'
import { analyzeTracks } from './analysis'
import {
  addCuePoint,
  countTracks,
  deleteCuePoint,
  getCuePoints,
  getStats,
  getTrack,
  getTrackDetail,
  getTracks,
  updateCuePoint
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

export function registerIpcHandlers(): void {
  ipcMain.handle('library:pick-folder', async () => {
    const title = 'Selecciona tu carpeta de música'
    const window = BrowserWindow.getFocusedWindow()
    const result = window
      ? await dialog.showOpenDialog(window, { title, properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ title, properties: ['openDirectory'] })

    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle('library:import-folder', async (event, folderPath: unknown) => {
    if (typeof folderPath !== 'string' || folderPath.trim() === '') {
      throw new Error('Ruta de carpeta inválida.')
    }

    const sender = event.sender
    return importFolder(folderPath, (progress) => {
      if (!sender.isDestroyed()) {
        sender.send('library:import-progress', progress)
      }
    })
  })

  ipcMain.handle(
    'library:get-tracks',
    (_event, query: unknown, limit: unknown, offset: unknown): LibraryPage => {
      const term = typeof query === 'string' ? query : ''
      const pageSize =
        typeof limit === 'number' && Number.isFinite(limit)
          ? Math.min(Math.max(Math.trunc(limit), 1), 1000)
          : 500
      const start =
        typeof offset === 'number' && Number.isFinite(offset)
          ? Math.max(Math.trunc(offset), 0)
          : 0

      return {
        tracks: getTracks(term, pageSize, start),
        total: countTracks(term)
      }
    }
  )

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

      return addCuePoint(
        trackId,
        parsePosition(position),
        typeof label === 'string' && label.trim() ? label.trim() : undefined,
        typeof color === 'string' ? color : undefined
      )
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
    return updated
  })

  ipcMain.handle('library:delete-cue', (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Cue inválido.')
    deleteCuePoint(id)
  })
}
