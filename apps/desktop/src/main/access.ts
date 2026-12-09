import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, safeStorage } from 'electron'
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app'
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  inMemoryPersistence,
  initializeAuth,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  updateProfile,
  type Auth,
  type Persistence,
  type User
} from 'firebase/auth'
import type { FirebaseSyncConfig } from '@setforge/sync'
import type { AccessStatus } from '../shared/ipc'

const ACCESS_APP_NAME = 'setforge-access'
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MIN_PASSWORD_LENGTH = 6
const SESSION_FILE = 'access-session.bin'

const EMPTY_STATUS: AccessStatus = {
  signedIn: false,
  userId: null,
  email: null,
  displayName: null,
  provider: null,
  hasPassword: false
}

/**
 * Firebase error codes translated to short, actionable Spanish messages.
 * Anything not listed falls back to a generic message; the original error is
 * still written to the console for debugging.
 */
const AUTH_ERRORS: Record<string, string> = {
  'auth/invalid-credential': 'Correo o contraseña incorrectos.',
  'auth/invalid-login-credentials': 'Correo o contraseña incorrectos.',
  'auth/wrong-password': 'Correo o contraseña incorrectos.',
  'auth/user-not-found': 'Correo o contraseña incorrectos.',
  'auth/missing-password': 'Escribe tu contraseña.',
  'auth/missing-email': 'Escribe tu correo electrónico.',
  'auth/invalid-email': 'Escribe un correo electrónico válido.',
  'auth/weak-password': `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`,
  'auth/email-already-in-use': 'Ya existe una cuenta con ese correo. Inicia sesión.',
  'auth/too-many-requests': 'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
  'auth/network-request-failed': 'Sin conexión. Revisa tu red e inténtalo de nuevo.',
  'auth/requires-recent-login':
    'Por seguridad, vuelve a iniciar sesión antes de completar esta operación.',
  'auth/operation-not-allowed': 'Ese método de acceso no está habilitado en Firebase.',
  'auth/user-disabled': 'Esta cuenta está deshabilitada.',
  'auth/account-exists-with-different-credential':
    'Ese correo ya usa otro método de acceso. Entra con ese método.',
  'auth/popup-blocked': 'El sistema bloqueó la ventana de Google.',
  'auth/popup-closed-by-user': 'Se cerró la ventana de Google.',
  'auth/cancelled-popup-request': 'Se cerró la ventana de Google.',
  'auth/internal-error': 'Firebase devolvió un error interno. Inténtalo de nuevo.'
}

function friendlyAuthError(error: unknown): Error {
  const code = (error as { code?: string } | null)?.code ?? ''
  const message = AUTH_ERRORS[code]
  if (message) return new Error(message)
  console.error('[Access] Firebase Auth error:', error)
  return new Error('No se pudo completar la operación. Inténtalo de nuevo.')
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

function validateEmail(email: string): string {
  const normalized = normalizeEmail(email)
  if (!EMAIL_PATTERN.test(normalized)) {
    throw new Error('Escribe un correo electrónico válido.')
  }
  return normalized
}

function validatePassword(password: string): string {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`)
  }
  return password
}

type StoredBlob = Record<string, unknown>

/**
 * Firebase Auth persistence backed by an encrypted file in Electron's
 * `userData` directory.
 *
 * Firebase Auth keeps the refresh token in the persistence layer it is given.
 * In a browser that is IndexedDB; in the Electron main process there is no
 * browser storage, so we store the serialized user with `safeStorage` (the OS
 * keyring on macOS/Windows, libsecret/kwallet on Linux). The file never
 * contains a plaintext password: only the SDK session blob (refresh token).
 */
class EncryptedSessionPersistence implements Persistence {
  readonly type = 'LOCAL' as const
  private cache: StoredBlob | null = null
  private available: boolean | null = null
  private readonly filePath: string

  constructor() {
    this.filePath = join(app.getPath('userData'), SESSION_FILE)
  }

  private async read(): Promise<StoredBlob> {
    if (this.cache) return this.cache
    try {
      if (!existsSync(this.filePath) || this.available === false) {
        this.cache = {}
        return this.cache
      }
      const encrypted = readFileSync(this.filePath)
      let decrypted = await safeStorage.decryptStringAsync(encrypted)
      if (decrypted.shouldReEncrypt) {
        // The OS key was rotated; decrypt again with the new key and persist it.
        decrypted = await safeStorage.decryptStringAsync(encrypted)
      }
      const parsed: unknown = JSON.parse(decrypted.result)
      this.cache =
        typeof parsed === 'object' && parsed !== null ? (parsed as StoredBlob) : {}
    } catch (error) {
      console.warn('[Access] No se pudo leer la sesión guardada:', error)
      this.cache = {}
    }
    return this.cache
  }

  private async write(data: StoredBlob): Promise<void> {
    try {
      if (Object.keys(data).length === 0) {
        if (existsSync(this.filePath)) unlinkSync(this.filePath)
        return
      }
      if (this.available === false) return
      mkdirSync(dirname(this.filePath), { recursive: true })
      const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(data))
      writeFileSync(this.filePath, encrypted)
    } catch (error) {
      console.warn('[Access] No se pudo guardar la sesión:', error)
    }
  }

  async _isAvailable(): Promise<boolean> {
    if (this.available === null) {
      this.available = await safeStorage.isAsyncEncryptionAvailable().catch(() => false)
    }
    return this.available
  }

  async _set(key: string, value: unknown): Promise<void> {
    const data = await this.read()
    data[key] = value
    await this.write(data)
  }

  async _get<T>(key: string): Promise<T | null> {
    const data = await this.read()
    return (data[key] as T | undefined) ?? null
  }

  async _remove(key: string): Promise<void> {
    const data = await this.read()
    delete data[key]
    await this.write(data)
  }

  _addListener(_key: string, _listener: () => void): void {
    // A single renderer owns the session; cross-window sync is not needed.
  }

  _removeListener(_key: string, _listener: () => void): void {
    // See _addListener.
  }
}

function providerOf(user: User): 'password' | 'google' {
  const providers = user.providerData.map((item) => item.providerId)
  return providers.includes('google.com') ? 'google' : 'password'
}

function statusOf(user: User | null): AccessStatus {
  if (!user) return { ...EMPTY_STATUS }
  const providers = user.providerData.map((item) => item.providerId)
  return {
    signedIn: true,
    userId: user.uid,
    email: user.email,
    displayName: user.displayName ?? null,
    provider: providerOf(user),
    hasPassword: providers.includes('password')
  }
}

/**
 * Access identity backed by Firebase Authentication.
 *
 * Firebase owns the credentials, password hashing, password reset emails and
 * session revocation, so the same account works on every device. SetForge only
 * persists the resulting session (encrypted) and exposes a small API to the
 * renderer.
 *
 * The Google Drive connection is deliberately separate: it lives in
 * `cloudSync` and may use a different Google account than the access identity.
 */
class AccessAccountService {
  private app: FirebaseApp | null = null
  private authInstance: Auth | null = null
  private initialized = false

  /** The shared Auth instance, used by cloud sync so both see the same UID. */
  get auth(): Auth | null {
    return this.authInstance
  }

  get configured(): boolean {
    return this.authInstance !== null
  }

  async init(config: FirebaseSyncConfig): Promise<void> {
    if (this.initialized) return
    this.initialized = true
    if (!config.apiKey || !config.projectId || !config.appId) {
      console.warn('[Access] Firebase no está configurado; el acceso no estará disponible.')
      return
    }

    this.app =
      getApps().find((existing) => existing.name === ACCESS_APP_NAME) ??
      initializeApp(
        {
          apiKey: config.apiKey,
          authDomain: config.authDomain,
          projectId: config.projectId,
          appId: config.appId
        },
        ACCESS_APP_NAME
      )

    try {
      this.authInstance = initializeAuth(this.app, {
        // The encrypted file is preferred; if the OS keyring is unavailable
        // the SDK falls back to memory so the app still works (login per boot).
        // Firebase instantiates these entries itself, so it needs the classes.
        persistence: [
          EncryptedSessionPersistence as unknown as Persistence,
          inMemoryPersistence
        ]
      })
    } catch (error) {
      // `initializeAuth` throws if an Auth instance already exists.
      console.warn('[Access] Reutilizando instancia de Firebase Auth:', error)
      this.authInstance = getAuth(this.app)
    }

    if (process.platform === 'linux') {
      const backend = safeStorage.getSelectedStorageBackend?.()
      if (backend === 'basic_text') {
        console.warn(
          '[Access] El llavero del sistema no está disponible; la sesión se guardará con cifrado básico.'
        )
      }
    }

    await this.authInstance.authStateReady()
  }

  private requireAuth(): Auth {
    if (!this.authInstance) {
      throw new Error(
        'Falta la configuración de Firebase en este equipo. Revisa apps/desktop/.env.'
      )
    }
    return this.authInstance
  }

  private requireUser(): User {
    const user = this.requireAuth().currentUser
    if (!user) throw new Error('No hay una sesión activa.')
    return user
  }

  status(): AccessStatus {
    return statusOf(this.authInstance?.currentUser ?? null)
  }

  async login(email: string, password: string): Promise<AccessStatus> {
    const auth = this.requireAuth()
    const normalized = validateEmail(email)
    if (!password) throw new Error('Escribe tu contraseña.')
    try {
      await signInWithEmailAndPassword(auth, normalized, password)
    } catch (error) {
      throw friendlyAuthError(error)
    }
    return this.status()
  }

  async register(input: {
    name?: string
    email: string
    password: string
  }): Promise<AccessStatus> {
    const auth = this.requireAuth()
    const email = validateEmail(input.email)
    const password = validatePassword(input.password)
    const displayName =
      typeof input.name === 'string' && input.name.trim() !== ''
        ? input.name.trim()
        : email.split('@')[0]
    try {
      const credential = await createUserWithEmailAndPassword(auth, email, password)
      await updateProfile(credential.user, { displayName }).catch(() => undefined)
      await credential.user.reload()
    } catch (error) {
      throw friendlyAuthError(error)
    }
    return this.status()
  }

  async loginWithGoogle(input: { idToken: string }): Promise<AccessStatus> {
    const auth = this.requireAuth()
    if (typeof input?.idToken !== 'string' || input.idToken.trim() === '') {
      throw new Error('Google no devolvió un token de identidad.')
    }
    try {
      await signInWithCredential(auth, GoogleAuthProvider.credential(input.idToken))
    } catch (error) {
      throw friendlyAuthError(error)
    }
    return this.status()
  }

  /** Sends a real password reset email through Firebase Auth. */
  async resetPassword(email: string): Promise<{ ok: boolean }> {
    const auth = this.requireAuth()
    const normalized = validateEmail(email)
    try {
      await sendPasswordResetEmail(auth, normalized)
    } catch (error) {
      // Avoid leaking whether the email exists (email enumeration protection).
      const code = (error as { code?: string } | null)?.code
      if (code !== 'auth/user-not-found') throw friendlyAuthError(error)
    }
    return { ok: true }
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<AccessStatus> {
    const user = this.requireUser()
    if (!user.email || !statusOf(user).hasPassword) {
      throw new Error(
        'Esta cuenta entra con Google. Cambia la contraseña desde tu cuenta de Google.'
      )
    }
    if (!currentPassword) throw new Error('Escribe tu contraseña actual.')
    const password = validatePassword(newPassword)
    try {
      await reauthenticateWithCredential(
        user,
        EmailAuthProvider.credential(user.email, currentPassword)
      )
      await updatePassword(user, password)
    } catch (error) {
      throw friendlyAuthError(error)
    }
    return this.status()
  }

  async signOut(): Promise<AccessStatus> {
    if (!this.authInstance) return this.status()
    try {
      await signOut(this.authInstance)
    } catch (error) {
      throw friendlyAuthError(error)
    }
    return this.status()
  }

  async deleteAccount(): Promise<AccessStatus> {
    const user = this.requireUser()
    try {
      await deleteUser(user)
    } catch (error) {
      throw friendlyAuthError(error)
    }
    return this.status()
  }
}

export const accessAccounts = new AccessAccountService()
