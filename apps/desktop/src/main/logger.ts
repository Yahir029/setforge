import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { runtimeSettings } from './runtime'

let installed = false
let origLog: typeof console.log | null = null
let origWarn: typeof console.warn | null = null
let origError: typeof console.error | null = null

function runtimeSettingsPath(): string {
  return join(app.getPath('userData'), 'runtime-settings.json')
}

export function loadRuntimeSettings(): void {
  try {
    const file = runtimeSettingsPath()
    if (!existsSync(file)) return
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { enableLogs?: unknown; confirmBeforeQuit?: unknown }
    if (typeof raw.enableLogs === 'boolean') runtimeSettings.enableLogs = raw.enableLogs
    if (typeof raw.confirmBeforeQuit === 'boolean') runtimeSettings.confirmBeforeQuit = raw.confirmBeforeQuit
  } catch {
    // ignore
  }
}

export function persistRuntimeSettings(): void {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true })
    writeFileSync(runtimeSettingsPath(), JSON.stringify({
      enableLogs: runtimeSettings.enableLogs,
      confirmBeforeQuit: runtimeSettings.confirmBeforeQuit
    }, null, 2), 'utf8')
  } catch {
    // ignore
  }
}

export function getLogsDir(): string {
  // Store logs inside the user's SETFORGE music structure.
  const dir = join(app.getPath('music'), 'SETFORGE', 'Logs')
  mkdirSync(dir, { recursive: true })
  return dir
}

function fileFor(date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return join(getLogsDir(), `setforge-${y}-${m}-${d}.log`)
}

function safeString(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack ?? ''}`
  try { return JSON.stringify(value) } catch { return String(value) }
}

function write(level: 'INFO' | 'WARN' | 'ERROR', args: unknown[]): void {
  if (!runtimeSettings.enableLogs) return
  try {
    const ts = new Date().toISOString()
    const line = `[${ts}] [${level}] ${args.map(safeString).join(' ')}\n`
    appendFileSync(fileFor(), line, 'utf8')
  } catch {
    // never break the app because of logging
  }
}

export function logInfo(...args: unknown[]): void { write('INFO', args) }
export function logWarn(...args: unknown[]): void { write('WARN', args) }
export function logError(...args: unknown[]): void { write('ERROR', args) }

export function installLogger(): void {
  if (installed) return
  installed = true

  origLog = console.log.bind(console)
  origWarn = console.warn.bind(console)
  origError = console.error.bind(console)

  console.log = (...args: unknown[]) => { write('INFO', args); origLog!(...args) }
  console.warn = (...args: unknown[]) => { write('WARN', args); origWarn!(...args) }
  console.error = (...args: unknown[]) => { write('ERROR', args); origError!(...args) }

  process.on('uncaughtException', (err) => {
    write('ERROR', ['[uncaughtException]', err])
  })
  process.on('unhandledRejection', (reason) => {
    write('ERROR', ['[unhandledRejection]', reason])
  })

  logInfo('[logger] Logging enabled. Logs dir:', getLogsDir())
}
