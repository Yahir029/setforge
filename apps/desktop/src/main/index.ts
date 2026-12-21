import { app, BrowserWindow, dialog, Menu, protocol, screen, shell } from 'electron'
import { join } from 'node:path'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { APP_ID, APP_NAME } from '@setforge/core'
import { accessAccounts } from './access'
import { cloudSync } from './cloud'
import { hasFirebaseCredentials, loadFirebaseConfig } from './cloudConfig'
import { closeDb, getDb } from './db'
import { registerIpcHandlers, setAccessSessionHandler } from './ipc'
import { initUpdates } from './updates'
import { ensureSetforgeStructure } from './drive'
import { installLogger, loadRuntimeSettings, logInfo } from './logger'
import { registerMediaProtocol } from './media'
import { backfillMissingArtwork } from './metadata'
import { startRendererServer, stopRendererServer } from './rendererServer'
import { runtimeSettings } from './runtime'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'setforge-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

app.setName(APP_NAME)

let mainWindow: BrowserWindow | null = null
let loginWindow: BrowserWindow | null = null
let transitioningWindows = false

function rendererQuery(login: boolean): string {
  return login ? '?window=login' : ''
}

async function loadRenderer(window: BrowserWindow, login: boolean): Promise<void> {
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    const url = new URL(process.env['ELECTRON_RENDERER_URL'])
    if (login) url.searchParams.set('window', 'login')
    await window.loadURL(url.toString())
    return
  }
  // `http://localhost` is an authorized Firebase domain; `file://` is not,
  // so Google sign-in would fail with `auth/unauthorized-domain`.
  const base = await startRendererServer(join(__dirname, '../renderer'))
  await window.loadURL(`${base}${rendererQuery(login)}`)
}

function configureWindow(window: BrowserWindow): void {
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
}

function createMainWindow(): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show()
    mainWindow.focus()
    return mainWindow
  }

  const workArea = screen.getPrimaryDisplay().workAreaSize
  const initialWidth = Math.min(1920, Math.max(480, workArea.width - 40))
  const initialHeight = Math.min(1200, Math.max(480, workArea.height - 40))
  const window = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    minWidth: Math.min(960, initialWidth),
    minHeight: Math.min(600, initialHeight),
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
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required'
    }
  })
  mainWindow = window

  window.on('ready-to-show', () => {
    window.show()
  })

  let quitConfirmed = false
  window.on('close', (event) => {
    // Login <-> app transitions are programmatic; never ask to quit.
    if (transitioningWindows || quitConfirmed || !runtimeSettings.confirmBeforeQuit) return
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question',
      buttons: ['Cancelar', 'Salir'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: 'Salir de SetForge',
      message: '¿Seguro que quieres salir de SetForge?',
      detail: 'La reproducción y las exportaciones en curso se detendrán.'
    })
    if (choice === 1) {
      quitConfirmed = true
    } else {
      event.preventDefault()
    }
  })

  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })

  configureWindow(window)
  void loadRenderer(window, false).catch((error) => {
    console.error('[app] No se pudo cargar la ventana principal:', error)
    dialog.showErrorBox('SetForge no pudo iniciar', String((error as Error)?.stack ?? error))
  })
  return window
}

function createLoginWindow(): BrowserWindow {
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.show()
    loginWindow.focus()
    return loginWindow
  }

  const window = new BrowserWindow({
    width: 500,
    height: 760,
    minWidth: 440,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#08090d',
    title: `${APP_NAME} · Iniciar sesión`,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required'
    }
  })
  loginWindow = window

  window.on('ready-to-show', () => {
    window.show()
  })

  window.on('closed', () => {
    if (loginWindow === window) loginWindow = null
  })

  configureWindow(window)
  void loadRenderer(window, true).catch((error) => {
    console.error('[app] No se pudo cargar la ventana de inicio:', error)
    dialog.showErrorBox('SetForge no pudo iniciar', String((error as Error)?.stack ?? error))
  })
  return window
}

function showMainWindow(): void {
  createMainWindow()
  scheduleArtworkBackfill()
  if (loginWindow && !loginWindow.isDestroyed()) {
    transitioningWindows = true
    loginWindow.close()
    transitioningWindows = false
  }
}

let artworkBackfillStarted = false

/**
 * After startup, quietly finish missing covers in small batches. The pass is
 * limited and backs off for a week on tracks the catalogues cannot match.
 */
function scheduleArtworkBackfill(): void {
  if (artworkBackfillStarted) return
  artworkBackfillStarted = true
  setTimeout(() => {
    void backfillMissingArtwork(30)
      .then((result) => {
        if (result.artwork > 0) {
          logInfo('[app] Carátulas añadidas al iniciar', result)
          for (const window of BrowserWindow.getAllWindows()) {
            if (!window.isDestroyed()) {
              window.webContents.send('library:library-changed', 'artwork')
            }
          }
        }
      })
      .catch((error) => console.warn('[app] No se pudo completar carátulas:', error))
  }, 6_000)
}

function showLoginWindow(): void {
  createLoginWindow()
  if (mainWindow && !mainWindow.isDestroyed()) {
    transitioningWindows = true
    mainWindow.close()
    transitioningWindows = false
  }
}

app.whenReady().then(async () => {
  loadRuntimeSettings()
  installLogger()
  logInfo('[app] Starting', { version: app.getVersion(), platform: process.platform })
  electronApp.setAppUserModelId(APP_ID)

  try {
    logInfo('[app] Opening database')
    getDb()
    logInfo('[app] Ensuring folder structure')
    ensureSetforgeStructure()
    logInfo('[app] Registering media protocol')
    registerMediaProtocol()

    const firebaseConfig = loadFirebaseConfig()
    const firebaseReady = hasFirebaseCredentials(firebaseConfig)

    // Restore the Firebase Auth session before deciding which window to show.
    try {
      logInfo('[app] Initializing access session')
      await accessAccounts.init(firebaseConfig)
      logInfo('[app] Access session ready')
    } catch (error) {
      console.error('No se pudo restaurar la sesión de acceso:', error)
    }

    setAccessSessionHandler((signedIn) => {
      if (!signedIn) {
        void cloudSync.disconnect()
        showLoginWindow()
        return
      }
      // Access persists. Cloud reconnects automatically only if the user enabled it.
      if (firebaseReady && cloudSync.isCloudEnabledPreference()) {
        void cloudSync
          .start(firebaseConfig, accessAccounts.auth ?? undefined)
          .catch((error) => {
            console.error('Cloud sync no disponible:', error)
          })
          .finally(() => showMainWindow())
        return
      }
      showMainWindow()
    })
    registerIpcHandlers()

    if (firebaseReady && accessAccounts.status().signedIn && cloudSync.isCloudEnabledPreference()) {
      await cloudSync.start(firebaseConfig, accessAccounts.auth ?? undefined).catch((error) => {
        console.error('Cloud sync no disponible:', error)
      })
    }

    if (process.platform !== 'darwin') {
      Menu.setApplicationMenu(null)
    }

    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    if (accessAccounts.status().signedIn) {
      createMainWindow()
      scheduleArtworkBackfill()
    } else {
      createLoginWindow()
    }

    initUpdates()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length > 0) return
      if (accessAccounts.status().signedIn) {
        createMainWindow()
      } else {
        createLoginWindow()
      }
    })
  } catch (error) {
    console.error('[app] Startup failed:', error)
    dialog.showErrorBox('SetForge no pudo iniciar', String((error as Error)?.stack ?? error))
    app.quit()
  }
})

app.on('before-quit', () => {
  stopRendererServer()
  closeDb()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
