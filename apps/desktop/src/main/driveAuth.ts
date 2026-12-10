import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { BrowserWindow } from 'electron'

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
const CALLBACK_PATH = '/oauth2callback'

export interface GoogleDriveTokens {
  accessToken: string
  refreshToken: string | null
  expiresAt: number
  email: string | null
  displayName: string | null
  scope?: string | null
}

interface TokenResponse {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  id_token?: string
  scope?: string
  token_type?: string
  error?: string
  error_description?: string
}

function base64url(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function makePkce(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(32))
  const challenge = base64url(createHash('sha256').update(verifier).digest())
  return { verifier, challenge }
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  try {
    const payload = token.split('.')[1]
    if (!payload) return {}
    const json = Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    return JSON.parse(json) as Record<string, unknown>
  } catch {
    return {}
  }
}

async function exchangeCode(params: {
  code: string
  clientId: string
  clientSecret: string
  redirectUri: string
  verifier: string
}): Promise<TokenResponse> {
  const makeBody = (includeVerifier: boolean): URLSearchParams => {
    const body = new URLSearchParams({
      code: params.code,
      client_id: params.clientId,
      redirect_uri: params.redirectUri,
      grant_type: 'authorization_code'
    })
    if (includeVerifier) body.set('code_verifier', params.verifier)
    if (params.clientSecret) body.set('client_secret', params.clientSecret)
    return body
  }

  const send = async (includeVerifier: boolean): Promise<{ res: Response; data: TokenResponse }> => {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: makeBody(includeVerifier)
    })
    const data = (await res.json()) as TokenResponse
    return { res, data }
  }

  // Web application clients can reject code_verifier; Desktop clients need it.
  let { res, data } = await send(true)
  if ((!res.ok || data.error) && /verifier/i.test(data.error_description || data.error || '')) {
    ;({ res, data } = await send(false))
  }
  if (!res.ok || data.error) {
    const info = { status: res.status, error: data.error, error_description: data.error_description, redirectUri: params.redirectUri, hasClientSecret: Boolean(params.clientSecret), clientIdPrefix: params.clientId.slice(0, 12) }
    console.error('[DriveAuth] Token exchange failed:', info)
    const detail = data.error_description || data.error || `HTTP ${res.status}`
    throw new Error(`Google OAuth: ${detail} (${data.error ?? 'no_error_code'}, redirect=${params.redirectUri})`)
  }
  return data
}

export async function refreshGoogleAccessToken(params: {
  refreshToken: string
  clientId: string
  clientSecret: string
}): Promise<{ accessToken: string; expiresAt: number; idToken?: string }> {
  const body = new URLSearchParams({
    refresh_token: params.refreshToken,
    client_id: params.clientId,
    grant_type: 'refresh_token'
  })
  if (params.clientSecret) body.set('client_secret', params.clientSecret)

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  })
  const data = (await res.json()) as TokenResponse
  if (!res.ok || data.error || !data.access_token) {
    throw new Error(data.error_description || data.error || 'No se pudo refrescar el token de Google Drive.')
  }
  return {
    accessToken: data.access_token,
    expiresAt: Date.now() + Math.max(30, (data.expires_in ?? 3600) - 60) * 1000,
    idToken: data.id_token
  }
}

function htmlPage(title: string, message: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
  <style>body{font-family:system-ui;background:#0f1115;color:#f6f7fb;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
  .card{padding:28px 32px;border:1px solid #2a2f3a;border-radius:14px;background:#151922;max-width:420px;text-align:center}
  h1{font-size:18px;margin:0 0 8px}p{margin:0;color:#a7afbf;line-height:1.5}</style></head>
  <body><div class="card"><h1>${title}</h1><p>${message}</p></div></body></html>`
}

export async function authorizeGoogleDrive(params: {
  clientId: string
  clientSecret: string
  loginHint?: string | null
}): Promise<GoogleDriveTokens> {
  const { verifier, challenge } = makePkce()
  const state = base64url(randomBytes(16))

  return await new Promise<GoogleDriveTokens>((resolve, reject) => {
    let settled = false
    let authWindow: BrowserWindow | null = null

    const finish = (err: Error | null, value?: GoogleDriveTokens): void => {
      if (settled) return
      settled = true
      try { server.close() } catch { /* ignore */ }
      if (authWindow && !authWindow.isDestroyed()) {
        authWindow.close()
      }
      if (err) reject(err)
      else resolve(value as GoogleDriveTokens)
    }

    const server = createServer()
    const FIXED_PORT = 45819
    const startListening = (port: number): void => {
      server.listen(port, '127.0.0.1')
    }
    server.once('listening', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        finish(new Error('No se pudo iniciar el servidor local de OAuth.'))
        return
      }
      const redirectUri = `http://127.0.0.1:${address.port}${CALLBACK_PATH}`
      const authUrl = new URL(AUTH_URL)
      authUrl.searchParams.set('client_id', params.clientId)
      authUrl.searchParams.set('redirect_uri', redirectUri)
      authUrl.searchParams.set('response_type', 'code')
      authUrl.searchParams.set('scope', `openid email profile ${DRIVE_SCOPE}`)
      authUrl.searchParams.set('access_type', 'offline')
      authUrl.searchParams.set('prompt', 'select_account consent')
      authUrl.searchParams.set('include_granted_scopes', 'true')
      authUrl.searchParams.set('state', state)
      authUrl.searchParams.set('code_challenge', challenge)
      authUrl.searchParams.set('code_challenge_method', 'S256')
      if (params.loginHint) authUrl.searchParams.set('login_hint', params.loginHint)

      // Recreate server handler with correct redirectUri captured.
      server.removeAllListeners('request')
      server.on('request', (req: IncomingMessage, res: ServerResponse) => {
        void (async () => {
          const url = new URL(req.url ?? '/', 'http://127.0.0.1')
          if (url.pathname !== CALLBACK_PATH) {
            res.statusCode = 404
            res.end('Not found')
            return
          }
          const error = url.searchParams.get('error')
          if (error) {
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.end(htmlPage('No se pudo conectar', error === 'access_denied' ? 'Cancelaste la conexión de Google Drive.' : `Error: ${error}`))
            finish(new Error(error === 'access_denied' ? 'Conexión de Google cancelada.' : error))
            return
          }
          if (url.searchParams.get('state') !== state) {
            res.statusCode = 400
            res.end('Invalid state')
            finish(new Error('La respuesta de Google no es válida (state).'))
            return
          }
          const code = url.searchParams.get('code')
          if (!code) {
            res.statusCode = 400
            res.end('Missing code')
            finish(new Error('Google no devolvió un código de autorización.'))
            return
          }
          try {
            const token = await exchangeCode({
              code,
              clientId: params.clientId,
              clientSecret: params.clientSecret,
              redirectUri,
              verifier
            })
            if (!token.access_token) throw new Error('Google no devolvió un access token.')
            const profile = token.id_token ? decodeJwtPayload(token.id_token) : {}
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.end(htmlPage('Google Drive conectado', 'Ya puedes volver a SetForge. Esta ventana se puede cerrar.'))
            finish(null, {
              accessToken: token.access_token,
              refreshToken: token.refresh_token ?? null,
              expiresAt: Date.now() + Math.max(30, (token.expires_in ?? 3600) - 60) * 1000,
              email: typeof profile.email === 'string' ? profile.email : null,
              displayName: typeof profile.name === 'string' ? profile.name : null,
              scope: token.scope ?? DRIVE_SCOPE
            })
          } catch (err) {
            res.statusCode = 500
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.end(htmlPage('Error', 'No se pudo completar la conexión. Vuelve a SetForge.'))
            finish(err instanceof Error ? err : new Error(String(err)))
          }
        })()
      })

      authWindow = new BrowserWindow({
        width: 520,
        height: 720,
        autoHideMenuBar: true,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true
        }
      })
      authWindow.on('closed', () => {
        authWindow = null
        if (!settled) finish(new Error('Se cerró la ventana de Google antes de completar la conexión.'))
      })
      void authWindow.loadURL(authUrl.toString())
    })

    server.on('error', (err: NodeJS.ErrnoException) => {
      if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
        // Fallback to random port (works for Desktop OAuth client type).
        try { server.close() } catch {}
        server.listen(0, '127.0.0.1')
        return
      }
      finish(err instanceof Error ? err : new Error(String(err)))
    })
    startListening(FIXED_PORT)
  })
}
