import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import type { LibraryPage } from '../shared/ipc'
import { countTracks, getStats, getTrack, getTracks } from './db'
import { importFolder } from './library'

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
}
