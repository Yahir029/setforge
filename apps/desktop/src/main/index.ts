import { app, BrowserWindow, Menu, protocol, shell } from 'electron'
import { join } from 'node:path'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { APP_ID, APP_NAME } from '@setforge/core'
import { cloudSync } from './cloud'
import { hasFirebaseCredentials, loadFirebaseConfig } from './cloudConfig'
import { closeDb, getDb } from './db'
import { registerIpcHandlers } from './ipc'
import { registerMediaProtocol } from './media'
import { startRendererServer, stopRendererServer } from './rendererServer'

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

async function createWindow(): Promise<BrowserWindow> {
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
      // Sandbox must stay enabled: with `sandbox: false` Electron's
      // `window.open()` returns null, which makes Firebase's Google popup
      // fail with `auth/popup-blocked`. The preload only uses the `electron`
      // module, which is available in a sandboxed renderer.
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  window.on('ready-to-show', () => {
    window.show()
  })

  window.webContents.setWindowOpenHandler(({ url }) => {
    // Firebase/Google OAuth needs a real popup window that can talk back to
    // the renderer. Everything else opens in the system browser.
    const isAuthPopup =
      /^https:\/\/([a-z0-9-]+\.)*(firebaseapp\.com|google\.com|googleusercontent\.com)\//i.test(url)
    if (isAuthPopup) {
      return { action: 'allow' }
    }
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void window.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    // `http://localhost` is an authorized Firebase domain; `file://` is not,
    // so Google sign-in would fail with `auth/unauthorized-domain`.
    const url = await startRendererServer(join(__dirname, '../renderer'))
    void window.loadURL(url)
  }

  return window
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId(APP_ID)

  getDb()
  registerMediaProtocol()
  registerIpcHandlers()

  const firebaseConfig = loadFirebaseConfig()

  if (hasFirebaseCredentials(firebaseConfig)) {
    void cloudSync
      .start(firebaseConfig)
      .then(() => {
        cloudSync.startAutoSync(60_000)
      })
      .catch((error) => {
        // Cloud sync starts lazily; local-first behavior must not block the app.
        console.error('Cloud sync no disponible:', error)
      })
  }

  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null)
  }

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  void createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow()
  })
})

app.on('before-quit', () => {
  stopRendererServer()
  closeDb()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
