import type { FirebaseSyncConfig, SyncChange } from '@setforge/sync'
import { FirebaseSyncAdapter } from '@setforge/sync'
import type { SyncState } from '@setforge/core'
import {
  applyRemotePlaylist,
  clearSyncOutbox,
  deleteCuePoint,
  deletePlaylist,
  getDeviceId,
  getPendingSync,
  upsertCueFromRemote,
  type PlaylistSyncSnapshot
} from './db'

function parseOutboxData(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

export type CloudBackend = 'firebase'

export interface CloudSyncState {
  backend: CloudBackend
  status: SyncState
  config: FirebaseSyncConfig | null
  lastSyncAt: string | null
  userId: string | null
  displayName: string | null
  autoSync: boolean
}

export interface CloudSyncResult {
  pushed: number
  pulled: number
  durationMs: number
}

export interface CloudSyncProgress {
  phase: 'idle' | 'pushing' | 'pulling' | 'done' | 'error'
  pushed: number
  pulled: number
}

type CloudStatusListener = (state: CloudSyncState) => void

class CloudSyncService {
  private adapter: FirebaseSyncAdapter | null = null
  private listeners = new Set<CloudStatusListener>()
  private statusValue: SyncState = 'local'
  private autoSyncInterval: NodeJS.Timeout | null = null
  private lastSyncAt: string | null = null
  private config: FirebaseSyncConfig | null = null
  private userId: string | null = null
  private displayNameValue: string | null = null
  private syncInFlight = false

  get displayName(): string | null {
    return this.displayNameValue
  }

  async start(config: FirebaseSyncConfig): Promise<void> {
    this.stop()
    this.config = config
    const adapter = new FirebaseSyncAdapter(config)
    await adapter.start()
    this.adapter = adapter
    this.statusValue = 'local'
  }

  async stop(): Promise<void> {
    this.stopAutoSync()
    this.adapter?.stop()
    this.adapter = null
    this.statusValue = 'local'
    this.lastSyncAt = null
    this.userId = null
    this.displayNameValue = null
    this.syncInFlight = false
  }

  async signIn(email: string, password: string): Promise<{ userId: string }> {
    const adapter = this.requireAdapter()
    if (!adapter) throw new Error('Cloud sync no inicializado.')
    const userId = await adapter.signIn(email, password)
    this.userId = userId
    this.displayNameValue = adapter.displayName
    this.emit()
    return { userId }
  }

  async signInWithGoogle(idToken: string): Promise<{ userId: string }> {
    const adapter = this.requireAdapter()
    if (!adapter) throw new Error('Cloud sync no inicializado.')
    const userId = await adapter.signInWithGoogle(idToken)
    this.userId = userId
    this.displayNameValue = adapter.displayName
    this.emit()
    return { userId }
  }

  async signOut(): Promise<void> {
    const adapter = this.requireAdapter()
    if (!adapter) throw new Error('Cloud sync no inicializado.')
    await adapter.signOut()
    this.userId = null
    this.displayNameValue = null
    this.emit()
  }

  startAutoSync(intervalMs: number): void {
    if (this.autoSyncInterval) clearInterval(this.autoSyncInterval)
    this.autoSyncInterval = setInterval(async () => {
      try {
        if (!this.adapter) return
        await this.syncNow()
        this.emit()
      } catch {
        // Errores silenciosos para no romper el loop
      }
    }, intervalMs)
  }

  stopAutoSync(): void {
    if (this.autoSyncInterval) {
      clearInterval(this.autoSyncInterval)
      this.autoSyncInterval = null
    }
  }

  async pull(timeoutMs = 8000): Promise<SyncChange[]> {
    if (!this.userId) return []
    const adapter = this.requireAdapter()
    if (!adapter) return []
    return new Promise<SyncChange[]>((resolve) => {
      let settled = false
      let timer: NodeJS.Timeout | null = null
      let unsubscribe: (() => void) | null = null

      const finish = (changes: SyncChange[]): void => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        unsubscribe?.()
        resolve(changes)
      }

      unsubscribe = adapter.subscribe(finish)
      timer = setTimeout(() => finish([]), timeoutMs)
    })
  }

  async pushPending(): Promise<number> {
    if (!this.userId) return 0
    const adapter = this.requireAdapter()
    if (!adapter) return 0

    const rows = getPendingSync(500)
    if (rows.length === 0) return 0

    const changes: SyncChange[] = rows.map((row) => ({
      entity: row.entity as SyncChange['entity'],
      operation: row.operation as SyncChange['operation'],
      id: row.entityId,
      data: parseOutboxData(row.data),
      updatedAt: row.updatedAt,
      deviceId: row.deviceId,
      revision: row.revision
    }))

    await adapter.push(changes)
    clearSyncOutbox(rows.map((row) => row.id))
    return changes.length
  }

  async syncNow(): Promise<CloudSyncResult> {
    if (this.syncInFlight) {
      return { pushed: 0, pulled: 0, durationMs: 0 }
    }
    this.syncInFlight = true
    const startedAt = Date.now()
    this.statusValue = 'syncing'
    this.emit()
    const result: CloudSyncResult = { pushed: 0, pulled: 0, durationMs: 0 }
    try {
      if (!this.config?.apiKey) {
        // Without Firebase credentials the app stays local-first.
        this.statusValue = 'offline'
        result.durationMs = Date.now() - startedAt
        return result
      }
      if (!this.userId) {
        // Credentials exist but the user has not signed in yet.
        this.statusValue = 'local'
        result.durationMs = Date.now() - startedAt
        return result
      }
      const changes = await this.pull()
      result.pulled = changes.length
      this.applyRemoteChanges(changes)
      result.pushed = await this.pushPending()
      this.lastSyncAt = new Date().toISOString()
      this.statusValue = 'synced'
      result.durationMs = Date.now() - startedAt
    } catch {
      this.statusValue = 'error'
      result.durationMs = Date.now() - startedAt
    } finally {
      this.syncInFlight = false
      this.emit()
    }
    return result
  }

  status(): CloudSyncState {
    return {
      backend: 'firebase',
      status: this.statusValue,
      config: this.config,
      lastSyncAt: this.lastSyncAt,
      userId: this.userId,
      displayName: this.displayNameValue,
      autoSync: this.autoSyncInterval !== null
    }
  }

  onStatus(listener: CloudStatusListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private applyRemoteChanges(changes: SyncChange[]): void {
    const deviceId = getDeviceId()
    for (const change of changes) {
      if (change.deviceId === deviceId) continue
      if (change.entity === 'playlist') {
        if (change.operation === 'delete') {
          deletePlaylist(change.id)
        } else if (change.data) {
          applyRemotePlaylist(change.data as PlaylistSyncSnapshot)
        }
      } else if (change.entity === 'cuePoint') {
        if (change.operation === 'delete') {
          deleteCuePoint(change.id)
        } else if (change.data) {
          upsertCueFromRemote(change.data as Parameters<typeof upsertCueFromRemote>[0])
        }
      }
    }
  }

  private requireAdapter(): FirebaseSyncAdapter | null {
    if (!this.adapter) {
      throw new Error(
        'La nube no está configurada. Añade tus credenciales de Firebase en apps/desktop/.env y reinicia SetForge.'
      )
    }
    return this.adapter
  }

  private emit(): void {
    const state = this.status()
    for (const listener of this.listeners) {
      try {
        listener(state)
      } catch {
        // Listener errors must not break the sync loop.
      }
    }
  }
}

export const cloudSync = new CloudSyncService()
