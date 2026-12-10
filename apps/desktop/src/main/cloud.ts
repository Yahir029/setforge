import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { app, BrowserWindow, safeStorage } from 'electron'
import { DatabaseSync } from 'node:sqlite'
import { resolveFfmpegPath } from './ffmpeg'
import type { FirebaseSyncConfig, SyncChange } from '@setforge/sync'
import { FirebaseSyncAdapter } from '@setforge/sync'
import type { Auth } from 'firebase/auth'
import type { SyncState } from '@setforge/core'
import {
  addSyncOutbox,
  getDb,
  applyRemotePlaylist,
  applyRemotePlaylistFolder,
  applyRemoteTrack,
  clearSyncOutbox,
  deleteCuePoint,
  deletePlaylist,
  deletePlaylistFolder,
  deleteTrack,
  getDeviceId,
  getPendingOutboxKeys,
  getPendingSync,
  getPlaylistFolderSyncSnapshot,
  getPlaylistSnapshot,
  getTrackSyncSnapshot,
  getTracksMissingFileHash,
  getTracksPendingCompressedUpload,
  getTracksWithDuplicateDriveFiles,
  getTracksPendingArtworkUpload,
  getTracksPendingWaveformUpload,
  getTracksPendingArtworkDownload,
  getTracksPendingWaveformDownload,
  getUnsyncedPlaylistFolderIds,
  getUnsyncedPlaylistIds,
  markTrackDriveArtworkId,
  markTrackDriveWaveformId,
  setTrackArtworkPath,
  setTrackWaveform,
  markPlaylistsCloudSynced,
  markPlaylistFoldersCloudSynced,
  setTrackFileHash,
  upsertCueFromRemote,
  type PlaylistFolderSyncSnapshot,
  type PlaylistSyncSnapshot,
  type TrackSyncSnapshot
} from './db'
import {
  clearDriveFolderCache,
  deleteFromDrive,
  downloadFromDrive,
  uploadToDrive,
  markTrackDriveFileId,
  DriveAuthError,
  getSetforgeBaseDir,
  getSetforgeFolderId
} from './drive'
import { computeFileHash, getArtworkDir } from './library'
import { authorizeGoogleDrive, refreshGoogleAccessToken } from './driveAuth'
import { hasGoogleOAuthConfig, loadGoogleOAuthConfig } from './cloudConfig'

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
  lastError: string | null
  autoSync: boolean
  /** True when a Google Drive token is available for file transfers. */
  driveConnected: boolean
  /** Google account linked to Drive (may differ from the access account). */
  cloudEmail: string | null
  cloudDisplayName: string | null
}

function decodeIdTokenProfile(idToken: string): { email: string | null; name: string | null } {
  try {
    const payload = idToken.split('.')[1]
    if (!payload) return { email: null, name: null }
    const json = Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    const data = JSON.parse(json) as { email?: unknown; name?: unknown }
    return {
      email: typeof data.email === 'string' ? data.email : null,
      name: typeof data.name === 'string' ? data.name : null
    }
  } catch {
    return { email: null, name: null }
  }
}

export interface CloudSyncResult {
  pushed: number
  pulled: number
  durationMs: number
}

export interface CloudSyncProgress {
  phase: 'idle' | 'pushing' | 'pulling' | 'uploading' | 'done' | 'error'
  pushed: number
  pulled: number
  uploadTotal?: number
  uploadDone?: number
  uploadFailed?: number
  currentFiles?: string[]
}

type CloudStatusListener = (state: CloudSyncState) => void

class CloudSyncService {
  private adapter: FirebaseSyncAdapter | null = null
  private listeners = new Set<CloudStatusListener>()
  private progressListeners = new Set<(p: CloudSyncProgress) => void>()
  private statusValue: SyncState = 'local'
  private autoSyncInterval: NodeJS.Timeout | null = null
  private lastSyncAt: string | null = null
  private config: FirebaseSyncConfig | null = null
  private userId: string | null = null
  private displayNameValue: string | null = null
  private lastError: string | null = null
  private syncInFlight = false
  private driveAccessToken: string | null = null
  private driveRefreshToken: string | null = null
  private driveTokenExpiresAt: number | null = null
  private driveScope: string | null = null
  private cloudEmail: string | null = null
  private cloudDisplayName: string | null = null

  private syncOptions = { selectiveUpload: false, skipUploadTracks: false }
  setSyncOptions(options: { selectiveUpload?: boolean; skipUploadTracks?: boolean }): void {
    this.syncOptions = { ...this.syncOptions, ...options }
  }

  isAudioUploadSkipped(): boolean {
    return this.syncOptions.skipUploadTracks
  }

  private prefPath(): string {
    return join(app.getPath('userData'), 'cloud-state.json')
  }

  private driveSessionPath(): string {
    return join(app.getPath('userData'), 'drive-session.bin')
  }

  isCloudEnabledPreference(): boolean {
    try {
      const raw = JSON.parse(readFileSync(this.prefPath(), 'utf8')) as { enabled?: unknown }
      return raw.enabled === true
    } catch {
      return false
    }
  }

  setCloudEnabledPreference(enabled: boolean): void {
    try {
      if (!enabled) {
        rmSync(this.prefPath(), { force: true })
        return
      }
      writeFileSync(this.prefPath(), JSON.stringify({ enabled: true }), 'utf8')
    } catch (error) {
      console.warn('[Cloud] No se pudo guardar la preferencia de nube:', error)
    }
  }

  private async saveDriveSession(): Promise<void> {
    try {
      if (!this.driveAccessToken && !this.driveRefreshToken) {
        rmSync(this.driveSessionPath(), { force: true })
        return
      }
      if (!(await safeStorage.isAsyncEncryptionAvailable().catch(() => false))) return
      const payload = JSON.stringify({
        accessToken: this.driveAccessToken,
        refreshToken: this.driveRefreshToken,
        expiresAt: this.driveTokenExpiresAt,
        scope: this.driveScope,
        email: this.cloudEmail,
        displayName: this.cloudDisplayName,
        obtainedAt: Date.now()
      })
      const encrypted = await safeStorage.encryptStringAsync(payload)
      writeFileSync(this.driveSessionPath(), encrypted)
    } catch (error) {
      console.warn('[Cloud] No se pudo guardar la sesión de Drive:', error)
    }
  }

  private async restoreDriveSession(): Promise<void> {
    try {
      const path = this.driveSessionPath()
      if (!existsSync(path)) return
      if (!(await safeStorage.isAsyncEncryptionAvailable().catch(() => false))) return
      const decrypted = await safeStorage.decryptStringAsync(readFileSync(path))
      const raw = JSON.parse(decrypted.result) as {
        accessToken?: unknown
        refreshToken?: unknown
        expiresAt?: unknown
        scope?: unknown
        email?: unknown
        displayName?: unknown
        obtainedAt?: unknown
      }
      const refreshToken = typeof raw.refreshToken === 'string' && raw.refreshToken ? raw.refreshToken : null
      const accessToken = typeof raw.accessToken === 'string' && raw.accessToken ? raw.accessToken : null
      const expiresAt = typeof raw.expiresAt === 'number' ? raw.expiresAt : 0
      const obtainedAt = typeof raw.obtainedAt === 'number' ? raw.obtainedAt : 0
      const scope = typeof raw.scope === 'string' ? raw.scope : ''

      // Sessions created before the visible-Drive change only have the hidden
      // appDataFolder scope. They cannot write to SETFORGE, so ask to reconnect.
      if (refreshToken && !/drive\.file|auth\/drive\b/.test(scope)) {
        this.clearDriveSessionFile()
        return
      }
      this.cloudEmail = typeof raw.email === 'string' ? raw.email : null
      this.cloudDisplayName = typeof raw.displayName === 'string' ? raw.displayName : null
      this.driveRefreshToken = refreshToken
      this.driveTokenExpiresAt = expiresAt
      this.driveScope = scope || null

      if (refreshToken) {
        // Refresh token means we can mint a fresh access token anytime.
        this.driveAccessToken = accessToken
        this.emit()
        await this.refreshDriveAccessTokenIfNeeded(true)
        return
      }

      // Legacy/fallback: short-lived access token only.
      const maxAgeMs = 50 * 60 * 1000
      if (!accessToken || (obtainedAt && Date.now() - obtainedAt > maxAgeMs)) {
        this.clearDriveSessionFile()
        this.driveAccessToken = null
        this.driveRefreshToken = null
        this.driveTokenExpiresAt = null
        this.cloudEmail = null
        this.cloudDisplayName = null
        return
      }
      this.driveAccessToken = accessToken
      this.emit()
    } catch (error) {
      console.warn('[Cloud] No se pudo restaurar la sesión de Drive:', error)
    }
  }

  private clearDriveSessionFile(): void {
    try {
      rmSync(this.driveSessionPath(), { force: true })
    } catch {
      // ignore
    }
  }

  get displayName(): string | null {
    return this.displayNameValue
  }

  getDriveAccessToken(): string | null {
    return this.driveAccessToken
  }

  clearDriveAccessToken(message?: string): void {
    this.driveAccessToken = null
    this.driveRefreshToken = null
    this.driveTokenExpiresAt = null
    this.driveScope = null
    this.cloudEmail = null
    this.cloudDisplayName = null
    clearDriveFolderCache()
    if (message) this.lastError = message
    this.clearDriveSessionFile()
    this.emit()
  }

  private async refreshDriveAccessTokenIfNeeded(force = false): Promise<void> {
    if (!this.driveRefreshToken) return
    const expiresAt = this.driveTokenExpiresAt ?? 0
    if (!force && this.driveAccessToken && Date.now() < expiresAt - 60_000) return
    const oauth = loadGoogleOAuthConfig()
    if (!hasGoogleOAuthConfig(oauth)) return
    const refreshed = await refreshGoogleAccessToken({
      refreshToken: this.driveRefreshToken,
      clientId: oauth.clientId,
      clientSecret: oauth.clientSecret
    })
    this.driveAccessToken = refreshed.accessToken
    this.driveTokenExpiresAt = refreshed.expiresAt
    if (refreshed.idToken) {
      const profile = decodeIdTokenProfile(refreshed.idToken)
      this.cloudEmail = profile.email ?? this.cloudEmail
      this.cloudDisplayName = profile.name ?? this.cloudDisplayName
    }
    await this.saveDriveSession()
    this.emit()
  }

  async getValidDriveAccessToken(): Promise<string | null> {
    await this.refreshDriveAccessTokenIfNeeded(false).catch((error) => {
      console.warn('[Cloud] No se pudo refrescar el token de Drive:', error)
    })
    return this.driveAccessToken
  }

  async recoverDriveAuth(): Promise<boolean> {
    if (this.driveRefreshToken) {
      try {
        await this.refreshDriveAccessTokenIfNeeded(true)
        if (this.driveAccessToken) return true
      } catch (error) {
        console.warn('[Cloud] No se pudo refrescar token de Drive tras 401:', error)
      }
    }
    this.clearDriveAccessToken('La sesión de Google Drive expiró. Vuelve a conectar Drive.')
    return false
  }

  async start(config: FirebaseSyncConfig, auth?: Auth): Promise<void> {
    this.stop()
    this.config = config
    // When the access session is available, sync runs as that same user, so
    // the device never asks for a second Firebase login.
    const adapter = new FirebaseSyncAdapter(config, auth ? { auth } : undefined)
    await adapter.start()
    this.adapter = adapter
    this.userId = adapter.userId
    this.displayNameValue = adapter.displayName
    this.statusValue = 'local'
    if (this.userId) {
      this.startAutoSync(60_000)
    }
    this.emit()
    // Restore Drive token for this session if it was connected recently.
    void this.restoreDriveSession()
  }

  async stop(): Promise<void> {
    this.stopAutoSync()
    this.adapter?.stop()
    this.adapter = null
    this.statusValue = 'local'
    this.lastSyncAt = null
    this.userId = null
    this.displayNameValue = null
    this.driveAccessToken = null
    this.cloudEmail = null
    this.cloudDisplayName = null
    this.syncInFlight = false
    this.emit()
  }

  async disconnect(): Promise<void> {
    this.setCloudEnabledPreference(false)
    this.clearDriveSessionFile()
    await this.stop()
  }

  /**
   * Links a Google Drive account for file transfers.
   *
   * This is intentionally independent from the access identity: the same
   * person can enter SetForge with an email/password account and still store
   * audio in a different Google Drive account.
   */
  async connectDrive(idToken: string, driveAccessToken?: string): Promise<{ userId: string | null }> {
    if (!this.userId) throw new Error('Inicia sesión en SetForge antes de conectar Google Drive.')
    if (typeof idToken !== 'string' || idToken.trim() === '') {
      throw new Error('Google no devolvió un token válido.')
    }
    this.driveAccessToken = driveAccessToken ?? null
    this.driveRefreshToken = null
    this.driveTokenExpiresAt = null
    this.driveScope = null
    clearDriveFolderCache()
    this.lastError = null
    const profile = decodeIdTokenProfile(idToken)
    this.cloudEmail = profile.email
    this.cloudDisplayName = profile.name ?? profile.email
    this.emit()
    await this.saveDriveSession()
    return { userId: this.userId }
  }

  async connectDriveWithOAuth(loginHint?: string | null): Promise<{ userId: string | null; email: string | null }> {
    if (!this.userId) throw new Error('Inicia sesión en SetForge antes de conectar Google Drive.')
    const oauth = loadGoogleOAuthConfig()
    if (!hasGoogleOAuthConfig(oauth)) {
      throw new Error('Falta configurar GOOGLE_OAUTH_CLIENT_ID para la conexión persistente de Drive.')
    }
    const tokens = await authorizeGoogleDrive({
      clientId: oauth.clientId,
      clientSecret: oauth.clientSecret,
      loginHint
    })
    this.driveAccessToken = tokens.accessToken
    this.driveRefreshToken = tokens.refreshToken ?? this.driveRefreshToken
    this.driveTokenExpiresAt = tokens.expiresAt
    this.driveScope = tokens.scope ?? 'https://www.googleapis.com/auth/drive.file'
    clearDriveFolderCache()
    this.cloudEmail = tokens.email ?? this.cloudEmail
    this.cloudDisplayName = tokens.displayName ?? tokens.email ?? this.cloudDisplayName
    this.lastError = null
    this.emit()
    await this.saveDriveSession()
    return { userId: this.userId, email: this.cloudEmail }
  }

  /** Disconnects Google Drive without touching the access session. */
  async signOut(): Promise<void> {
    this.driveAccessToken = null
    this.cloudEmail = null
    this.cloudDisplayName = null
    this.lastError = null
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

    try {
      await adapter.push(changes)
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.statusValue = 'error'
      throw error
    }

    const syncedPlaylistIds = changes
      .filter((c) => c.entity === 'playlist' && c.operation === 'upsert')
      .map((c) => c.id)
    markPlaylistsCloudSynced(syncedPlaylistIds)
    const syncedFolderIds = changes
      .filter((c) => c.entity === 'playlistFolder' && c.operation === 'upsert')
      .map((c) => c.id)
    markPlaylistFoldersCloudSynced(syncedFolderIds)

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
      this.emitProgress({ phase: 'pulling', pushed: 0, pulled: 0 })
      const changes = await this.pull()
      result.pulled = changes.length
      this.applyRemoteChanges(changes)
      if (changes.length > 0) notifyLibraryChanged('cloud-sync')
      this.backfillUnsyncedMetadata()
      this.emitProgress({ phase: 'pushing', pushed: 0, pulled: result.pulled })
      result.pushed = await this.pushPending()
      await this.uploadPendingAudio()
      this.lastSyncAt = new Date().toISOString()
      this.statusValue = 'synced'
      result.durationMs = Date.now() - startedAt
      this.emitProgress({ phase: 'done', pushed: result.pushed, pulled: result.pulled })
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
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
      lastError: this.lastError,
      autoSync: this.autoSyncInterval !== null,
      driveConnected: this.driveAccessToken !== null,
      cloudEmail: this.cloudEmail,
      cloudDisplayName: this.cloudDisplayName
    }
  }

  onStatus(listener: CloudStatusListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  onProgress(listener: (p: CloudSyncProgress) => void): () => void {
    this.progressListeners.add(listener)
    return () => {
      this.progressListeners.delete(listener)
    }
  }

  private emitProgress(progress: CloudSyncProgress): void {
    for (const listener of this.progressListeners) {
      listener(progress)
    }
  }

  private backfillUnsyncedMetadata(): void {
    const pending = getPendingOutboxKeys()
    for (const id of getUnsyncedPlaylistFolderIds()) {
      if (pending.has(`playlistFolder:${id}`)) continue
      const snapshot = getPlaylistFolderSyncSnapshot(id)
      if (snapshot) addSyncOutbox('playlistFolder', 'upsert', id, snapshot, Date.now())
    }
    for (const id of getUnsyncedPlaylistIds()) {
      if (pending.has(`playlist:${id}`)) continue
      const snapshot = getPlaylistSnapshot(id)
      if (snapshot) addSyncOutbox('playlist', 'upsert', id, snapshot, Date.now())
    }
  }

  private async uploadPendingAudio(): Promise<void> {
    const token = this.driveAccessToken
    if (!token || !this.userId) return

    let totalQueued = 0
    for (let round = 0; round < 30; round++) {
      if (this.driveAccessToken !== token) break
      let didWork = false

      // Backfill missing file hashes
      const missingHash = getTracksMissingFileHash(20)
      for (const track of missingHash) {
        try {
          const hash = await computeFileHash(track.filePath)
          setTrackFileHash(track.id, hash)
          const snapshot = getTrackSyncSnapshot(track.id)
          if (snapshot) { addSyncOutbox('track', 'upsert', track.id, snapshot, Date.now()); totalQueued++; didWork = true }
        } catch (error) {
          console.warn('[CloudSync] Hash backfill failed for track', track.id, error)
        }
      }

      // Upload compressed audio (one MP3 per track) and clean up legacy
      // originals so Drive shows a single file per track.
      const pendingCompressed = this.syncOptions.skipUploadTracks
        ? []
        : getTracksPendingCompressedUpload(20).filter((track) => {
            if (!this.syncOptions.selectiveUpload) return true
            const snap = getTrackSyncSnapshot(track.id) as any
            return Boolean(snap && (snap.analyzedAt || snap.bpm || snap.musicalKey))
          })
      if (pendingCompressed.length > 0) {
        let uploadDone = 0
        let uploadFailed = 0
        for (let i = 0; i < pendingCompressed.length; i++) {
          const track = pendingCompressed[i]
          this.emitProgress({ phase: 'uploading', pushed: 0, pulled: 0, uploadTotal: pendingCompressed.length, uploadDone, uploadFailed, currentFiles: pendingCompressed.slice(i, i + 2).map((t) => t.title) })
          const result = await uploadAudioToDrive(track.id, 'high')
          if (result.success) {
            uploadDone += 1
            totalQueued++
            didWork = true
          } else {
            uploadFailed += 1
            console.warn('[CloudSync] Compressed upload failed', track.id, result.error)
            if (/Drive expiró|Drive no está conectado/i.test(result.error ?? '')) break
          }
        }
        this.emitProgress({ phase: 'uploading', pushed: 0, pulled: 0, uploadTotal: pendingCompressed.length, uploadDone, uploadFailed, currentFiles: [] })
      }

      // Remove legacy original uploads that duplicate the compressed copy.
      const duplicates = getTracksWithDuplicateDriveFiles(20)
      for (const track of duplicates) {
        try {
          await deleteFromDrive(token, track.driveFileId)
        } catch (error) {
          if (error instanceof DriveAuthError) { const recovered = await this.recoverDriveAuth(); if (!recovered) return; continue }
          console.warn('[CloudSync] Could not delete duplicate original from Drive', track.id, error)
          continue
        }
        markTrackDriveFileId(track.id, track.driveAudioId)
        const snapshot = getTrackSyncSnapshot(track.id)
        if (snapshot) { addSyncOutbox('track', 'upsert', track.id, snapshot, Date.now()); totalQueued++; didWork = true }
      }

      // Upload artwork
      const pendingArt = getTracksPendingArtworkUpload(20)
      if (pendingArt.length > 0) this.emitProgress({ phase: 'uploading', pushed: 0, pulled: 0, uploadTotal: pendingArt.length, uploadDone: 0, uploadFailed: 0, currentFiles: pendingArt.slice(0, 2).map((t) => `Art: ${t.title}`) })
      for (let i = 0; i < pendingArt.length; i++) {
        const track = pendingArt[i]
        this.emitProgress({ phase: 'uploading', pushed: 0, pulled: 0, uploadTotal: pendingArt.length, uploadDone: i, uploadFailed: 0, currentFiles: [`Art: ${track.title}`] })
        try {
          let artPath = track.artworkPath
          if (artPath && !artPath.startsWith('/')) artPath = join(getArtworkDir(), artPath)
          if (!artPath || !existsSync(artPath)) continue
          const ext = artPath.includes('.') ? `.${artPath.split('.').pop()}` : '.jpg'
          const name = `${track.fileHash ?? track.id}-art${ext}`
          const uploaded = await uploadToDrive(
            token,
            artPath,
            name,
            await getSetforgeFolderId(token, 'Artwork')
          )
          markTrackDriveArtworkId(track.id, uploaded.id)
          const snapshot = getTrackSyncSnapshot(track.id)
          if (snapshot) { addSyncOutbox('track', 'upsert', track.id, snapshot, Date.now()); totalQueued++; didWork = true }
        } catch (error) {
          if (error instanceof DriveAuthError) { const recovered = await this.recoverDriveAuth(); if (!recovered) return; continue }
          console.warn('[CloudSync] Artwork upload failed for track', track.id, error)
        }
      }

      // Upload waveform
      const pendingWf = getTracksPendingWaveformUpload(20)
      if (pendingWf.length > 0) this.emitProgress({ phase: 'uploading', pushed: 0, pulled: 0, uploadTotal: pendingWf.length, uploadDone: 0, uploadFailed: 0, currentFiles: pendingWf.slice(0, 2).map((t) => `Waveform: ${t.title}`) })
      for (let i = 0; i < pendingWf.length; i++) {
        const track = pendingWf[i]
        this.emitProgress({ phase: 'uploading', pushed: 0, pulled: 0, uploadTotal: pendingWf.length, uploadDone: i, uploadFailed: 0, currentFiles: [`Waveform: ${track.title}`] })
        try {
          const wfDir = join(getSetforgeBaseDir(), 'Waveforms')
          mkdirSync(wfDir, { recursive: true })
          const wfPath = join(wfDir, `${track.fileHash ?? track.id}.json`)
          writeFileSync(wfPath, track.waveform, 'utf8')
          const uploaded = await uploadToDrive(
            token,
            wfPath,
            `${track.fileHash ?? track.id}-waveform.json`,
            await getSetforgeFolderId(token, 'Waveforms')
          )
          markTrackDriveWaveformId(track.id, uploaded.id)
          const snapshot = getTrackSyncSnapshot(track.id)
          if (snapshot) { addSyncOutbox('track', 'upsert', track.id, snapshot, Date.now()); totalQueued++; didWork = true }
        } catch (error) {
          if (error instanceof DriveAuthError) { const recovered = await this.recoverDriveAuth(); if (!recovered) return; continue }
          console.warn('[CloudSync] Waveform upload failed for track', track.id, error)
        }
      }

      // Download artwork
      const artDl = getTracksPendingArtworkDownload(20)
      let artworkDownloaded = 0
      for (const track of artDl) {
        try {
          const artDir = join(getSetforgeBaseDir(), 'Artwork')
          mkdirSync(artDir, { recursive: true })
          // Si ya existe el archivo local referenciado, no volver a descargar.
          if (track.artworkPath && !track.artworkPath.includes('/') && !track.artworkPath.includes(':')) {
            const existing = join(artDir, track.artworkPath)
            if (existsSync(existing)) continue
          }
          for (const name of readdirSync(artDir)) {
            if (name.startsWith(`${track.id}.`)) {
              try { rmSync(join(artDir, name), { force: true }) } catch { /* ignore */ }
            }
          }
          const filename = `${track.id}.jpg`
          const dest = join(artDir, filename)
          await downloadFromDrive(token, track.driveArtworkId, dest)
          setTrackArtworkPath(track.id, filename)
          artworkDownloaded++
          didWork = true
        } catch (error) {
          if (error instanceof DriveAuthError) { const recovered = await this.recoverDriveAuth(); if (!recovered) return; continue }
          console.warn('[CloudSync] Artwork download failed for track', track.id, error)
        }
      }
      if (artworkDownloaded > 0) notifyLibraryChanged('artwork')

      // Download waveform
      const wfDl = getTracksPendingWaveformDownload(20)
      let waveformDownloaded = 0
      for (const track of wfDl) {
        try {
          const wfDir = join(getSetforgeBaseDir(), 'Waveforms')
          mkdirSync(wfDir, { recursive: true })
          const dest = join(wfDir, `${track.id}.json`)
          await downloadFromDrive(token, track.driveWaveformId, dest)
          const wf = await import('node:fs/promises').then(fs => fs.readFile(dest, 'utf8'))
          setTrackWaveform(track.id, wf)
          waveformDownloaded++
          didWork = true
        } catch (error) {
          if (error instanceof DriveAuthError) { const recovered = await this.recoverDriveAuth(); if (!recovered) return; continue }
          console.warn('[CloudSync] Waveform download failed for track', track.id, error)
        }
      }
      if (waveformDownloaded > 0) notifyLibraryChanged('waveform')

      if (!didWork) break
      if (totalQueued > 0) await this.pushPending()
    }

    if (totalQueued > 0) await this.pushPending()
  }

  private applyRemoteChanges(changes: SyncChange[]): void {
    const deviceId = getDeviceId()
    const pendingKeys = getPendingOutboxKeys()
    const ordered = [...changes].sort((a, b) => {
      const rank = (entity: SyncChange['entity']): number => {
        if (entity === 'playlistFolder') return 0
        if (entity === 'track') return 1
        if (entity === 'playlist') return 2
        if (entity === 'cuePoint') return 3
        return 9
      }
      return rank(a.entity) - rank(b.entity)
    })

    for (const change of ordered) {
      if (change.deviceId === deviceId) continue
      if (pendingKeys.has(`${change.entity}:${change.id}`)) continue
      try {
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
        } else if (change.entity === 'track') {
          if (change.operation === 'delete') {
            deleteTrack(change.id)
          } else if (change.data) {
            applyRemoteTrack(change.data as TrackSyncSnapshot)
          }
        } else if (change.entity === 'playlistFolder') {
          if (change.operation === 'delete') {
            deletePlaylistFolder(change.id)
          } else if (change.data) {
            applyRemotePlaylistFolder(change.data as PlaylistFolderSyncSnapshot)
          }
        }
      } catch (error) {
        console.warn('[CloudSync] Failed to apply remote change', change.entity, change.id, error)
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

function notifyLibraryChanged(reason: string): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('library:library-changed', reason)
  }
}

// Evita que la importación y el sync automático suban la misma pista a la vez.
const audioUploadsInFlight = new Set<string>()

/**
 * Sube una versión ligera del audio de una pista a Google Drive.
 *
 * Convierte el archivo original a MP3 usando FFmpeg y sube el resultado.
 * Esto permite acceder a la biblioteca desde cualquier dispositivo con Drive.
 *
 * @param trackId ID de la pista en la base de datos local
 * @param quality Calidad del archivo subido: 'low' (128kbps), 'medium' (192kbps), 'high' (320kbps)
 * @returns Objeto con éxito y el driveFileId, o error
 */
export async function uploadAudioToDrive(
  trackId: string,
  quality: 'low' | 'medium' | 'high' = 'high',
  db?: DatabaseSync
): Promise<{ success: boolean; driveFileId?: string; error?: string }> {
  const database = db ?? getDb()
  const track = database
    .prepare('SELECT id, title, file_path, drive_file_id FROM tracks WHERE id = ?')
    .get(trackId) as
    | { id: string; title: string | null; file_path: string | null; drive_file_id: string | null }
    | undefined

  if (!track || !track.file_path) {
    return { success: false, error: 'Track no encontrado o sin filePath' }
  }
  if (!existsSync(track.file_path)) {
    return { success: false, error: 'El archivo de audio ya no existe en disco' }
  }

  const token = await cloudSync.getValidDriveAccessToken()
  if (!token) {
    return { success: false, error: 'Google Drive no está conectado' }
  }
  if (audioUploadsInFlight.has(trackId)) {
    // La importación y el sync automático pueden coincidir con la misma pista.
    // Esperamos a que la otra subida termine y reutilizamos su resultado.
    for (let i = 0; i < 120 && audioUploadsInFlight.has(trackId); i++) {
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    const row = database
      .prepare('SELECT drive_audio_id FROM tracks WHERE id = ?')
      .get(trackId) as { drive_audio_id: string | null } | undefined
    if (row?.drive_audio_id) {
      return { success: true, driveFileId: row.drive_audio_id }
    }
    return { success: false, error: 'La subida simultánea no terminó; se reintentará en el próximo sync.' }
  }
  audioUploadsInFlight.add(trackId)

  // Determinar bitrate según calidad
  const bitrateMap: Record<typeof quality, string> = {
    low: '128k',
    medium: '192k',
    high: '320k'
  }

  const outputFile = join(app.getPath('temp'), `setforge-drive-${trackId}-${Date.now()}.mp3`)

  try {
    // 1) Convertir con FFmpeg usando el binario ya empaquetado
    const { execFileSync } = await import('node:child_process')
    const ffmpegPath = resolveFfmpegPath()

    execFileSync(
      ffmpegPath,
      ['-i', track.file_path, '-vn', '-ab', bitrateMap[quality], '-ar', '44100', '-y', outputFile],
      { stdio: 'pipe' }
    )

    // 2) Subir a Google Drive dentro de SETFORGE/Music (visible en el Drive del usuario)
    const safeTitle =
      (track.title ?? basename(track.file_path))
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120) || 'track'
    const driveFileName = `${safeTitle} [${trackId.slice(0, 6)}] (${bitrateMap[quality]}).mp3`

    const parentId = await getSetforgeFolderId(token, 'Music')
    const uploaded = await uploadToDrive(token, outputFile, driveFileName, parentId)

    // 3) Eliminar la copia original (sin comprimir) si existía, para no
    //    duplicar la pista en Drive. La versión comprimida es la oficial.
    let primaryFileId = uploaded.id
    if (track.drive_file_id && track.drive_file_id !== uploaded.id) {
      try {
        await deleteFromDrive(token, track.drive_file_id)
      } catch (error) {
        // Si no se pudo borrar, conservamos el ID viejo para que el sync
        // vuelva a intentar la limpieza (no dejamos archivos huérfanos).
        console.warn('[cloud] No se pudo borrar la copia original duplicada', error)
        primaryFileId = track.drive_file_id
      }
    }

    // 4) Guardar IDs y calidad en la BD local. drive_file_id apunta a la copia
    //    comprimida para que "Descargar local" siga funcionando en otros equipos.
    database
      .prepare(
        'UPDATE tracks SET drive_audio_quality = ?, drive_audio_id = ?, drive_file_id = ?, updated_at = ? WHERE id = ?'
      )
      .run(quality, uploaded.id, primaryFileId, new Date().toISOString(), trackId)

    const snapshot = getTrackSyncSnapshot(trackId)
    if (snapshot) addSyncOutbox('track', 'upsert', trackId, snapshot, Date.now())

    return { success: true, driveFileId: uploaded.id }
  } catch (error) {
    if (error instanceof DriveAuthError) {
      await cloudSync.recoverDriveAuth()
      return { success: false, error: 'La sesión de Google Drive expiró. Vuelve a conectar Drive.' }
    }
    console.error('[cloud] Error subiendo audio a Drive', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'error desconocido'
    }
  } finally {
    audioUploadsInFlight.delete(trackId)
    // 5) Limpiar archivo temporal
    try {
      rmSync(outputFile, { force: true })
    } catch {
      // Ignorar errores de limpieza.
    }
  }
}
