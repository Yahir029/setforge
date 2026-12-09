import { getApps, initializeApp, type FirebaseApp } from 'firebase/app'
import {
  collection,
  doc,
  getFirestore,
  onSnapshot,
  writeBatch,
  type CollectionReference,
  type Firestore,
  type Unsubscribe
} from 'firebase/firestore'
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut,
  type Auth
} from 'firebase/auth'

export const SYNC_BACKEND = 'firebase'

export type SyncEntity = 'track' | 'playlist' | 'cuePoint' | 'setting' | 'playlistFolder'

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

export interface FirebaseSyncAdapterOptions {
  /**
   * Reuse an existing Firebase Auth session (the app's access identity) instead
   * of creating a private one. When provided, the adapter never signs in or out
   * by itself: it just follows the session of the owner Auth instance.
   */
  auth?: Auth
}

const SYNC_BATCH_LIMIT = 500

/**
 * Firestore-backed implementation of {@link SyncAdapter}.
 *
 * Phase 5 implementation notes:
 * - Local SQLite remains the source of truth; every write is mirrored into the
 *   `sync/{entity}:{id}` Firestore collection (outbox shape).
 * - Changes are pushed in batches (max 500 writes) and pulled with onSnapshot.
 * - Conflicts resolve per field using last-write-wins with device timestamps.
 * - Playlist order uses fractional indexing to avoid reordering conflicts.
 */
export class FirebaseSyncAdapter implements SyncAdapter {
  private app: FirebaseApp | null = null
  private db: Firestore | null = null
  private auth: Auth | null = null
  private listeners = new Set<(changes: SyncChange[]) => void>()
  private statusValue: SyncStatus = 'idle'
  private unsubscribe: Unsubscribe | null = null
  private uid: string | null = null
  private displayNameValue: string | null = null
  private readonly config: FirebaseSyncConfig
  private readonly externalAuth: Auth | null
  private unsubscribeAuth: (() => void) | null = null

  constructor(config: FirebaseSyncConfig, options: FirebaseSyncAdapterOptions = {}) {
    this.config = config
    this.externalAuth = options.auth ?? null
  }

  /** Friendly profile name (when Firebase/Google reports one). */
  get displayName(): string | null {
    return this.displayNameValue
  }

  /** Currently authenticated Firebase user id, if any. */
  get userId(): string | null {
    return this.uid
  }

  async start(): Promise<void> {
    if (this.externalAuth) {
      // Shared (access) session: Firestore reads/writes run as that user.
      this.auth = this.externalAuth
      this.app = this.externalAuth.app
      this.db = getFirestore(this.app)
      this.uid = this.externalAuth.currentUser?.uid ?? null
      this.displayNameValue = this.externalAuth.currentUser?.displayName ?? null
      this.statusValue = 'idle'
      this.unsubscribeAuth = onAuthStateChanged(this.externalAuth, (user) => {
        this.uid = user?.uid ?? null
        this.displayNameValue = user?.displayName ?? null
      })
      return
    }

    const existing = getApps().find((app) => app.name === 'setforge-sync')
    this.app =
      existing ??
      initializeApp(
        {
          apiKey: this.config.apiKey,
          authDomain: this.config.authDomain,
          projectId: this.config.projectId,
          appId: this.config.appId
        },
        'setforge-sync'
      )
    this.db = getFirestore(this.app)
    this.auth = getAuth(this.app)
    await new Promise<void>((resolve) => {
      const unsub = onAuthStateChanged(this.auth as Auth, () => {
        unsub()
        resolve()
      })
    })
    this.uid = this.auth.currentUser?.uid ?? null
    this.displayNameValue = this.auth.currentUser?.displayName ?? null
    this.statusValue = 'idle'
  }

  async stop(): Promise<void> {
    this.unsubscribe?.()
    this.unsubscribe = null
    this.unsubscribeAuth?.()
    this.unsubscribeAuth = null
    this.listeners.clear()
    this.uid = null
    this.displayNameValue = null
    this.statusValue = 'idle'
  }

  private syncCollection(): CollectionReference | null {
    if (!this.db || !this.uid) return null
    return collection(this.db, 'users', this.uid, 'sync')
  }

  async push(changes: SyncChange[]): Promise<void> {
    const target = this.syncCollection()
    if (!target) throw new Error('Inicia sesión para sincronizar.')
    const batch = writeBatch(this.db as Firestore)
    const pending = changes.slice(0, SYNC_BATCH_LIMIT)
    for (const change of pending) {
      const ref = doc(target, `${change.entity}:${change.id}`)
      if (change.operation === 'delete') {
        batch.delete(ref)
      } else {
        batch.set(ref, {
          entity: change.entity,
          operation: change.operation,
          id: change.id,
          data: change.data ?? null,
          updatedAt: change.updatedAt,
          deviceId: change.deviceId,
          revision: change.revision
        })
      }
    }
    if (pending.length > 0) {
      await batch.commit()
    }
  }

  subscribe(listener: (changes: SyncChange[]) => void): () => void {
    const target = this.syncCollection()
    if (!target) {
      return () => undefined
    }
    this.unsubscribe = onSnapshot(target, (snapshot) => {
      const changes: SyncChange[] = []
      snapshot.forEach((document) => {
        const data = document.data() as Record<string, unknown>
        changes.push({
          entity: (data.entity as SyncEntity) ?? 'track',
          operation: (data.operation as SyncOperation) ?? 'upsert',
          id: String(data.id ?? document.id),
          data: (data.data as SyncChange['data']) ?? undefined,
          updatedAt: String(data.updatedAt ?? ''),
          deviceId: String(data.deviceId ?? ''),
          revision: typeof data.revision === 'number' ? data.revision : 0
        })
      })
      listener(changes)
    })
    return () => {
      this.unsubscribe?.()
      this.unsubscribe = null
    }
  }

  async signIn(email: string, password: string): Promise<string> {
    if (this.externalAuth) {
      throw new Error('La sesión la gestiona la cuenta de acceso.')
    }
    if (!this.auth) throw new Error('Firebase no inicializado.')
    const credential = await signInWithEmailAndPassword(this.auth, email, password)
    this.uid = credential.user.uid
    this.displayNameValue = credential.user.displayName ?? null
    return credential.user.uid
  }

  async signInWithGoogle(idToken: string): Promise<string> {
    if (this.externalAuth) {
      throw new Error('La sesión la gestiona la cuenta de acceso.')
    }
    if (!this.auth) throw new Error('Firebase no inicializado.')
    if (!idToken) throw new Error('Google no devolvió un token válido.')
    const credential = GoogleAuthProvider.credential(idToken)
    const result = await signInWithCredential(this.auth, credential)
    this.uid = result.user.uid
    this.displayNameValue = result.user.displayName ?? null
    return result.user.uid
  }

  async signOut(): Promise<void> {
    this.uid = null
    if (!this.auth || this.externalAuth) return
    await signOut(this.auth)
  }

  status(): SyncStatus {
    return this.statusValue
  }
}
