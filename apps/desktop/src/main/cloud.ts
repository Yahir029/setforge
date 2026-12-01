import type { FirebaseSyncConfig, SyncChange } from '@setforge/sync'
import { FirebaseSyncAdapter } from '@setforge/sync'
import type { SyncState } from '@setforge/core'

export type CloudBackend = 'firebase'

export interface CloudSyncState {
  backend: CloudBackend
  status: SyncState
  config: FirebaseSyncConfig | null
  lastSyncAt: string | null
  userId: string | null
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
  private lastSyncAt: string | null = null
  private config: FirebaseSyncConfig | null = null
  private userId: string | null = null
  private syncInFlight = false

  async start(config: FirebaseSyncConfig): Promise<void> {
    this.stop()
    this.config = config
    const adapter = new FirebaseSyncAdapter(config)
    await adapter.start()
    this.adapter = adapter
    this.statusValue = 'local'
  }

  async stop(): Promise<void> {
    this.adapter?.stop()
    this.adapter = null
    this.statusValue = 'local'
    this.lastSyncAt = null
    this.userId = null
    this.syncInFlight = false
  }

  async signIn(email: string, password: string): Promise<{ userId: string }> {
    const adapter = this.requireAdapter()
    if (!adapter) throw new Error('Cloud sync no inicializado.')
    const userId = await adapter.signIn(email, password)
    this.userId = userId
    return { userId }
  }

  async signOut(): Promise<void> {
    const adapter = this.requireAdapter()
    if (!adapter) throw new Error('Cloud sync no inicializado.')
    await adapter.signOut()
    this.userId = null
  }

  async pull(): Promise<SyncChange[]> {
    const adapter = this.requireAdapter()
    if (!adapter) return []
    return new Promise<SyncChange[]>((resolve) => {
      const unsubscribe = adapter.subscribe((changes) => {
        unsubscribe()
        resolve(changes)
      })
    })
  }

  async pushPending(): Promise<number> {
    const adapter = this.requireAdapter()
    if (!adapter) return 0
    const changes: Parameters<typeof adapter.push>[0] = []
    await adapter.push(changes)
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
      if (this.config?.apiKey) {
        const changes = await this.pull()
        result.pulled = changes.length
      }
      await this.pushPending()
      result.pushed = 0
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
      userId: this.userId
    }
  }

  onStatus(listener: CloudStatusListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private requireAdapter(): FirebaseSyncAdapter | null {
    if (!this.adapter) {
      throw new Error('Cloud sync no inicializado.')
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
