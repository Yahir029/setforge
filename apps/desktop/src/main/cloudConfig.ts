import type { FirebaseSyncConfig } from '@setforge/sync'

interface MainEnv {
  MAIN_VITE_FIREBASE_API_KEY?: string
  MAIN_VITE_FIREBASE_AUTH_DOMAIN?: string
  MAIN_VITE_FIREBASE_PROJECT_ID?: string
  MAIN_VITE_FIREBASE_APP_ID?: string
  MAIN_VITE_GOOGLE_OAUTH_CLIENT_ID?: string
  MAIN_VITE_GOOGLE_OAUTH_CLIENT_SECRET?: string
}

function readValue(viteValue: string | undefined, processKey: string): string {
  return viteValue?.trim() || process.env[processKey]?.trim() || ''
}

/**
 * Firebase web config is not secret: it is baked into the app at build time
 * from `apps/desktop/.env` (MAIN_VITE_*), or injected through real environment
 * variables in CI/packaging (FIREBASE_*).
 */
export function loadFirebaseConfig(): FirebaseSyncConfig {
  const env = ((import.meta as ImportMeta & { env?: MainEnv }).env ?? {}) as MainEnv
  return {
    apiKey: readValue(env.MAIN_VITE_FIREBASE_API_KEY, 'FIREBASE_API_KEY'),
    authDomain: readValue(env.MAIN_VITE_FIREBASE_AUTH_DOMAIN, 'FIREBASE_AUTH_DOMAIN'),
    projectId: readValue(env.MAIN_VITE_FIREBASE_PROJECT_ID, 'FIREBASE_PROJECT_ID'),
    appId: readValue(env.MAIN_VITE_FIREBASE_APP_ID, 'FIREBASE_APP_ID')
  }
}

export function hasFirebaseCredentials(config: FirebaseSyncConfig): boolean {
  return Boolean(config.apiKey && config.projectId && config.appId)
}

export interface GoogleOAuthConfig {
  clientId: string
  clientSecret: string
}

export function loadGoogleOAuthConfig(): GoogleOAuthConfig {
  const env = ((import.meta as ImportMeta & { env?: MainEnv }).env ?? {}) as MainEnv
  return {
    clientId: readValue(env.MAIN_VITE_GOOGLE_OAUTH_CLIENT_ID, 'GOOGLE_OAUTH_CLIENT_ID'),
    clientSecret: readValue(env.MAIN_VITE_GOOGLE_OAUTH_CLIENT_SECRET, 'GOOGLE_OAUTH_CLIENT_SECRET')
  }
}

export function hasGoogleOAuthConfig(config: GoogleOAuthConfig): boolean {
  return Boolean(config.clientId)
}
