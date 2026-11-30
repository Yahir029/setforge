import type { ElectronAPI } from '@electron-toolkit/preload'

export interface SetForgeApi {
  versions: {
    electron: string
    chrome: string
    node: string
    v8: string
  }
  platform: NodeJS.Platform
}

declare global {
  interface Window {
    electron: ElectronAPI
    api: SetForgeApi
  }
}

export {}
