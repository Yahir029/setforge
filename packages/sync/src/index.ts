export const SYNC_BACKEND = 'firebase'

export type SyncEntity = 'track' | 'playlist' | 'cuePoint' | 'setting'

export type SyncOperation = 'upsert' | 'delete'

export interface SyncChange<T = unknown> {
  entity: SyncEntity
  operation: SyncOperation
  id: string
  data?: T
  /** ISO timestamp produced by the originating device (HLC-friendly). */
  updatedAt: string
  deviceId: string
  /** Monotonic revision used for conflict resolution. */
  revision: number
}

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error'

export interface SyncAdapter {
  start(): Promise<void>
  stop(): Promise<void>
  push(changes: SyncChange[]): Promise<void>
  subscribe(listener: (changes: SyncChange[]) => void): () => void
  status(): SyncStatus
}

/**
 * Phase 5: Firestore adapter.
 *
 * Design notes:
 * - Local SQLite is the source of truth; every write also lands in an outbox.
 * - Changes are pushed in batches (max 500 writes) and pulled with onSnapshot.
 * - Conflicts resolve per field using last-write-wins with device timestamps.
 * - Playlist order uses fractional indexing to avoid reordering conflicts.
 */
export interface FirebaseSyncConfig {
  apiKey: string
  authDomain: string
  projectId: string
  appId: string
}
