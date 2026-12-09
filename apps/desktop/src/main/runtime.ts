/**
 * Small mutable runtime settings shared between the renderer (through IPC)
 * and the Electron main process. Renderer preferences live in localStorage,
 * so main-process features that need them read a copy from here.
 */
export const runtimeSettings = {
  confirmBeforeQuit: true,
  enableLogs: true
}
