import { app, BrowserWindow, Menu, protocol, shell } from 'electron'
import { join } from 'node:path'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { APP_ID, APP_NAME } from '@setforge/core'
import { cloudSync } from './cloud'
import { closeDb, getDb } from './db'
import { registerIpcHandlers } from './ipc'
import { registerMediaProtocol } from './media'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'setforge-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  }
])

app.setName(APP_NAME)

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#08090d',
    title: APP_NAME,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  window.on('ready-to-show', () => {
    window.show()
  })

  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void window.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId(APP_ID)

  getDb()
  registerMediaProtocol()
  registerIpcHandlers()

  void cloudSync
    .start({
      apiKey: process.env['FIREBASE_API_KEY'] ?? '',
      authDomain: process.env['FIREBASE_AUTH_DOMAIN'] ?? '',
      projectId: process.env['FIREBASE_PROJECT_ID'] ?? '',
      appId: process.env['FIREBASE_APP_ID'] ?? ''
    })
    .then(() => {
      // Only poll Firestore when the build actually has credentials.
      if (process.env['FIREBASE_API_KEY']) {
        cloudSync.startAutoSync(60_000)
      }
    })
    .catch(() => {
      // Cloud sync starts lazily; local-first behavior must not block the app.
    })

  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null)
  }

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  closeDb()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
