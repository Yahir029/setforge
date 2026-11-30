import type { ElectronAPI } from '@electron-toolkit/preload'
import type { SetForgeApi } from '../shared/ipc'

declare global {
  interface Window {
    electron: ElectronAPI
    api: SetForgeApi
  }
}

export {}
