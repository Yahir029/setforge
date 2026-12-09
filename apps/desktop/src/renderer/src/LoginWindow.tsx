import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { FirebaseSyncConfig } from '@setforge/sync'
import { APP_NAME } from '@setforge/core'

type AuthView = 'menu' | 'login' | 'reset' | 'join'

function readableError(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback
  return (
    error.message
      .replace(/^Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^Error:\s*/i, '')
      .trim() || fallback
  )
}

/**
 * Google sign-in runs in the renderer (it needs a real browser window), but it
 * only returns an ID token: the main process validates it against Firebase, so
 * the access session stays in one place.
 */
async function requestGoogleIdToken(config: FirebaseSyncConfig): Promise<string> {
  const [{ getApps, initializeApp }, { getAuth, GoogleAuthProvider, signInWithPopup, signOut }] =
    await Promise.all([import('firebase/app'), import('firebase/auth')])
  const app =
    getApps().find((existing) => existing.name === 'setforge-access-popup') ??
    initializeApp(config, 'setforge-access-popup')
  const auth = getAuth(app)
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  const result = await signInWithPopup(auth, provider)
  const credential = GoogleAuthProvider.credentialFromResult(result)
  // The popup session is disposable; the main process owns the real session.
  await signOut(auth).catch(() => undefined)
  if (!credential?.idToken) {
    throw new Error('Google no devolvió un token de identidad.')
  }
  return credential.idToken
}

export default function LoginWindow(): ReactNode {
  const [view, setView] = useState<AuthView>('menu')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [resetSent, setResetSent] = useState(false)
  const [configMissing, setConfigMissing] = useState(false)

  useEffect(() => {
    void window.api.cloud
      .config()
      .then((config) => setConfigMissing(!config?.apiKey))
      .catch(() => setConfigMissing(true))
  }, [])

  const openView = (next: AuthView): void => {
    setView(next)
    setError(null)
    setResetSent(false)
    setPassword('')
    setConfirm('')
    if (next === 'login' || next === 'join') {
      setEmail('')
      setName('')
    }
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setError(null)
    const normalizedEmail = email.trim()
    if (!normalizedEmail) {
      setError('Escribe tu correo electrónico.')
      return
    }
    if (view === 'reset') {
      setBusy(true)
      try {
        await window.api.access.resetPassword(normalizedEmail)
        setResetSent(true)
      } catch (caught) {
        setError(readableError(caught, 'No se pudo enviar el correo de restablecimiento.'))
      } finally {
        setBusy(false)
      }
      return
    }
    if (view === 'join') {
      if (password.length < 6) {
        setError('La contraseña debe tener al menos 6 caracteres.')
        return
      }
      if (password !== confirm) {
        setError('Las contraseñas no coinciden.')
        return
      }
    }
    if (password.length === 0) {
      setError('Escribe tu contraseña.')
      return
    }
    setBusy(true)
    try {
      if (view === 'login') {
        await window.api.access.login(normalizedEmail, password)
      } else {
        await window.api.access.register({
          name: name.trim(),
          email: normalizedEmail,
          password
        })
      }
      // The main process opens SetForge and closes this window.
    } catch (caught) {
      setError(readableError(caught, 'No se pudo completar la operación.'))
      setBusy(false)
    }
  }

  const continueWithGoogle = async (): Promise<void> => {
    setError(null)
    setBusy(true)
    try {
      const config = await window.api.cloud.config()
      if (!config?.apiKey) {
        throw new Error('Configura Firebase en apps/desktop/.env antes de usar Google.')
      }
      const idToken = await requestGoogleIdToken(config)
      await window.api.access.loginWithGoogle({ idToken })
      // The main process opens SetForge and closes this window.
    } catch (caught) {
      const code = (caught as { code?: string } | null)?.code
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setBusy(false)
        return
      }
      setError(readableError(caught, 'No se pudo iniciar sesión con Google.'))
      setBusy(false)
    }
  }

  return (
    <div className="login-window">
      <div className="login-window-inner">
        <div className="account-auth-panel account-auth-panel--window">
          <div className="account-auth-head">
            <span className="account-auth-symbol">SF</span>
            <span className="account-auth-eyebrow">{APP_NAME} · CUENTA DE ACCESO</span>
          </div>

          {configMissing ? (
            <p className="account-auth-error">
              Falta la configuración de Firebase. Añade las claves MAIN_VITE_FIREBASE_* en
              apps/desktop/.env y vuelve a abrir la app.
            </p>
          ) : null}

          {view === 'menu' ? (
            <>
              <h3 className="account-auth-title">Tu sesión</h3>
              <p className="account-auth-copy">
                Inicia sesión para entrar a SetForge. La cuenta de acceso identifica quién usa la
                app; la nube se conecta después, desde Ajustes › Cuenta.
              </p>
              <div className="account-auth-menu">
                <button
                  type="button"
                  className="account-auth-option is-primary"
                  onClick={() => openView('login')}
                >
                  <span>
                    <strong>LOGIN</strong>
                    <small>Entrar con correo y contraseña</small>
                  </span>
                  <em>→</em>
                </button>
                <button type="button" className="account-auth-option" onClick={() => openView('reset')}>
                  <span>
                    <strong>NEW PASSWORD</strong>
                    <small>Recibir un enlace por correo</small>
                  </span>
                  <em>→</em>
                </button>
                <button type="button" className="account-auth-option" onClick={() => openView('join')}>
                  <span>
                    <strong>JOIN</strong>
                    <small>Crear una cuenta nueva</small>
                  </span>
                  <em>→</em>
                </button>
              </div>

              <div className="account-auth-divider">
                <span>o continúa con</span>
              </div>

              <button
                type="button"
                className="account-auth-google"
                onClick={() => void continueWithGoogle()}
                disabled={busy || configMissing}
              >
                <span className="account-auth-google-icon">G</span>
                {busy ? 'Conectando con Google…' : 'Continuar con Google'}
              </button>

              {error ? <p className="account-auth-error">{error}</p> : null}
              <p className="account-auth-foot">
                La cuenta funciona en cualquier dispositivo. La cuenta de Google Drive se conecta
                después y puede ser la misma cuenta de Google.
              </p>
            </>
          ) : view === 'reset' && resetSent ? (
            <>
              <button type="button" className="account-auth-back" onClick={() => openView('login')}>
                ← Volver
              </button>
              <h3 className="account-auth-title">Revisa tu correo</h3>
              <p className="account-auth-copy">
                Si existe una cuenta con <strong>{email.trim()}</strong>, recibirás un enlace para
                crear una contraseña nueva. El enlace caduca en una hora.
              </p>
              <button
                className="btn btn-primary account-auth-submit"
                type="button"
                onClick={() => openView('login')}
              >
                VOLVER A INICIAR SESIÓN
              </button>
            </>
          ) : (
            <form className="account-auth-form" onSubmit={(event) => void submit(event)}>
              <button type="button" className="account-auth-back" onClick={() => openView('menu')}>
                ← Volver
              </button>
              <h3 className="account-auth-title">
                {view === 'login'
                  ? 'Iniciar sesión'
                  : view === 'join'
                    ? 'Crear cuenta'
                    : 'Restablecer contraseña'}
              </h3>
              <p className="account-auth-copy">
                {view === 'login'
                  ? 'Introduce el correo y la contraseña de tu cuenta de acceso.'
                  : view === 'join'
                    ? 'Crea la cuenta con la que entrarás a SetForge en cualquier equipo.'
                    : 'Escribe tu correo y te enviaremos un enlace para crear una contraseña nueva.'}
              </p>

              {view === 'join' ? (
                <label className="account-auth-field">
                  <span>Nombre</span>
                  <input
                    type="text"
                    value={name}
                    autoFocus
                    placeholder="Tu nombre de DJ"
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
              ) : null}

              <label className="account-auth-field">
                <span>Correo electrónico</span>
                <input
                  type="email"
                  value={email}
                  autoFocus={view !== 'join'}
                  autoComplete="email"
                  placeholder="tu@correo.com"
                  onChange={(event) => setEmail(event.target.value)}
                />
              </label>

              {view !== 'reset' ? (
                <label className="account-auth-field">
                  <span>Contraseña</span>
                  <input
                    type="password"
                    value={password}
                    autoComplete={view === 'login' ? 'current-password' : 'new-password'}
                    placeholder="Mínimo 6 caracteres"
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </label>
              ) : null}

              {view === 'join' ? (
                <label className="account-auth-field">
                  <span>Confirmar contraseña</span>
                  <input
                    type="password"
                    value={confirm}
                    autoComplete="new-password"
                    placeholder="Repite la contraseña"
                    onChange={(event) => setConfirm(event.target.value)}
                  />
                </label>
              ) : null}

              {error ? <p className="account-auth-error">{error}</p> : null}

              <button className="btn btn-primary account-auth-submit" type="submit" disabled={busy}>
                {busy
                  ? 'Procesando…'
                  : view === 'login'
                    ? 'ENTRAR'
                    : view === 'join'
                      ? 'CREAR CUENTA'
                      : 'ENVIAR ENLACE'}
              </button>

              {view !== 'reset' ? (
                <button
                  type="button"
                  className="account-auth-google is-inline"
                  onClick={() => void continueWithGoogle()}
                  disabled={busy || configMissing}
                >
                  <span className="account-auth-google-icon">G</span>
                  Continuar con Google
                </button>
              ) : null}
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
