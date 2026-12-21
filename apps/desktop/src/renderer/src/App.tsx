import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { FirebaseSyncConfig } from '@setforge/sync'
import {
  APP_NAME,
  APP_VERSION,
  emptyLibraryStats,
  formatBpm,
  formatDuration,
  formatEnergy
} from '@setforge/core'
import type { LibraryStats, PlaylistFolderSummary, PlaylistSummary, Track } from '@setforge/core'
import type {
  AccessStatus,
  AnalysisProgress,
  CloudStatus,
  CloudSyncProgress,
  CloudSyncResult,
  ImportProgress,
  LibraryFolder,
  UpdateStatus
} from '../../shared/ipc'
import ExportPage from './ExportPage'
import ImportPage from './ImportPage'
import CollectionSidebar from './CollectionSidebar'
import type { CollectionKind } from './CollectionSidebar'
import PlaylistPanel from './PlaylistPanel'
import SmartPlaylistModal from './SmartPlaylistModal'
import SettingsPage from './SettingsPage'
import ToolsPage from './ToolsPage'
import TrackDetail from './TrackDetail'
import { loadSettings } from './settings'

function sortPlaylistsForUi<T extends { name: string; createdAt?: string }>(items: T[]): T[] {
  const s = loadSettings()
  if (!s.orderPlaylistsAlphanumerically) return items
  return [...items].sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }))
}


const TRACK_COLORS = [
  '#ff2d78','#ff5ea8','#ff7ac8','#c084fc','#a855f7','#7c3aed','#6366f1','#3b82f6','#38bdf8',
  '#22d3ee','#2dd4bf','#34d399','#4ade80','#a3e635','#facc15','#fbbf24','#fb923c','#f97316',
  '#ef4444','#f87171','#94a3b8','#e5e7eb'
]

type IconName =
  | 'library'
  | 'playlist'
  | 'track'
  | 'import'
  | 'export'
  | 'tools'
  | 'settings'
  | 'search'
  | 'folder'
  | 'heart'
  | 'sync'

/**
 * Google sign-in needs a browser context, so the popup runs in the renderer.
 * The resulting ID token is handed to the main process, where Firebase Auth
 * and Firestore live.
 */
async function requestGoogleIdToken(
  config: FirebaseSyncConfig,
  loginHint?: string | null
): Promise<{ idToken: string; driveAccessToken: string | null }> {
  // Load the Firebase Auth SDK only when the user chooses Google sign-in.
  const [{ getApps, initializeApp }, { getAuth, GoogleAuthProvider, signInWithPopup }] =
    await Promise.all([import('firebase/app'), import('firebase/auth')])
  const app =
    getApps().find((existing) => existing.name === 'setforge-renderer') ??
    initializeApp(config, 'setforge-renderer')
  const auth = getAuth(app)
  const provider = new GoogleAuthProvider()
  provider.addScope('https://www.googleapis.com/auth/drive.appdata')
  provider.setCustomParameters({
    prompt: 'select_account',
    ...(loginHint ? { login_hint: loginHint } : {})
  })
  const result = await signInWithPopup(auth, provider)
  const credential = GoogleAuthProvider.credentialFromResult(result)
  if (!credential?.idToken) {
    throw new Error('Google no devolvió un token de identidad.')
  }
  return { idToken: credential.idToken, driveAccessToken: credential.accessToken ?? null }
}

type NavId =
  | 'library'
  | 'import'
  | 'export'
  | 'tools'
  | 'settings'

interface NavItem {
  id: NavId
  label: string
  icon: IconName
  soon?: string
  phase: string
  description: string
}

interface ToastMessage {
  id: number
  kind: 'success' | 'error'
  message: string
}

const PAGE_SIZE = 500

const ICON_PATHS: Record<IconName, ReactNode> = {
  library: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  playlist: (
    <>
      <path d="M9 6h12M9 12h12M9 18h12" />
      <circle cx="4" cy="6" r="1" />
      <circle cx="4" cy="12" r="1" />
      <circle cx="4" cy="18" r="1" />
    </>
  ),
  track: (
    <>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </>
  ),
  sync: (
    <>
      <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" />
      <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" />
      <path d="M3 21v-5h5" />
      <path d="M21 3v5h-5" />
    </>
  ),
  import: (
    <>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </>
  ),
  export: (
    <>
      <path d="M12 16V3" />
      <path d="m7 8 5-5 5 5" />
      <path d="M5 21h14" />
    </>
  ),
  tools: (
    <>
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  folder: (
    <>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M3 10h18" />
    </>
  ),
  heart: (
    <>
      <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 20l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z" />
    </>
  )
}

function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICON_PATHS[name]}
    </svg>
  )
}

function BrandMark(): ReactNode {
  return (
    <svg className="brand-mark" viewBox="0 0 40 40" role="img" aria-label={APP_NAME}>
      <defs>
        <linearGradient id="forge-gradient" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#ff9a4d" />
          <stop offset="1" stopColor="#ff3d6e" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="12" fill="#12141d" />
      <path
        d="M20 6.5l4.9 8.6L33.5 20l-8.6 4.9L20 33.5l-4.9-8.6L6.5 20l8.6-4.9z"
        fill="url(#forge-gradient)"
      />
      <path
        d="M20 14.5l2.7 4.8 4.8 2.7-4.8 2.7L20 29.5l-2.7-4.8-4.8-2.7 4.8-2.7z"
        fill="#0b0c11"
        opacity="0.55"
      />
    </svg>
  )
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'library',
    label: 'Biblioteca',
    icon: 'library',
    phase: 'Fase 1',
    description: 'Importa, analiza y organiza todos tus tracks en un solo lugar.'
  },
  {
    id: 'import',
    label: 'Importar',
    icon: 'import',
    phase: 'Fase 4',
    description: 'Importa desde Rekordbox, Traktor, Serato, VirtualDJ, Engine DJ, M3U y más.'
  },
  {
    id: 'export',
    label: 'Exportar',
    icon: 'export',
    phase: 'Fase 4',
    description: 'M3U8, Rekordbox XML, Traktor NML y exportación a USB.'
  },
  {
    id: 'tools',
    label: 'Herramientas',
    icon: 'tools',
    phase: 'Fase 4',
    description: 'Limpieza, organización y reparación avanzada de la biblioteca.'
  },
  {
    id: 'settings',
    label: 'Ajustes',
    icon: 'settings',
    phase: 'Fase 1',
    description: 'Rutas de música, apariencia, cuenta y preferencias de análisis.'
  }
]

function formatAddedDate(iso?: string): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

function keyColor(key?: string): string {
  const value = (key ?? '').toUpperCase()
  const mode = value.endsWith('D') ? 'D' : value.endsWith('M') ? 'M' : ''
  const palette = ['#2ee6a8', '#ff3d6e', '#ffd166', '#38bdf8']
  const index = [...(value || '1')].reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % palette.length
  if (mode === 'D') return palette[0]
  if (mode === 'M') return palette[1]
  return palette[index]
}

function TrackArt({ track }: { track: Track }): ReactNode {
  const [failed, setFailed] = useState(false)
  const version = `${track.updatedAt ?? ''}:${track.analyzedAt ?? ''}`
  const url = track.artworkPath
    ? `setforge-media://artwork/${encodeURIComponent(track.artworkPath)}?v=${encodeURIComponent(version)}`
    : null

  // Reset the error state (and force a fresh request) whenever the artwork or
  // its version changes. Covers are stored under the same filename per track,
  // so without the version the web cache kept serving the old cover.
  const prevUrlRef = useRef<string | null>(null)
  if (prevUrlRef.current !== url) {
    prevUrlRef.current = url
    if (failed) setFailed(false)
  }

  if (url && !failed) {
    return (
      <img
        className="track-art"
        src={url}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
      />
    )
  }

  return (
    <span className="track-art track-art-fallback">
      <Icon name="track" size={16} />
    </span>
  )
}

function TrackTable({
  tracks,
  total,
  loading,
  selectedId,
  selectedIds,
  title = 'Tracks',
  description,
  emptyMessage,
  onSelect,
  onOpen,
  onToggleSelect,
  onToggleAll,
  onReveal,
  onLoadMore,
  onTrackContextMenu,
  onToggleFavourite,
  onDownloadTrack
}: {
  tracks: Track[]
  total: number
  loading: boolean
  selectedId: string | null
  selectedIds: string[]
  title?: string
  description?: string
  emptyMessage?: string
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  onToggleSelect: (id: string) => void
  onToggleAll: (checked: boolean) => void
  onReveal: (id: string) => void
  onLoadMore: () => void
  onTrackContextMenu?: (track: Track, x: number, y: number) => void
  onToggleFavourite?: (track: Track) => void
  onDownloadTrack?: (id: string) => void
}): ReactNode {
  const allVisibleSelected =
    tracks.length > 0 && tracks.every((track) => selectedIds.includes(track.id))

  return (
    <section className="card library-card">
      <header className="library-header">
        <div>
          <h3>{title}</h3>
          <p>
            {description ??
              `${total.toLocaleString('es-MX')} ${total === 1 ? 'track' : 'tracks'} en tu biblioteca · clic para seleccionar · doble clic para reproducir`}
          </p>
        </div>
        <span className="counter">{tracks.length.toLocaleString('es-MX')} visibles</span>
      </header>

      <div className="table-wrap">
        <table className="track-table">
          <thead>
            <tr>
              <th className="col-status">Estado</th>
              <th className="col-select">
                <input
                  type="checkbox"
                  aria-label="Seleccionar todos los tracks visibles"
                  checked={allVisibleSelected}
                  onChange={(event) => onToggleAll(event.target.checked)}
                />
              </th>
              <th className="col-art" aria-label="Carátula" />
              <th className="col-heart" aria-label="Favorita" />
              <th className="col-added">Added</th>
              <th>Título</th>
              <th>Artista</th>
              <th className="col-album">Álbum</th>
              <th className="col-duration">Time</th>
              <th className="col-bpm">BPM</th>
              <th className="col-key">Key</th>
              <th className="col-rating">Rating</th>
              <th className="col-genre">Género</th>
              <th className="col-year">Año</th>
              <th className="col-comments">Comentarios</th>
              <th className="col-tags">Etiquetas</th>
            </tr>
          </thead>
          <tbody>
            {tracks.map((track) => (
              <tr
                key={track.id}
                className={selectedId === track.id ? 'selected' : undefined}
                title={track.filePath ?? 'Track en la nube'}
                onClick={() => onSelect(track.id)}
                onDoubleClick={() => onOpen(track.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    onOpen(track.id)
                  }
                }}
                onContextMenu={(event) => {
                  event.preventDefault()
                  onSelect(track.id)
                  onTrackContextMenu?.(track, event.clientX, event.clientY)
                }}
              >
                <td className="col-status">
                  <span className="status-dot" aria-hidden="true" />
                  {track.waveform && track.waveform.length > 0 ? (
                    <Icon name="track" size={12} className="status-wave" />
                  ) : null}
                </td>
                <td className="col-select" onClick={(event) => event.stopPropagation()}>
                  <input
                    type="checkbox"
                    aria-label={`Seleccionar ${track.title}`}
                    checked={selectedIds.includes(track.id)}
                    onChange={() => onToggleSelect(track.id)}
                  />
                </td>
                <td className="col-art">
                  <TrackArt track={track} />
                </td>
                <td className="col-heart">
                  <button
                    type="button"
                    className={`heart-btn${track.isFavourite ? ' active' : ''}`}
                    aria-label={`Marcar favorita ${track.title}`}
                    aria-pressed={Boolean(track.isFavourite)}
                    onClick={(event) => {
                      event.stopPropagation()
                      onToggleFavourite?.(track)
                    }}
                  >
                    <Icon name="heart" size={13} />
                  </button>
                </td>
                <td className="col-added">{formatAddedDate(track.addedAt)}</td>
                <td>
                  <span className="track-title">
                    {track.trackColor ? (
                      <span
                        className="track-color-indicator"
                        style={{ background: track.trackColor }}
                        title="Color del track"
                      />
                    ) : null}
                    {track.title}
                    {!track.filePath && track.driveFileId ? (
                      <>
                        <span className="track-cloud-badge" title="En la nube (no descargado)">
                          ☁
                        </span>
                        <button
                          type="button"
                          className="track-cloud-download"
                          title="Descargar desde la nube"
                          onClick={(event) => {
                            event.stopPropagation()
                            onDownloadTrack?.(track.id)
                          }}
                        >
                          Descargar
                        </button>
                      </>
                    ) : track.filePath && track.driveFileId ? (
                      <span className="track-downloaded-badge" title="Descargado (disponible localmente)">
                        ●
                      </span>
                    ) : null}
                  </span>
                </td>
                <td className="track-artist">{track.artist}</td>
                <td className="col-album track-dim">{track.album ?? '—'}</td>
                <td className="col-duration track-dim">{formatDuration(track.duration)}</td>
                <td className="col-bpm">{formatBpm(track.bpm)}</td>
                <td className="col-key">
                  <span
                    className="key-pill"
                    style={{ color: keyColor(track.camelotKey ?? track.musicalKey) }}
                    title={track.musicalKey ?? undefined}
                  >
                    {(() => {
                      const fmt = loadSettings().keyDisplayFormat
                      if (fmt === 'Classic') return track.musicalKey ?? track.camelotKey ?? '—'
                      return track.camelotKey ?? track.musicalKey ?? '—'
                    })()}
                  </span>
                </td>
                <td className="col-rating">
                  <span className="track-stars" title={`Rating ${track.rating ?? 0} de 5`}>
                    {[1, 2, 3, 4, 5].map((star) => (
                      <span key={star} className={star <= (track.rating ?? 0) ? 'on' : undefined}>
                        ★
                      </span>
                    ))}
                  </span>
                </td>
                <td className="col-genre track-dim">{track.genre ?? '—'}</td>
                <td className="col-year track-dim">{track.year ?? '—'}</td>
                <td className="col-comments track-dim">{track.comment ?? '—'}</td>
                <td className="col-tags track-dim">—</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!loading && tracks.length === 0 ? (
        <div className="library-empty-state">{emptyMessage ?? 'No hay tracks para mostrar.'}</div>
      ) : null}

      {tracks.length < total ? (
        <div className="load-more">
          <button className="btn btn-ghost" type="button" onClick={onLoadMore} disabled={loading}>
            {loading
              ? 'Cargando…'
              : `Cargar más (${(total - tracks.length).toLocaleString('es-MX')})`}
          </button>
        </div>
      ) : null}
    </section>
  )
}

function TrackDeleteDialog({
  tracks,
  isCloudSynced,
  onClose,
  onConfirm
}: {
  tracks: Track[]
  isCloudSynced: boolean
  onClose: () => void
  onConfirm: (opts: { cloud: boolean; deleteFile?: boolean }) => Promise<void>
}): ReactNode {
  return (
    <DeleteConfirmDialog
      title={tracks.length === 1 ? 'Eliminar track' : `Eliminar ${tracks.length} tracks`}
      label={
        tracks.length === 1
          ? <><strong>{tracks[0].title}</strong> — {tracks[0].artist}</>
          : <><strong>{tracks.length} tracks seleccionados</strong></>
      }
      isCloudSynced={isCloudSynced}
      showFileStep
      onClose={onClose}
      onConfirm={onConfirm}
    />
  )
}

function DeleteConfirmDialog({
  title,
  label,
  isCloudSynced,
  showFileStep,
  onClose,
  onConfirm
}: {
  title: string
  label: ReactNode
  isCloudSynced: boolean
  showFileStep: boolean
  onClose: () => void
  onConfirm: (opts: { cloud: boolean; deleteFile?: boolean }) => Promise<void>
}): ReactNode {
  const [step, setStep] = useState<'choice' | 'cloud-file'>('choice')
  const [cloud, setCloud] = useState(false)

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <h3>{title}</h3>
        <p className="modal-copy">{label}</p>
        {step === 'choice' ? (
          <>
            <p className="modal-copy">¿Dónde quieres eliminarlo?</p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => void onConfirm({ cloud: false })}
              >
                Solo local
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!isCloudSynced}
                title={!isCloudSynced ? 'Inicia sesión y sincroniza para eliminar en la nube' : undefined}
                onClick={() => {
                  if (showFileStep) {
                    setCloud(true)
                    setStep('cloud-file')
                  } else {
                    void onConfirm({ cloud: true, deleteFile: false })
                  }
                }}
              >
                Nube y local
              </button>
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Cancelar
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="modal-copy">Al eliminar de la nube, ¿quieres conservar el archivo local?</p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => void onConfirm({ cloud, deleteFile: false })}
              >
                Conservar archivo local
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void onConfirm({ cloud, deleteFile: true })}
              >
                Borrar de ambos
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setStep('choice')}>
                Atrás
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function FolderDeleteDialog({
  node,
  tracks,
  isCloudSynced,
  onClose,
  onConfirm
}: {
  node: LibraryFolder
  tracks: Track[]
  isCloudSynced: boolean
  onClose: () => void
  onConfirm: (opts: { mode: 'app' | 'app+device' | 'cloud-only' | 'remove-local' }) => Promise<void>
}): ReactNode {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <h3>Eliminar carpeta</h3>
        <p className="modal-copy">
          <strong>{node.name}</strong> — {tracks.length.toLocaleString('es-MX')} track(s)
        </p>
        <p className="modal-copy">
          Las canciones se eliminarán de la app{isCloudSynced ? ' y de la nube' : ''}, pero no del dispositivo.
        </p>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={() => void onConfirm({ mode: 'app' })}>
            Solo de la app
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void onConfirm({ mode: 'app+device' })}>
            También borrar carpeta del dispositivo
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={!isCloudSynced}
            title={!isCloudSynced ? 'Requiere conexión a la nube' : 'Temporal: solo para pruebas'}
            onClick={() => void onConfirm({ mode: 'cloud-only' })}
          >
            Solo borrar en nube (prueba)
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={!isCloudSynced}
            title={!isCloudSynced ? 'Requiere conexión a la nube' : 'Quita archivo local, mantiene en nube para probar descarga'}
            onClick={() => void onConfirm({ mode: 'remove-local' })}
          >
            Quitar local, mantener nube (prueba)
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancelar
          </button>
        </div>
      </div>
    </div>
  )
}

function EmptyLibrary(): ReactNode {
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <span className="pill">
            <span className="pill-dot" />
            Fase 1 · Biblioteca local
          </span>
          <h2>Tu biblioteca, forjada.</h2>
          <p>
            Importa tus carpetas desde la pestaña <strong>Import</strong>. SetForge leerá
            tags, carátulas y duración. Todo se guarda en SQLite en tu equipo.
          </p>
          <div className="hero-actions">
            <span className="hero-note">MP3 · FLAC · WAV · AIFF · M4A · OGG · OPUS</span>
          </div>
        </div>
        <div className="hero-visual" aria-hidden="true">
          <div className="waveform">
            {Array.from({ length: 64 }, (_, index) => {
              const height = 18 + Math.round(Math.abs(Math.sin(index * 1.37)) * 70)
              return <span key={index} style={{ height: `${height}%` }} />
            })}
          </div>
          <div className="hero-meta">
            <span>128.0 BPM</span>
            <span>8A · Am</span>
            <span>Energía 7/10</span>
          </div>
        </div>
      </section>

      <section className="card empty-state">
        <div className="empty-icon">
          <Icon name="folder" size={28} />
        </div>
        <h3>Tu biblioteca está vacía</h3>
        <p>
          Usa el botón “Importar carpeta” y selecciona la carpeta donde guardas tu
          música. SetForge recorrerá subcarpetas y leerá los metadatos de cada archivo.
        </p>
        <div className="empty-hint">La importación es local y no modifica tus archivos</div>
      </section>
    </>
  )
}

function NoResults({ query }: { query: string }): ReactNode {
  return (
    <section className="card empty-state">
      <div className="empty-icon">
        <Icon name="search" size={26} />
      </div>
      <h3>Sin resultados para “{query}”</h3>
      <p>Prueba con otro título, artista, álbum o género.</p>
    </section>
  )
}

function ImportProgressCard({ progress }: { progress: ImportProgress }): ReactNode {
  const percent =
    progress.total > 0 ? Math.round((progress.processed / progress.total) * 100) : 0
  const scanning = progress.phase === 'scanning'
  const uploadingToDrive = progress.phase === 'uploading-to-drive'

  return (
    <section className="card import-card">
      <div className="import-head">
        <div>
          <strong>
            {scanning
              ? 'Buscando archivos de audio…'
              : uploadingToDrive
                ? 'Subiendo versiones ligeras a Google Drive…'
                : `Importando ${progress.processed.toLocaleString('es-MX')} / ${progress.total.toLocaleString('es-MX')}`}
          </strong>
          <span>{progress.currentFile ?? 'Preparando la biblioteca'}</span>
        </div>
        <span className="counter">{scanning ? '—' : `${percent}%`}</span>
      </div>
      <div className="progress-track">
        <span
          className={scanning ? 'indeterminate' : undefined}
          style={{ width: scanning ? undefined : `${percent}%` }}
        />
      </div>
    </section>
  )
}

function AnalysisProgressCard({ progress }: { progress: AnalysisProgress }): ReactNode {
  const starting = progress.phase === 'starting'
  const metadata = progress.phase === 'metadata'
  const percent =
    progress.total > 0 ? Math.round((progress.index / progress.total) * 100) : 0

  return (
    <section className="card import-card">
      <div className="import-head">
        <div>
          <strong>
            {starting
              ? 'Preparando el análisis…'
              : progress.phase === 'done'
                ? 'Análisis completado'
                : metadata
                  ? `Completando metadatos ${progress.index.toLocaleString('es-MX')} / ${progress.total.toLocaleString('es-MX')}`
                  : `Analizando ${progress.index.toLocaleString('es-MX')} / ${progress.total.toLocaleString('es-MX')}`}
          </strong>
          <span>
            {metadata
              ? progress.title ?? 'Género, año, sello, rating y comentarios'
              : 'BPM, tonalidad, energía y waveform'}
          </span>
        </div>
        <span className="counter">{starting ? '—' : `${percent}%`}</span>
      </div>
      <div className="progress-track">
        <span
          className={starting ? 'indeterminate' : undefined}
          style={{ width: starting ? undefined : `${percent}%` }}
        />
      </div>
    </section>
  )
}

function Toast({
  toast,
  onClose
}: {
  toast: ToastMessage
  onClose: () => void
}): ReactNode {
  useEffect(() => {
    const timer = window.setTimeout(onClose, 6000)
    return () => window.clearTimeout(timer)
  }, [onClose])

  return (
    <div className={`toast toast-${toast.kind}`} role="status">
      <span className="toast-dot" />
      <span>{toast.message}</span>
      <button type="button" onClick={onClose} aria-label="Cerrar aviso">
        ×
      </button>
    </div>
  )
}

function Placeholder({ item }: { item: NavItem }): ReactNode {
  return (
    <section className="placeholder">
      <div className="placeholder-icon">
        <Icon name={item.icon} size={30} />
      </div>
      <span className="pill">{item.soon ?? item.phase}</span>
      <h2>{item.label}</h2>
      <p>{item.description}</p>
      <div className="placeholder-progress" aria-hidden="true">
        <span />
      </div>
      <small>Se construye en la {item.phase}.</small>
    </section>
  )
}

export default function App(): ReactNode {
  const [active, setActive] = useState<NavId>('library')
  const [settingsSection, setSettingsSection] = useState<'account' | 'cloud' | 'stats' | 'advanced' | 'downloads' | 'backups' | 'support' | 'keyboard' | 'reset'>('account')
  const [query, setQuery] = useState('')
  const [tracks, setTracks] = useState<Track[]>([])
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState<LibraryStats>(() => emptyLibraryStats())
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [progress, setProgress] = useState<ImportProgress | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [analysisProgress, setAnalysisProgress] = useState<AnalysisProgress | null>(null)
  const [analysisVersion, setAnalysisVersion] = useState(0)
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null)
  const [selectedTrackIds, setSelectedTrackIds] = useState<string[]>([])
  const [playerTrackId, setPlayerTrackId] = useState<string | null>(null)
  const [playerAutoplayNonce, setPlayerAutoplayNonce] = useState(0)
  const [trackMenu, setTrackMenu] = useState<{ tracks: Track[]; x: number; y: number } | null>(null)
  const [folderMenu, setFolderMenu] = useState<{ node: LibraryFolder; x: number; y: number } | null>(null)
  const [playlistCtxMenu, setPlaylistCtxMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [playlistFolderCtxMenu, setPlaylistFolderCtxMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [playlistDownloads, setPlaylistDownloads] = useState<Set<string>>(new Set())
  const [playlistDownloadDialog, setPlaylistDownloadDialog] = useState<{ id: string; name: string; next: boolean } | null>(null)
  const [smartModal, setSmartModal] = useState<{ id?: string; name?: string; rules?: any } | null>(null)
  const [trackDeleteTarget, setTrackDeleteTarget] = useState<Track[] | null>(null)
  const [folderDeleteTarget, setFolderDeleteTarget] = useState<{
    node: LibraryFolder
    tracks: Track[]
  } | null>(null)
  const [playlistDeleteTarget, setPlaylistDeleteTarget] = useState<{
    playlists: PlaylistSummary[]
    folders: PlaylistFolderSummary[]
  } | null>(null)
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([])
  const [collectionKind, setCollectionKind] = useState<CollectionKind>('all')
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null)
  const [playlistTracks, setPlaylistTracks] = useState<Track[]>([])
  const [creatingPlaylist, setCreatingPlaylist] = useState(false)
  const [folders, setFolders] = useState<LibraryFolder[]>([])
  const [playlistFolders, setPlaylistFolders] = useState<PlaylistFolderSummary[]>([])
  const [activeFolder, setActiveFolder] = useState<{ path: string; name: string } | null>(null)

  const [toast, setToast] = useState<ToastMessage | null>(null)
  const [accessStatus, setAccessStatus] = useState<AccessStatus | null>(null)
  const [cloudStatus, setCloudStatus] = useState<CloudStatus | null>(null)
  const [cloudSyncResult, setCloudSyncResult] = useState<CloudSyncResult | null>(null)
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null)
  const [updatesOpen, setUpdatesOpen] = useState(false)

  const lastUpdateNoticeRef = useRef<string | null>(null)
  useEffect(() => {
    void window.api.updates.getStatus().then(setUpdateStatus).catch(() => undefined)
    return window.api.updates.onStatus(setUpdateStatus)
  }, [])

  useEffect(() => {
    if (!updateStatus) return
    if (updateStatus.state === 'available' && lastUpdateNoticeRef.current !== `available:${updateStatus.availableVersion ?? ''}`) {
      lastUpdateNoticeRef.current = `available:${updateStatus.availableVersion ?? ''}`
      setToast({
        id: Date.now(),
        kind: 'success',
        message: `Nueva versión disponible: v${updateStatus.availableVersion ?? '?'}. Puedes descargarla desde la barra inferior.`
      })
    }
    if (updateStatus.state === 'downloaded' && lastUpdateNoticeRef.current !== `downloaded:${updateStatus.downloadedVersion ?? ''}`) {
      lastUpdateNoticeRef.current = `downloaded:${updateStatus.downloadedVersion ?? ''}`
      setToast({
        id: Date.now(),
        kind: 'success',
        message: `Actualización v${updateStatus.downloadedVersion ?? updateStatus.availableVersion ?? '?'} descargada. Reinicia para instalar.`
      })
    }
  }, [updateStatus])

  useEffect(() => {
    const apply = () => {
      const s = loadSettings()
      const root = document.documentElement
      root.dataset.contrast =
        s.contrast === 'High Contrast'
          ? 'High Contrast'
          : s.contrast === 'Light Mode'
            ? 'Light Mode'
            : 'Dark Mode'
      root.dataset.fontSize = s.fontSize
    }
    apply()
    window.addEventListener('storage', apply)
    const t = window.setInterval(apply, 1500)
    return () => { window.removeEventListener('storage', apply); window.clearInterval(t) }
  }, [])

  useEffect(() => {
    const s = loadSettings()
    // Esperar a que window.api y su propiedad system estén disponibles.
    // A veces el preload tarda un frame en cargar completamente el API del proceso remoto.
    if (!window.api || !window.api.system) return
    void window.api.system
      .setConfirmQuit(s.confirmBeforeQuit)
      .catch(() => {
        // The confirmation dialog is a convenience; ignore IPC failures.
      })
    void window.api.library.setEnableLogs(s.enableLogs).catch(() => {
      // Logging is best-effort.
    })
  }, [])

  useEffect(() => {
    const tick = async () => {
      const s = loadSettings()
      if (!s.watchFolder || !s.watchFolderPath) return
      try {
        await window.api.library.importFolder(s.watchFolderPath, {
          excludeTracksUnder10s: s.excludeTracksUnder10s,
          importFoldersAsPlaylists: s.importFoldersAsPlaylists
        })
      } catch {
        // ignore watch-folder errors
      }
    }
    const t = window.setInterval(() => { void tick() }, 30000)
    return () => window.clearInterval(t)
  }, [])
  const [cloudProgress, setCloudProgress] = useState<CloudSyncProgress | null>(null)
  const handleCreatePlaylist = async (rawName: string): Promise<boolean> => {
    const name = rawName.trim()
    if (!name) {
      setToast({ id: Date.now(), kind: 'error', message: 'Escribe un nombre para la playlist.' })
      return false
    }
    try {
      setPlaylists(await window.api.playlists.create(name))
      setStats(await window.api.library.getStats())
      setToast({ id: Date.now(), kind: 'success', message: `Playlist "${name}" creada.` })
      return true
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo crear la playlist.'
      })
      return false
    }
  }

  const handleRenamePlaylist = async (id: string, rawName: string): Promise<boolean> => {
    const name = rawName.trim()
    if (!name) return false
    try {
      setPlaylists(await window.api.playlists.update(id, { name }))
      return true
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo renombrar la playlist.'
      })
      return false
    }
  }

  const handleDeletePlaylist = (id: string): void => {
    const pl = playlists.find((p) => p.id === id)
    if (pl) setPlaylistDeleteTarget({ playlists: [pl], folders: [] })
  }

  const handleSelectPlaylist = async (id: string): Promise<void> => {
    setCollectionKind('playlist')
    setActivePlaylistId(id)
    setSelectedTrackIds([])
    setQuery('')
    setActiveFolder(null)
    try {
      setPlaylistTracks(await window.api.playlists.getTracks(id))
    } catch (error) {
      setPlaylistTracks([])
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo abrir la playlist.'
      })
    }
  }

  const handleSelectAllTracks = (): void => {
    setCollectionKind('all')
    setActivePlaylistId(null)
    setQuery('')
    setActiveFolder(null)
  }

  const handleSelectRecent = (): void => {
    setCollectionKind('recent')
    setActivePlaylistId(null)
    setQuery('')
    setActiveFolder(null)
  }

  const handleSelectFolder = (path: string, name: string): void => {
    setActive('library')
    setCollectionKind('folder')
    setActiveFolder({ path, name })
    setActivePlaylistId(null)
    setSelectedTrackIds([])
    setQuery('')
  }

  const loadFolders = useCallback(async (): Promise<void> => {
    try {
      setFolders(await window.api.library.getFolders())
    } catch {
      // Keep the previous tree if the database is not ready.
    }
  }, [])

  const loadPlaylistFolders = useCallback(async (): Promise<void> => {
    try {
      setPlaylistFolders(await window.api.playlists.listFolders())
    } catch {
      // Ignore folder load errors.
    }
  }, [])

  const handleQueryChange = (value: string): void => {
    setQuery(value)
    if (collectionKind === 'playlist') {
      setCollectionKind('all')
      setActivePlaylistId(null)
    }
  }

  const handleAddSelectedToPlaylist = async (playlistId: string): Promise<void> => {
    if (selectedTrackIds.length === 0) {
      setToast({ id: Date.now(), kind: 'error', message: 'Selecciona tracks en la biblioteca primero.' })
      return
    }
    try {
      await Promise.all(
        selectedTrackIds.map((trackId) => window.api.playlists.addTrack(playlistId, trackId))
      )
      setPlaylists(sortPlaylistsForUi(await window.api.playlists.list()))
      if (activePlaylistId === playlistId) {
        setPlaylistTracks(await window.api.playlists.getTracks(playlistId))
      }
      setToast({
        id: Date.now(),
        kind: 'success',
        message: `${selectedTrackIds.length} track(s) añadidos a la playlist.`
      })
      if (playlistDownloads.has(playlistId)) {
        void (async () => {
          for (const trackId of selectedTrackIds) {
            try { await window.api.library.downloadTrack(trackId) } catch { /* best-effort */ }
          }
          await Promise.all([loadStats(), loadTracks(query, 0, false), loadFolders()])
        })()
      }
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudieron añadir los tracks.'
      })
    }
  }

  const handleAddTrackToPlaylist = async (trackId: string, playlistId: string): Promise<void> => {
    try {
      await window.api.playlists.addTrack(playlistId, trackId)
      setPlaylists(sortPlaylistsForUi(await window.api.playlists.list()))
      if (activePlaylistId === playlistId) {
        setPlaylistTracks(await window.api.playlists.getTracks(playlistId))
      }
      setToast({ id: Date.now(), kind: 'success', message: 'Track añadido a la playlist.' })
      if (playlistDownloads.has(playlistId)) {
        void window.api.library.downloadTrack(trackId).then(() => {
          void Promise.all([loadStats(), loadTracks(query, 0, false), loadFolders()])
        }).catch(() => {
          // Best-effort: track may already be local or not cloud-backed.
        })
      }
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo añadir el track.'
      })
    }
  }

  // Helper to determine page based on active tab
  const getRenderPage = () => {
    if (active === 'library') {
      const recentWindow = loadSettings().showRecentlyAdded
      const recentCutoff = (() => {
        const now = Date.now()
        const day = 24 * 60 * 60 * 1000
        if (recentWindow === '1 day') return now - day
        if (recentWindow === '1 week') return now - 7 * day
        if (recentWindow === '1 month') return now - 30 * day
        return 0 // Never means don't limit? or hide; treat as all
      })()
      const recentTracks = [...tracks]
        .filter((t) => recentWindow === 'Never' ? false : (!recentCutoff || (Date.parse(t.addedAt || '') || 0) >= recentCutoff))
        .sort((a, b) => b.addedAt.localeCompare(a.addedAt))
      const cloudConnected = Boolean(cloudStatus?.userId)
      const hideCloudOnly = !cloudConnected
      const filterCloudOnly = (list: Track[]): Track[] =>
        hideCloudOnly ? list.filter((t) => !(t.driveFileId && !t.filePath)) : list
      const visibleTracks = filterCloudOnly(
        collectionKind === 'recent'
          ? recentTracks
          : collectionKind === 'playlist'
            ? playlistTracks
            : collectionKind === 'folder'
              ? tracks
              : tracks
      )
      const visibleTotal =
        collectionKind === 'playlist'
          ? visibleTracks.length
          : collectionKind === 'folder'
            ? (hideCloudOnly ? visibleTracks.length : total)
            : (hideCloudOnly ? visibleTracks.length : total)
      const activePlaylist = playlists.find((playlist) => playlist.id === activePlaylistId)
      const title =
        collectionKind === 'playlist'
          ? (activePlaylist?.name ?? 'Playlist')
          : collectionKind === 'recent'
            ? 'Añadidos recientemente'
            : collectionKind === 'folder'
              ? (activeFolder?.name ?? 'Carpeta')
              : 'Todos los tracks'
      const description =
        collectionKind === 'playlist'
          ? `${playlistTracks.length.toLocaleString('es-MX')} track(s) en esta playlist · clic para detalles`
          : collectionKind === 'recent'
            ? 'Ordenados por fecha de incorporación · clic para detalles'
            : collectionKind === 'folder'
              ? `${total.toLocaleString('es-MX')} track(s) en esta carpeta · clic para detalles`
              : undefined

      return (
        <div className="library-main">
          {progress ? <ImportProgressCard progress={progress} /> : null}
          {analysisProgress ? (
            <AnalysisProgressCard progress={analysisProgress} />
          ) : null}
          {collectionKind === 'playlist' && playlistTracks.length === 0 ? (
            <section className="card empty-playlist">
              <h3>{title}</h3>
              <p>
                Esta playlist aún no tiene tracks. Selecciona tracks en la biblioteca y usa
                el menú <strong>···</strong> de la playlist para añadirlos.
              </p>
            </section>
          ) : collectionKind === 'folder' && total === 0 && !query ? (
            <section className="card empty-playlist">
              <h3>{title}</h3>
              <p>Esta carpeta no tiene tracks.</p>
            </section>
          ) : loading && tracks.length === 0 && stats.tracks === 0 ? (
            <section className="card loading-card">
              <span className="spinner" />
              Cargando biblioteca…
            </section>
          ) : stats.tracks === 0 && tracks.length === 0 && !query ? (
            <EmptyLibrary />
          ) : visibleTracks.length === 0 ? (
            hideCloudOnly && (collectionKind === 'playlist' ? playlistTracks : tracks).some((t) => t.driveFileId && !t.filePath) ? (
              <div className="local-only-empty">
                <div className="local-only-empty-icon">☁</div>
                <div className="local-only-empty-copy">
                  <h3>Solo archivos locales</h3>
                  <p>Conecta la nube para ver y descargar los tracks que están guardados en tu cuenta.</p>
                </div>
              </div>
            ) : (
              <NoResults query={query} />
            )
          ) : (
            <TrackTable
              tracks={visibleTracks}
              total={visibleTotal}
              loading={loading}
              selectedId={selectedTrackId}
              selectedIds={selectedTrackIds}
              title={title}
              description={description}
              onSelect={(id) => {
                setSelectedTrackId(id)
                setSelectedTrackIds([id])
              }}
              onOpen={(id) => {
                setSelectedTrackId(id)
                setSelectedTrackIds([id])
                setPlayerTrackId(id)
                if (loadSettings().autoPlay) setPlayerAutoplayNonce((n) => n + 1)
              }}
              onToggleSelect={handleToggleSelect}
              onToggleAll={handleToggleAll}
              onReveal={(id) => void handleReveal(id)}
              onLoadMore={handleLoadMore}
              onTrackContextMenu={(track, x, y) => {
                const inSelection = selectedTrackIds.includes(track.id) && selectedTrackIds.length > 1
                const targets = inSelection
                  ? visibleTracks.filter((t) => selectedTrackIds.includes(t.id))
                  : [track]
                setFolderMenu(null); setPlaylistCtxMenu(null); setPlaylistFolderCtxMenu(null)
                setTrackMenu({ tracks: targets.length > 0 ? targets : [track], x, y })
              }}
              onToggleFavourite={(track) => void toggleFavourite(track)}
              onDownloadTrack={(id) => void handleDownloadTrack(id)}
            />
          )}
        </div>
      )
    }
    if (active === 'import') {
      return (
        <ImportPage
          onNotify={(kind, message) => setToast({ id: Date.now(), kind, message })}
          onImportTracks={handleImport}
          onRefreshLibrary={async () => {
            await Promise.all([loadStats(), loadTracks(query, 0, false), loadFolders()])
            await refreshPlaylistsSilently()
          }}
          cloudConnected={Boolean(cloudStatus?.userId)}
          cloudProgress={cloudProgress}
          importProgress={progress}
          onOpenCloudSettings={() => {
            setSettingsSection('cloud')
            setActive('settings')
          }}
        />
      )
    }
    if (active === 'export') {
      return (
        <ExportPage
          onNotify={(kind, message) => setToast({ id: Date.now(), kind, message })}
        />
      )
    }
    if (active === 'tools') {
      return (
        <ToolsPage
          stats={stats}
          cloudConnected={Boolean(cloudStatus?.driveConnected || cloudStatus?.userId)}
          onRecheckLibrary={() => { void Promise.all([loadStats(), loadTracks(query, 0, false), loadFolders()]) }}
          onFlattenDownloadFolders={() => { void window.api.cloud.flattenDownloads().then(() => setToast({ id: Date.now(), kind: 'success', message: 'Carpetas de descarga aplanadas.' })).catch((e) => setToast({ id: Date.now(), kind: 'error', message: e instanceof Error ? e.message : 'No se pudo aplanar.' })) }}
          onNotify={(kind, message) => setToast({ id: Date.now(), kind, message })}
        />
      )
    }
    if (active === 'settings') {
      return (
        <SettingsPage
          key={settingsSection}
          initialSection={settingsSection}
          libraryStats={stats}
          accessStatus={accessStatus}
          cloudStatus={cloudStatus}
          onNotify={(kind, message) => setToast({ id: Date.now(), kind, message })}
          onAccessSignOut={handleAccessSignOut}
          onAccessDeleteAccount={handleAccessDeleteAccount}
          onCloudSyncNow={() => void handleCloudSyncNow()}
          onCloudConnect={() => void handleCloudConnect()}
          onCloudSignInWithGoogle={() => void handleCloudGoogleLogin()}
          onCloudSignOut={() => void handleCloudSignOut()}
          onOpenDownloadFolder={() => void window.api.cloud.openDownloadFolder()}
          onDownloadAllCloudTracks={() => {
            void (async () => {
              try {
                cancelDownloadAllRef.current = false
                let offset = 0
                let downloaded = 0
                for (;;) {
                  if (cancelDownloadAllRef.current) break
                  const page = await window.api.library.getTracks('', 500, offset)
                  for (const t of page.tracks) {
                    if (cancelDownloadAllRef.current) break
                    const needsAudio = t.driveFileId && !t.filePath
                    const needsArt = t.driveArtworkId && !t.artworkPath
                    const needsWf = t.driveWaveformId && !t.waveform
                    if (needsAudio || needsArt || needsWf) {
                      try { await window.api.library.downloadTrack(t.id); if (needsAudio) downloaded += 1 } catch { /* continue */ }
                    }
                  }
                  offset += page.tracks.length
                  if (offset >= page.total || page.tracks.length === 0) break
                }
                await Promise.all([loadStats(), loadTracks(query, 0, false), loadFolders()])
                await refreshPlaylistsSilently()
                setToast({ id: Date.now(), kind: 'success', message: `Descargas completadas: ${downloaded} track(s).` })
              } catch (error) {
                showError(error instanceof Error ? error.message : 'No se pudieron descargar los tracks.')
              }
            })()
          }}
          onRemoveCloudDownloads={() => {
            void (async () => {
              try {
                cancelDownloadAllRef.current = true
                const result = await window.api.cloud.clearDownloads()
                await Promise.all([loadStats(), loadTracks(query, 0, false), loadFolders()])
                await refreshPlaylistsSilently()
                setToast({
                  id: Date.now(),
                  kind: 'success',
                  message: `Descargas eliminadas: ${result.removedAudio} audio(s), ${result.removedArtwork} artwork(s), ${result.removedWaveforms} waveform(s).`
                })
              } catch (error) {
                showError(error instanceof Error ? error.message : 'No se pudieron eliminar las descargas.')
              }
            })()
          }}
        />
      )
    }
    return <Placeholder item={current} />
  }
  const searchRef = useRef<HTMLInputElement>(null)
  const cancelDownloadAllRef = useRef(false)

  const current = NAV_ITEMS.find((item) => item.id === active) ?? NAV_ITEMS[0]
  const versions = window.api?.versions

  const loadStats = useCallback(async (): Promise<void> => {
    try {
      setStats(await window.api.library.getStats())
    } catch {
      // Keep the previous stats if the database is not ready yet.
    }
  }, [])

  useEffect(() => {
    let disposed = false
    void window.api.access
      .status()
      .then((status) => {
        if (!disposed) setAccessStatus(status)
      })
      .catch(() => {
        if (!disposed) setAccessStatus(null)
      })
    return () => {
      disposed = true
    }
  }, [])

  const handleAccessSignOut = useCallback(async (): Promise<void> => {
    // Disconnecting Drive is local; the access session lives in the main process.
    await window.api.cloud.signOut().catch(() => undefined)
    try {
      // The main process closes this window and opens the login window.
      await window.api.access.signOut()
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo cerrar la sesión.'
      })
    }
  }, [])

  const handleAccessDeleteAccount = useCallback(async (): Promise<void> => {
    await window.api.cloud.signOut().catch(() => undefined)
    try {
      // The main process closes this window and opens the login window.
      await window.api.access.deleteAccount()
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo eliminar la cuenta.'
      })
    }
  }, [])

  const handleCloudSyncNow = useCallback(async (): Promise<void> => {
    setCloudProgress({ phase: 'pushing', pushed: 0, pulled: 0 })
    const result = await window.api.cloud.syncNow()
    setCloudSyncResult(result)
    setCloudProgress({ phase: 'done', pushed: result.pushed, pulled: result.pulled })
    try {
      setCloudStatus(await window.api.cloud.status())
    } catch {
      // Keep the previous status if the cloud bridge is unavailable.
    }
    try {
      setPlaylists(sortPlaylistsForUi(await window.api.playlists.list()))
    } catch {
      // Keep the previous playlists if refresh fails.
    }
  }, [])

  const handleCloudConnect = useCallback(async (): Promise<void> => {
    try {
      const status = await window.api.cloud.connect()
      setCloudStatus(status)
      setToast({ id: Date.now(), kind: 'success', message: 'Nube conectada. Sincronizando…' })
      await handleCloudSyncNow()
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo conectar la nube.'
      })
    }
  }, [handleCloudSyncNow])

  const handleCloudGoogleLogin = useCallback(async (): Promise<void> => {
    try {
      const hasOAuth = await window.api.cloud.hasGoogleOAuth().catch(() => false)
      if (hasOAuth) {
        const result = await window.api.cloud.connectDriveOAuth()
        const status = await window.api.cloud.status()
        setCloudStatus(status)
        setToast({
          id: Date.now(),
          kind: 'success',
          message: `Google Drive conectado (${status.cloudEmail ?? result.email ?? 'cuenta de Google'}).`
        })
        await handleCloudSyncNow()
        return
      }

      const config = await window.api.cloud.config()
      if (!config?.apiKey) {
        throw new Error('Configura Firebase en apps/desktop/.env antes de usar Google.')
      }
      const { idToken, driveAccessToken } = await requestGoogleIdToken(
        config,
        null
      )
      await window.api.cloud.signInWithGoogle(idToken, driveAccessToken ?? undefined)
      const status = await window.api.cloud.status()
      setCloudStatus(status)
      setToast({
        id: Date.now(),
        kind: 'success',
        message: `Google Drive conectado (${status.cloudEmail ?? 'cuenta de Google'}).`
      })
      // Upload anything that was waiting for a Drive token.
      await handleCloudSyncNow()
    } catch (error) {
      const code = (error as { code?: string } | null)?.code
      const message = error instanceof Error ? error.message : String(error)
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        message.includes('cancelada') ||
        message.includes('cerró la ventana')
      ) {
        // The user closed the Google window; not an error worth surfacing.
        try { setCloudStatus(await window.api.cloud.status()) } catch {}
        return
      }
      console.error('Google sign-in failed:', error)
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo conectar Google Drive.'
      })
    }
  }, [handleCloudSyncNow, accessStatus?.email])

  const handleCloudSignOut = useCallback(async (): Promise<void> => {
    await window.api.cloud.signOut()
    const status = await window.api.cloud.status()
    setCloudStatus(status)
    try {
      setPlaylists(sortPlaylistsForUi(await window.api.playlists.list()))
    } catch {
      // Keep the previous playlists if refresh fails.
    }
    setToast({ id: Date.now(), kind: 'success', message: 'Sesión cerrada en la nube.' })
  }, [])

  const handleCloudAutoSync = useCallback(async (enabled: boolean): Promise<void> => {
    const status = enabled
      ? await window.api.cloud.startAutoSync(60_000)
      : await window.api.cloud.stopAutoSync()
    setCloudStatus(status)
    setToast({
      id: Date.now(),
      kind: 'success',
      message: enabled
        ? 'Sincronización automática activada (cada 60 s).'
        : 'Sincronización automática desactivada.'
    })
  }, [])

  useEffect(() => {
    let disposed = false
    void window.api.cloud
      .status()
      .then(async (status) => {
        if (disposed) return
        setCloudStatus(status)
        if (status.userId) {
          try {
            const nextPlaylists = await window.api.playlists.list()
            if (!disposed) setPlaylists(nextPlaylists)
          } catch {
            // Keep previous playlists if refresh fails.
          }
        }
      })
      .catch(() => {
        // Cloud status is optional; keep the local-first view when it is unavailable.
      })
    const unsubscribe = window.api.cloud.onSyncProgress((progress) => {
      setCloudProgress(progress)
      if (progress.phase === 'done') {
        void window.api.playlists.list().then(setPlaylists).catch(() => {})
        void window.api.playlists.listFolders().then(setPlaylistFolders).catch(() => {})
        void window.api.library.getFolders().then(setFolders).catch(() => {})
      }
    })
    const unsubscribeStatus = window.api.cloud.onStatus((status) => {
      if (disposed) return
      setCloudStatus(status)
      if (status.status === 'synced') {
        void window.api.playlists.list().then(setPlaylists).catch(() => {})
        void window.api.playlists.listFolders().then(setPlaylistFolders).catch(() => {})
        void window.api.library.getFolders().then(setFolders).catch(() => {})
      }
    })
    return () => {
      disposed = true
      unsubscribe()
      unsubscribeStatus()
    }
  }, [])

  const loadTracks = useCallback(
    async (term: string, offset = 0, append = false): Promise<void> => {
      setLoading(true)
      try {
        const folderPath = collectionKind === 'folder' ? activeFolder?.path ?? null : null
        const page = await window.api.library.getTracks(term, PAGE_SIZE, offset, folderPath)
        setTracks((previous) => (append ? [...previous, ...page.tracks] : page.tracks))
        setTotal(page.total)
      } catch (error) {
        setToast({
          id: Date.now(),
          kind: 'error',
          message: error instanceof Error ? error.message : 'No se pudo cargar la biblioteca.'
        })
      } finally {
        setLoading(false)
      }
    },
    [collectionKind, activeFolder]
  )

  useEffect(() => {
    void loadTracks(query, 0, false)
  }, [loadTracks, query])

  const closeToast = useCallback(() => setToast(null), [])

  const showError = useCallback((message: string): void => {
    setToast({ id: Date.now(), kind: 'error', message })
  }, [])

  const updateSelectedTracks = useCallback(
    async (
      patch: { isFavourite?: boolean; trackColor?: string | null },
      message: string
    ): Promise<void> => {
      const targets = trackMenu?.tracks ?? []
      if (targets.length === 0) return
      setTrackMenu(null)
      try {
        await Promise.all(
          targets.map((track) => window.api.library.updateTrackMeta(track.id, patch))
        )
        if (activePlaylistId) {
          setPlaylistTracks(await window.api.playlists.getTracks(activePlaylistId))
        } else {
          await loadTracks(query, 0, false)
        }
        setPlaylists(sortPlaylistsForUi(await window.api.playlists.list()))
        setToast({ id: Date.now(), kind: 'success', message })
      } catch (error) {
        showError(
          error instanceof Error ? error.message : 'No se pudieron actualizar los tracks.'
        )
      }
    },
    [trackMenu, loadTracks, query, showError, activePlaylistId]
  )

  const toggleFavourite = useCallback(
    async (track: Track): Promise<void> => {
      const next = !Boolean(track.isFavourite)
      try {
        await window.api.library.updateTrackMeta(track.id, { isFavourite: next })
        const apply = (list: Track[]): Track[] =>
          list.map((item) => (item.id === track.id ? { ...item, isFavourite: next } : item))
        setTracks(apply)
        setPlaylistTracks(apply)
        setPlaylists(sortPlaylistsForUi(await window.api.playlists.list()))
      } catch (error) {
        showError(
          error instanceof Error ? error.message : 'No se pudo actualizar el favorito.'
        )
      }
    },
    [showError]
  )

  useEffect(() => {
    void loadStats()
  }, [loadStats])

  useEffect(() => {
    if (!trackMenu && !folderMenu && !playlistCtxMenu && !playlistFolderCtxMenu) return
    const close = (): void => {
      setTrackMenu(null)
      setFolderMenu(null)
      setPlaylistCtxMenu(null)
      setPlaylistFolderCtxMenu(null)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [trackMenu, folderMenu, playlistCtxMenu, playlistFolderCtxMenu])

  useEffect(() => {
    void window.api.playlists
      .list()
      .then(setPlaylists)
      .catch(() => {
        // Playlists are optional; keep the empty state if the DB is not ready.
      })
  }, [])

  useEffect(() => {
    void loadFolders()
  }, [loadFolders])

  useEffect(() => {
    void loadPlaylistFolders()
  }, [loadPlaylistFolders])

  useEffect(() => {
    return window.api.library.onImportProgress((next) => setProgress(next))
  }, [])

  useEffect(() => {
    return window.api.library.onAnalysisProgress((next) => {
      setAnalysisProgress(next.phase === 'done' ? null : next)
    })
  }, [])

  useEffect(() => {
    return window.api.library.onLibraryChanged(() => {
      void loadStats()
      void loadTracks(query, 0, false)
    })
  }, [loadStats, loadTracks, query])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        searchRef.current?.focus()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    if (!selectedTrackId) return

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setSelectedTrackId(null)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedTrackId])

  const handleSelectAllVisible = useCallback((): void => {
    const source = collectionKind === 'playlist' ? playlistTracks : tracks
    setSelectedTrackIds(source.map((track) => track.id))
  }, [collectionKind, playlistTracks, tracks])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      const inField = tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable
      if (active !== 'library') return

      const mod = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()

      if (key === 'escape') {
        setSelectedTrackIds([])
        setSelectedTrackId(null)
        setTrackMenu(null)
        if (inField) (target as HTMLElement | null)?.blur()
        return
      }

      if (inField) return

      if (mod && key === 'f') {
        event.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
        return
      }

      if (mod && key === 'a') {
        event.preventDefault()
        handleSelectAllVisible()
        return
      }

      if (mod && key === 'n') {
        event.preventDefault()
        void handleCreatePlaylist('Nueva playlist')
        return
      }

      if (mod && key === 'p') {
        event.preventDefault()
        const ids = selectedTrackIds.length > 0 ? selectedTrackIds : selectedTrackId ? [selectedTrackId] : []
        const source = collectionKind === 'playlist' ? playlistTracks : tracks
        const selected = source.filter((t) => ids.includes(t.id))
        if (selected.length > 0) {
          setTrackMenu({
            tracks: selected,
            x: Math.max(24, window.innerWidth / 2 - 140),
            y: Math.max(80, window.innerHeight / 2 - 120)
          })
        }
        return
      }

      if (mod && key === 'i') {
        event.preventDefault()
        if (!selectedTrackId && selectedTrackIds.length === 1) {
          setSelectedTrackId(selectedTrackIds[0])
        }
        return
      }

      if (key === 'delete' || key === 'backspace') {
        const ids = selectedTrackIds.length > 0 ? selectedTrackIds : selectedTrackId ? [selectedTrackId] : []
        const source = collectionKind === 'playlist' ? playlistTracks : tracks
        const selected = source.filter((t) => ids.includes(t.id))
        if (selected.length > 0) {
          event.preventDefault()
          setTrackDeleteTarget(selected)
        }
        return
      }

      // When the player is open, let the player handle transport/navigation keys.
      if (playerTrackId) return

      if (key === 'arrowdown' || key === 'arrowup') {
        event.preventDefault()
        const source = collectionKind === 'playlist' ? playlistTracks : tracks
        if (source.length === 0) return
        const currentId = selectedTrackId ?? selectedTrackIds[0] ?? null
        const currentIndex = currentId ? source.findIndex((t) => t.id === currentId) : -1
        const nextIndex =
          key === 'arrowdown'
            ? Math.min(source.length - 1, currentIndex < 0 ? 0 : currentIndex + 1)
            : Math.max(0, currentIndex < 0 ? 0 : currentIndex - 1)
        const next = source[nextIndex]
        if (next) {
          setSelectedTrackId(next.id)
          setSelectedTrackIds([next.id])
        }
        return
      }

      if (key === 'enter') {
        const id = selectedTrackId ?? (selectedTrackIds.length === 1 ? selectedTrackIds[0] : null)
        if (id) {
          event.preventDefault()
          setSelectedTrackId(id)
          setSelectedTrackIds([id])
          setPlayerTrackId(id)
          if (loadSettings().autoPlay) setPlayerAutoplayNonce((n) => n + 1)
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, collectionKind, handleCreatePlaylist, handleSelectAllVisible, playerTrackId, playlistTracks, selectedTrackId, selectedTrackIds, tracks])

  const handleCreatePlaylistFolder = async (rawName: string): Promise<boolean> => {
    const name = rawName.trim()
    if (!name) {
      setToast({ id: Date.now(), kind: 'error', message: 'Escribe un nombre para la carpeta.' })
      return false
    }
    try {
      setPlaylistFolders(await window.api.playlists.createFolder(name))
      setToast({ id: Date.now(), kind: 'success', message: `Carpeta "${name}" creada.` })
      return true
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo crear la carpeta.'
      })
      return false
    }
  }

  const handleMovePlaylistToFolder = async (playlistId: string, folderId: string | null): Promise<void> => {
    try {
      setPlaylists(await window.api.playlists.setFolder(playlistId, folderId))
      setPlaylistFolders(await window.api.playlists.listFolders())
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo mover la playlist.'
      })
    }
  }

  const handleRefreshPlaylists = async (): Promise<void> => {
    try {
      const [nextPlaylists, nextFolders] = await Promise.all([
        window.api.playlists.list(),
        window.api.playlists.listFolders()
      ])
      setPlaylists(nextPlaylists)
      setPlaylistFolders(nextFolders)
      if (activePlaylistId) {
        setPlaylistTracks(await window.api.playlists.getTracks(activePlaylistId))
      }
      setToast({ id: Date.now(), kind: 'success', message: 'Playlists actualizadas.' })
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo refrescar las playlists.'
      })
    }
  }

  const maybeAutoExport = useCallback(async (): Promise<void> => {
    const s = loadSettings()
    if (!s.autoExport || !s.autoExportFolder) return
    try {
      await window.api.library.autoExport({ folderPath: s.autoExportFolder, format: s.autoExportFormat })
    } catch {
      // best-effort auto export
    }
  }, [])

  const refreshPlaylistsSilently = useCallback(async (): Promise<void> => {
    try {
      const next = sortPlaylistsForUi(await window.api.playlists.list())
      setPlaylists(next)
      if (activePlaylistId) {
        setPlaylistTracks(await window.api.playlists.getTracks(activePlaylistId))
      }

      // Auto-download for download-enabled smart playlists when their content changes.
      const enabledSmart = next.filter((p) => p.isSmart && playlistDownloads.has(p.id))
      for (const pl of enabledSmart) {
        try {
          const smartTracks = await window.api.playlists.getTracks(pl.id)
          for (const t of smartTracks) {
            if (t.driveFileId && !t.filePath) {
              try { await window.api.library.downloadTrack(t.id) } catch { /* best-effort */ }
            }
          }
        } catch {
          /* best-effort */
        }
      }
    } catch {
      // Ignore background refresh errors; the next manual refresh will retry.
    }
  }, [activePlaylistId, playlistDownloads])

  const handleRefreshFolders = async (): Promise<void> => {
    try {
      await Promise.all([loadFolders(), loadStats(), loadTracks(query, 0, false)])
      setToast({ id: Date.now(), kind: 'success', message: 'Carpetas actualizadas.' })
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo refrescar las carpetas.'
      })
    }
  }

  const handleDeletePlaylistFolder = (id: string): void => {
    const folder = playlistFolders.find((f) => f.id === id)
    if (folder) setPlaylistDeleteTarget({ playlists: [], folders: [folder] })
  }

  const handleBulkDeleteSidebar = (selection: {
    playlists: string[]
    folders: string[]
  }): void => {
    const pls = playlists.filter((p) => selection.playlists.includes(p.id))
    const flds = playlistFolders.filter((f) => selection.folders.includes(f.id))
    if (pls.length > 0 || flds.length > 0) {
      setPlaylistDeleteTarget({ playlists: pls, folders: flds })
    }
  }

  const handleCreateLibraryFolder = async (parentPath: string, name: string): Promise<void> => {
    try {
      await window.api.library.createFolder(parentPath, name)
      await loadFolders()
      setToast({ id: Date.now(), kind: 'success', message: `Carpeta "${name}" creada.` })
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo crear la carpeta.'
      })
    }
  }

  const handleImport = useCallback(async (options?: { importFoldersAsPlaylists?: boolean }): Promise<boolean> => {
    if (importing) return false

    const folder = await window.api.library.pickFolder()
    if (!folder) return false

    setImporting(true)
    setProgress({ phase: 'scanning', processed: 0, total: 0 })

    try {
      const s = loadSettings()
      const summary = await window.api.library.importFolder(folder, {
        excludeTracksUnder10s: s.excludeTracksUnder10s,
        importFoldersAsPlaylists: options?.importFoldersAsPlaylists ?? s.importFoldersAsPlaylists
      })
      const parts = [
        `${summary.imported.toLocaleString('es-MX')} nuevos`,
        `${summary.updated.toLocaleString('es-MX')} actualizados`
      ]
      if (summary.failed > 0) parts.push(`${summary.failed.toLocaleString('es-MX')} con error`)

      setToast({
        id: Date.now(),
        kind: summary.failed > 0 ? 'error' : 'success',
        message: `${parts.join(' · ')} (${summary.total.toLocaleString('es-MX')} archivos)`
      })

      await Promise.all([loadStats(), loadTracks(query, 0, false), loadFolders()])
      await refreshPlaylistsSilently()
      void maybeAutoExport()
      if (cloudStatus?.userId) void window.api.cloud.syncNow()
      return true
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo importar la carpeta.'
      })
      return false
    } finally {
      setImporting(false)
      setProgress(null)
    }
  }, [importing, loadStats, loadTracks, query, refreshPlaylistsSilently, cloudStatus?.userId])

  const handleLoadMore = useCallback((): void => {
    void loadTracks(query, tracks.length, true)
  }, [loadTracks, query, tracks.length])

  const handleToggleSelect = useCallback((id: string): void => {
    setSelectedTrackIds((previous) =>
      previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id]
    )
  }, [])

  const handleToggleAll = useCallback(
    (checked: boolean): void => {
      setSelectedTrackIds(checked ? tracks.map((track) => track.id) : [])
    },
    [tracks]
  )

  const handleReveal = useCallback(async (id: string): Promise<void> => {
    try {
      await window.api.library.revealTrack(id)
    } catch {
      // Ignore reveal errors; the file may have been moved.
    }
  }, [])

  const handleAnalyze = useCallback(async (): Promise<void> => {
    if (analyzing) return

    setAnalyzing(true)
    setAnalysisProgress({ phase: 'starting', index: 0, total: 0 })

    try {
      const s = loadSettings()
      const summary = await window.api.library.analyzeTracks(null, false, {
        simultaneousAnalysis: s.simultaneousAnalysis,
        bpmDetectionRange: s.bpmDetectionRange,
        keyAnalysis: s.keyAnalysis,
        autoAddCueOnFirstBeat: s.autoAddCueOnFirstBeat,
        fetchOnlineMetadata: s.fetchOnlineMetadata
      })

      if (summary.total === 0 && summary.metadata === 0 && summary.artwork === 0) {
        setToast({ id: Date.now(), kind: 'success', message: 'Todo está analizado.' })
      } else {
        const parts: string[] = []
        if (summary.total > 0) {
          parts.push(`${summary.analyzed.toLocaleString('es-MX')} analizados`)
        }
        if (summary.metadata > 0) {
          parts.push(
            `${summary.metadata.toLocaleString('es-MX')} con metadatos completados`
          )
        }
        if (summary.artwork > 0) {
          parts.push(`${summary.artwork.toLocaleString('es-MX')} con carátula`)
        }
        if (summary.failed > 0) {
          parts.push(`${summary.failed.toLocaleString('es-MX')} con error`)
        }
        if (parts.length === 0) parts.push('Sin cambios')
        setToast({
          id: Date.now(),
          kind: summary.failed > 0 ? 'error' : 'success',
          message: parts.join(' · ')
        })
        setAnalysisVersion((version) => version + 1)
        await Promise.all([loadStats(), loadTracks(query, 0, false)])
        await refreshPlaylistsSilently()
        void maybeAutoExport()
      }
    } catch (error) {
      showError(error instanceof Error ? error.message : 'No se pudo analizar la biblioteca.')
    } finally {
      setAnalyzing(false)
      setAnalysisProgress(null)
    }
  }, [analyzing, loadStats, loadTracks, query, showError, refreshPlaylistsSilently])

  const handleDownloadTrack = useCallback(async (trackId: string): Promise<void> => {
    try {
      await window.api.library.downloadTrack(trackId)
      await loadTracks(query, 0, false)
      setToast({ id: Date.now(), kind: 'success', message: 'Track descargado desde la nube.' })
    } catch (error) {
      showError(error instanceof Error ? error.message : 'No se pudo descargar el track.')
    }
  }, [loadTracks, query, showError])

  const handleTrackChanged = useCallback(async (): Promise<void> => {
    await Promise.all([
      loadStats(),
      loadTracks(query, 0, false),
      refreshPlaylistsSilently()
    ])
  }, [loadStats, loadTracks, query, refreshPlaylistsSilently])

  return (
    <div className={playerTrackId ? 'app detail-open' : 'app'}>
      <aside className="sidebar">
        <div className="brand">
          <BrandMark />
          <div>
            <strong>{APP_NAME}</strong>
            <span>v{APP_VERSION} · alpha</span>
          </div>
        </div>

        <nav className="nav" aria-label="Navegación principal">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.id === active ? 'active' : undefined}
              aria-current={item.id === active ? 'page' : undefined}
              onClick={() => {
                if (item.id === 'settings') setSettingsSection('account')
                setActive(item.id)
              }}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
              {item.soon ? <em className="nav-badge">{item.soon}</em> : null}
            </button>
          ))}
        </nav>

        <CollectionSidebar
          stats={stats}
          folders={folders}
          kind={collectionKind}
          activeFolderPath={activeFolder?.path ?? null}
          onSelectAll={handleSelectAllTracks}
          onSelectRecent={handleSelectRecent}
          onSelectFolder={handleSelectFolder}
          onCreateFolder={(parentPath, name) => handleCreateLibraryFolder(parentPath, name)}
          onRefreshFolders={() => handleRefreshFolders()}
          onFolderContextMenu={(node, x, y) => { setTrackMenu(null); setPlaylistCtxMenu(null); setPlaylistFolderCtxMenu(null); setFolderMenu({ node, x, y }) }}
        />

        <PlaylistPanel
          playlists={playlists}
          folders={playlistFolders}
          kind={collectionKind}
          activePlaylistId={activePlaylistId}
          selectedCount={selectedTrackIds.length}
          creating={creatingPlaylist}
          onStartCreate={() => setCreatingPlaylist(true)}
          onCancelCreate={() => setCreatingPlaylist(false)}
          onCreate={handleCreatePlaylist}
          onCreateFolder={handleCreatePlaylistFolder}
          onCreateSmartPlaylist={() => setSmartModal({})}
          onSelect={(id) => {
            setActive('library')
            void handleSelectPlaylist(id)
          }}
          onRename={handleRenamePlaylist}
          onDelete={(id) => void handleDeletePlaylist(id)}
          onAddSelected={(id) => void handleAddSelectedToPlaylist(id)}
          onMoveToFolder={(playlistId, folderId) => void handleMovePlaylistToFolder(playlistId, folderId)}
          onDeleteFolder={(id) => void handleDeletePlaylistFolder(id)}
          onBulkDelete={(selection) => void handleBulkDeleteSidebar(selection)}
          onSelectAll={handleSelectAllVisible}
          onRefreshPlaylists={() => void handleRefreshPlaylists()}
          onPlaylistContextMenu={(id, x, y) => { setTrackMenu(null); setFolderMenu(null); setPlaylistFolderCtxMenu(null); setPlaylistCtxMenu({ id, x, y }) }}
          onFolderContextMenu={(id, x, y) => { setTrackMenu(null); setFolderMenu(null); setPlaylistCtxMenu(null); setPlaylistFolderCtxMenu({ id, x, y }) }}
          onNotify={(kind, message) => setToast({ id: Date.now(), kind, message })}
        />

        <div className="sidebar-card">
          <span className={`status-dot ${cloudStatus?.driveConnected ? 'online' : ''}`} />
          <div>
            <strong>
              {cloudStatus?.driveConnected
                ? 'Nube conectada'
                : cloudStatus?.userId
                  ? 'Nube conectada (sin Drive)'
                  : 'Modo local'}
            </strong>
            <p>
              {cloudStatus?.driveConnected
                ? 'Tu biblioteca se sincroniza con Google Drive.'
                : cloudStatus?.userId
                  ? 'Metadatos sincronizados. Conecta Google Drive para subir audio.'
                  : 'Sesión iniciada. Conecta la nube en Ajustes cuando quieras sincronizar.'}
            </p>
          </div>
        </div>
      </aside>

      <div className="content">
        <header className="topbar">
          <div>
            <span className="eyebrow">SetForge / {current.label}</span>
            <h1>{current.label}</h1>
          </div>
          <div className="topbar-actions">
            <label className="search">
              <Icon name="search" size={16} />
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => handleQueryChange(event.target.value)}
                placeholder="Buscar título, artista, álbum…"
                aria-label="Buscar"
              />
              <kbd>Ctrl K</kbd>
            </label>
            <span className={`chip sync-status-chip ${cloudStatus?.userId ? 'online' : 'offline'}`}>
              {cloudStatus?.userId ? (
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 16.2A4.5 4.5 0 0 0 17.5 8h-1.26A6 6 0 1 0 6 16.2" />
                  <path d="m9 16 2 2 4-4" />
                </svg>
              ) : (
                <span className="status-dot" />
              )}
              {cloudStatus?.userId ? 'Sync Online' : 'Sync Offline'}
            </span>
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => void handleAnalyze()}
              disabled={analyzing || stats.tracks === 0}
              title="Analiza BPM, tonalidad, energía y waveform de los tracks pendientes"
            >
              {analyzing ? 'Analizando…' : 'Analizar'}
            </button>
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => {
                setActive('library')
                setCreatingPlaylist(true)
              }}
            >
              Nueva playlist
            </button>
          </div>
        </header>

        {playerTrackId ? (
          <div className={`player-host${active === 'library' ? '' : ' is-hidden'}`}>
            <TrackDetail
              trackId={playerTrackId}
              refreshKey={analysisVersion}
              autoPlayNonce={playerAutoplayNonce}
              onClose={() => setPlayerTrackId(null)}
              onChanged={handleTrackChanged}
              onError={showError}
              queue={(collectionKind === 'playlist' ? playlistTracks : tracks)
                .filter((t) => (cloudStatus?.userId ? true : !(t.driveFileId && !t.filePath)))
                .map((t) => t.id)}
              onSelectTrack={(id) => {
                setSelectedTrackId(id)
                setSelectedTrackIds([id])
                setPlayerTrackId(id)
                if (loadSettings().autoPlay) setPlayerAutoplayNonce((n) => n + 1)
              }}
            />
          </div>
        ) : null}

        <main className="main">
          {getRenderPage()}
        </main>

        <footer className="statusbar">
          <span>
            {APP_NAME} v{APP_VERSION} · Electron {versions?.electron ?? 'dev'} · Chromium{' '}
            {versions?.chrome ?? 'dev'}
          </span>
          <div className="statusbar-right">
            {updateStatus && updateStatus.state !== 'idle' ? (
              <button
                type="button"
                className={`status-update${updateStatus.state === 'available' || updateStatus.state === 'downloaded' ? ' has-update' : ''}${updateStatus.state === 'error' ? ' is-error' : ''}${updateStatus.state === 'not-available' ? ' is-current' : ''}`}
                onClick={() => setUpdatesOpen((open) => !open)}
                title={updateStatus.message ?? 'Actualizaciones'}
              >
                {(updateStatus.state === 'available' || updateStatus.state === 'downloaded') ? <span className="status-update-dot" aria-hidden="true" /> : null}
                <span>
                  {updateStatus.state === 'checking'
                    ? 'Buscando actualización…'
                    : updateStatus.state === 'available'
                      ? `Actualización ${updateStatus.availableVersion ?? ''} disponible`
                      : updateStatus.state === 'downloading'
                        ? `Descargando actualización ${Math.round(updateStatus.downloadPercent ?? 0)}%`
                        : updateStatus.state === 'downloaded'
                          ? `Actualización ${updateStatus.downloadedVersion ?? updateStatus.availableVersion ?? ''} lista`
                          : updateStatus.state === 'error'
                            ? 'Error de actualización'
                            : updateStatus.state === 'not-available'
                              ? `Última versión en uso (v${APP_VERSION})`
                              : 'Actualización'}
                </span>
              </button>
            ) : null}
            <span>{stats.tracks.toLocaleString('es-MX')} tracks · SQLite local</span>
          </div>
        </footer>

        {updatesOpen && updateStatus ? (
          <div className="update-panel" role="dialog" aria-label="Actualización">
            <div className="update-panel-head">
              <strong>Actualización de SetForge</strong>
              <button type="button" className="update-panel-close" onClick={() => setUpdatesOpen(false)}>×</button>
            </div>
            <div className="update-panel-body">
              <p className="update-panel-version">Versión actual: v{APP_VERSION}</p>
              {updateStatus.availableVersion ? (
                <p className="update-panel-version">
                  {updateStatus.state === 'downloaded' ? 'Descargada' : 'Disponible'}: v{updateStatus.availableVersion}
                </p>
              ) : null}
              {updateStatus.state === 'checking' ? <p>Buscando actualizaciones…</p> : null}
              {updateStatus.state === 'not-available' ? <p>Estás usando la última versión (v{APP_VERSION}).</p> : null}
              {updateStatus.state === 'downloading' ? (
                <div className="update-progress">
                  <div className="update-progress-bar">
                    <div className="update-progress-fill" style={{ width: `${Math.max(0, Math.min(100, updateStatus.downloadPercent ?? 0))}%` }} />
                  </div>
                  <p>{Math.round(updateStatus.downloadPercent ?? 0)}%</p>
                </div>
              ) : null}
              {updateStatus.state === 'downloaded' ? (
                <p>La actualización se descargó. Reinicia SetForge para instalarla.</p>
              ) : null}
              {updateStatus.state === 'error' ? (
                <p className="update-panel-error">{updateStatus.message ?? 'No se pudo comprobar la actualización.'}</p>
              ) : null}
            </div>
            <div className="update-panel-actions">
              {updateStatus.state === 'available' ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => { void window.api.updates.download() }}
                >
                  Descargar actualización
                </button>
              ) : null}
              {updateStatus.state === 'downloaded' ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => { void window.api.updates.install() }}
                >
                  Reiniciar e instalar
                </button>
              ) : null}
              {(updateStatus.state === 'error' || updateStatus.state === 'not-available' || updateStatus.state === 'idle') ? (
                <button type="button" className="btn" onClick={() => { void window.api.updates.check() }}>
                  Buscar actualizaciones
                </button>
              ) : null}
              <button type="button" className="btn" onClick={() => { void window.api.updates.openReleasePage() }}>
                Ver en GitHub
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {trackMenu ? (
        <div
          className="track-context-menu"
          style={{ top: trackMenu.y, left: trackMenu.x }}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="track-context-title">
            {trackMenu.tracks.length === 1
              ? trackMenu.tracks[0].title
              : `${trackMenu.tracks.length} tracks seleccionados`}
          </div>
          <div className="track-context-section">
            <div className="track-context-label">Agregar a playlist</div>
            <div className="track-context-playlists">
              {playlists.length === 0 ? (
                <div className="track-context-empty">No hay playlists</div>
              ) : (
                playlists.filter((p) => !p.isSmart).map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    className="track-context-item"
                    onClick={() => {
                      const targets = trackMenu.tracks
                      setTrackMenu(null)
                      void Promise.all(
                        targets.map((t) => window.api.playlists.addTrack(pl.id, t.id))
                      )
                        .then(async () => {
                          setPlaylists(sortPlaylistsForUi(await window.api.playlists.list()))
                          if (activePlaylistId === pl.id) {
                            setPlaylistTracks(await window.api.playlists.getTracks(pl.id))
                          }
                          setToast({
                            id: Date.now(),
                            kind: 'success',
                            message: `${targets.length} track(s) añadidos a la playlist.`
                          })
                          if (playlistDownloads.has(pl.id)) {
                            for (const t of targets) {
                              try { await window.api.library.downloadTrack(t.id) } catch { /* best-effort */ }
                            }
                            await Promise.all([loadStats(), loadTracks(query, 0, false), loadFolders()])
                          }
                        })
                        .catch((error) => {
                          showError(error instanceof Error ? error.message : 'No se pudieron añadir los tracks.')
                        })
                    }}
                  >
                    {pl.name}
                  </button>
                ))
              )}
            </div>
          </div>
          {trackMenu.tracks.some((t) => t.driveFileId && !t.filePath) ? (
            <button
              type="button"
              className="track-context-item"
              onClick={() => {
                const targets = trackMenu.tracks.filter((t) => t.driveFileId && !t.filePath)
                setTrackMenu(null)
                void (async () => {
                  for (const t of targets) {
                    try {
                      await window.api.library.downloadTrack(t.id)
                    } catch {
                      /* continue */
                    }
                  }
                  await loadTracks(query, 0, false)
                  setToast({ id: Date.now(), kind: 'success', message: `${targets.length} track(s) descargados.` })
                })()
              }}
            >
              Descargar local{trackMenu.tracks.length > 1 ? ` (${trackMenu.tracks.filter((t) => t.driveFileId && !t.filePath).length})` : ''}
            </button>
          ) : null}
          <button
            type="button"
            className="track-context-item"
            onClick={() => {
              const allFavourite = trackMenu.tracks.every((t) => Boolean(t.isFavourite))
              void updateSelectedTracks(
                { isFavourite: !allFavourite },
                allFavourite
                  ? `${trackMenu.tracks.length} track(s) quitados de favoritos.`
                  : `${trackMenu.tracks.length} track(s) marcados como favoritos.`
              )
            }}
          >
            {trackMenu.tracks.every((t) => Boolean(t.isFavourite))
              ? 'Quitar de favoritos'
              : 'Marcar como favorito'}
          </button>
          <div className="track-context-section">
            <div className="track-context-label">Color</div>
            <div className="track-color-picker">
              {TRACK_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className="track-color-dot"
                  style={{ background: color }}
                  title={color}
                  onClick={() => void updateSelectedTracks({ trackColor: color }, 'Color actualizado.')}
                />
              ))}
              <button
                type="button"
                className="track-color-dot track-color-none"
                title="Sin color"
                onClick={() => void updateSelectedTracks({ trackColor: null }, 'Color eliminado.')}
              >
                ×
              </button>
            </div>
          </div>
          <button
            type="button"
            className="track-context-item danger"
            onClick={() => {
              setTrackDeleteTarget(trackMenu.tracks)
              setTrackMenu(null)
            }}
          >
            Eliminar...
          </button>
        </div>
      ) : null}

      {folderMenu ? (
        <div
          className="track-context-menu"
          style={{ top: folderMenu.y, left: folderMenu.x }}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="track-context-title">{folderMenu.node.name}</div>
          <div className="track-context-section">
            <div className="track-context-label">Agregar a playlist</div>
            <div className="track-context-playlists">
              {playlists.length === 0 ? (
                <div className="track-context-empty">No hay playlists</div>
              ) : (
                playlists.filter((p) => !p.isSmart).map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    className="track-context-item"
                    onClick={() => {
                      const folderPath = folderMenu.node.path
                      setFolderMenu(null)
                      void (async () => {
                        try {
                          const all: Track[] = []
                          let offset = 0
                          for (;;) {
                            const page = await window.api.library.getTracks('', 1000, offset, folderPath)
                            all.push(...page.tracks)
                            offset += page.tracks.length
                            if (all.length >= page.total || page.tracks.length === 0) break
                          }
                          await Promise.all(all.map((t) => window.api.playlists.addTrack(pl.id, t.id)))
                          setPlaylists(sortPlaylistsForUi(await window.api.playlists.list()))
                          if (activePlaylistId === pl.id) setPlaylistTracks(await window.api.playlists.getTracks(pl.id))
                          setToast({ id: Date.now(), kind: 'success', message: `${all.length} track(s) añadidos a la playlist.` })
                          if (playlistDownloads.has(pl.id)) {
                            for (const t of all) {
                              try { await window.api.library.downloadTrack(t.id) } catch { /* best-effort */ }
                            }
                            await Promise.all([loadStats(), loadTracks(query, 0, false), loadFolders()])
                          }
                        } catch (error) {
                          showError(error instanceof Error ? error.message : 'No se pudieron añadir los tracks.')
                        }
                      })()
                    }}
                  >
                    {pl.name}
                  </button>
                ))
              )}
            </div>
          </div>
          <button
            type="button"
            className="track-context-item"
            onClick={() => {
              const folderPath = folderMenu.node.path
              setFolderMenu(null)
              void (async () => {
                try {
                  const all: Track[] = []
                  let offset = 0
                  for (;;) {
                    const page = await window.api.library.getTracks('', 1000, offset, folderPath)
                    all.push(...page.tracks)
                    offset += page.tracks.length
                    if (all.length >= page.total || page.tracks.length === 0) break
                  }
                  const targets = all.filter((t) => t.driveFileId && !t.filePath)
                  for (const t of targets) {
                    try { await window.api.library.downloadTrack(t.id) } catch { /* continue */ }
                  }
                  await loadTracks(query, 0, false)
                  setToast({ id: Date.now(), kind: 'success', message: `${targets.length} track(s) descargados.` })
                } catch (error) {
                  showError(error instanceof Error ? error.message : 'No se pudieron descargar los tracks.')
                }
              })()
            }}
          >
            Descargar local
          </button>
          <button
            type="button"
            className="track-context-item danger"
            onClick={() => {
              const folderPath = folderMenu.node.path
              setFolderMenu(null)
              void (async () => {
                try {
                  const all: Track[] = []
                  let offset = 0
                  for (;;) {
                    const page = await window.api.library.getTracks('', 1000, offset, folderPath)
                    all.push(...page.tracks)
                    offset += page.tracks.length
                    if (all.length >= page.total || page.tracks.length === 0) break
                  }
                  setFolderDeleteTarget({ node: folderMenu.node, tracks: all })
                } catch (error) {
                  showError(error instanceof Error ? error.message : 'No se pudieron obtener los tracks.')
                }
              })()
            }}
          >
            Eliminar...
          </button>
        </div>
      ) : null}

      {playlistFolderCtxMenu ? (() => {
        const folder = playlistFolders.find((f) => f.id === playlistFolderCtxMenu.id)
        if (!folder) return null
        const close = () => setPlaylistFolderCtxMenu(null)
        const menuTop = Math.min(playlistFolderCtxMenu.y, Math.max(8, window.innerHeight - 200))
        const menuLeft = Math.min(playlistFolderCtxMenu.x, Math.max(8, window.innerWidth - 260))
        const menuMaxH = window.innerHeight - menuTop - 8
        return (
          <div className="track-context-menu" style={{ top: menuTop, left: menuLeft, maxHeight: menuMaxH }} onClick={(e) => e.stopPropagation()}>
            <div className="track-context-title">{folder.name}</div>
            <button type="button" className="track-context-item" onClick={() => { close(); handleSelectAllVisible() }}>Seleccionar todo</button>
            <div className="track-context-sep" />
            <button type="button" className="track-context-item" onClick={() => { close(); void handleCreatePlaylistFolder('Nueva carpeta') }}>Nueva carpeta</button>
            <button type="button" className="track-context-item" onClick={() => { close(); setCreatingPlaylist(true) }}>Nueva playlist</button>
            <button type="button" className="track-context-item" onClick={() => { close(); setSmartModal({}) }}>Nueva Smart Playlist</button>
            <button type="button" className="track-context-item" onClick={() => { close(); void handleRefreshPlaylists() }}>Actualizar Smart Playlists</button>
            <div className="track-context-sep" />
            <button type="button" className="track-context-item" onClick={() => { close(); setToast({ id: Date.now(), kind: 'success', message: 'Subcarpetas: próximamente (modelo plano actual).' }) }}>Nueva subcarpeta</button>
            <button type="button" className="track-context-item" onClick={() => { close(); void (async () => { const ok = await handleCreatePlaylist('Nueva playlist'); if (ok) { const pls = await window.api.playlists.list(); const created = pls.find(p => p.name === 'Nueva playlist' && !p.folderId); if (created) await handleMovePlaylistToFolder(created.id, folder.id) } })() }}>Nueva playlist en carpeta</button>
            <button type="button" className="track-context-item" onClick={() => { close(); setToast({ id: Date.now(), kind: 'success', message: 'Renombrar carpeta: próximamente.' }) }}>Renombrar carpeta</button>
            <button type="button" className="track-context-item" onClick={() => { close(); setToast({ id: Date.now(), kind: 'success', message: 'Duplicar: próximamente.' }) }}>Duplicar</button>
            <div className="track-context-sep" />
            <button type="button" className="track-context-item danger" onClick={() => { close(); handleBulkDeleteSidebar({ playlists: [], folders: [folder.id] }) }}>Eliminar carpeta</button>
          </div>
        )
      })() : null}

      {playlistCtxMenu ? (() => {
        const pl = playlists.find((p) => p.id === playlistCtxMenu.id)
        if (!pl) return null
        const close = () => setPlaylistCtxMenu(null)
        const downloading = playlistDownloads.has(pl.id)
        const menuTop = Math.min(playlistCtxMenu.y, Math.max(8, window.innerHeight - 200))
        const menuLeft = Math.min(playlistCtxMenu.x, Math.max(8, window.innerWidth - 280))
        const menuMaxH = window.innerHeight - menuTop - 8
        return (
          <div className="track-context-menu" style={{ top: menuTop, left: menuLeft, maxHeight: menuMaxH }} onClick={(e) => e.stopPropagation()}>
            <div className="track-context-title">{pl.name}</div>
            {pl.isSmart ? (
              <>
                <button
                  type="button"
                  className="track-context-item"
                  onClick={() => {
                    close()
                    void (async () => {
                      try {
                        const rules = await window.api.playlists.getSmartRules(pl.id)
                        setSmartModal({ id: pl.id, name: pl.name, rules })
                      } catch (error) {
                        showError(error instanceof Error ? error.message : 'No se pudieron cargar las reglas.')
                      }
                    })()
                  }}
                >
                  Editar Smart Playlist
                </button>
                <div className="track-context-sep" />
              </>
            ) : null}
            <button
              type="button"
              className="track-context-item track-context-toggle"
              onClick={() => {
                close()
                setPlaylistDownloadDialog({ id: pl.id, name: pl.name, next: !downloading })
              }}
            >
              <span>Descargar</span>
              <span className={`menu-toggle${downloading ? ' on' : ''}`}><span className="menu-toggle-knob" /></span>
            </button>
            <div className="track-context-sep" />
            <button type="button" className="track-context-item" onClick={() => { close(); handleSelectAllVisible() }}>Seleccionar todo</button>
            <div className="track-context-sep" />
            <button type="button" className="track-context-item" onClick={() => { close(); void handleCreatePlaylistFolder('Nueva carpeta') }}>Nueva carpeta</button>
            <button type="button" className="track-context-item" onClick={() => { close(); setCreatingPlaylist(true) }}>Nueva playlist</button>
            <button type="button" className="track-context-item" onClick={() => { close(); setSmartModal({}) }}>Nueva Smart Playlist</button>
            <button type="button" className="track-context-item" onClick={() => { close(); void handleRefreshPlaylists() }}>Actualizar Smart Playlists</button>
            <div className="track-context-sep" />
            <button type="button" className="track-context-item" onClick={() => { close(); setToast({ id: Date.now(), kind: 'success', message: 'Subcarpetas: próximamente (modelo plano actual).' }) }}>Nueva subcarpeta</button>
            <button type="button" className="track-context-item" onClick={() => { close(); void (async () => { if (!pl.folderId) { setToast({ id: Date.now(), kind: 'error', message: 'Esta playlist no está en una carpeta.' }); return } const ok = await handleCreatePlaylist('Nueva playlist'); if (ok) { const pls = await window.api.playlists.list(); const created = pls.find(p => p.name === 'Nueva playlist' && !p.folderId); if (created) await handleMovePlaylistToFolder(created.id, pl.folderId) } })() }}>Nueva playlist en carpeta</button>
            <div className="track-context-sep" />
            <button type="button" className="track-context-item" onClick={() => { close(); const name = window.prompt('Renombrar playlist', pl.name); if (name && name.trim() && name.trim() !== pl.name) void handleRenamePlaylist(pl.id, name.trim()) }}>Renombrar lista</button>
            <button type="button" className="track-context-item" onClick={() => { close(); void (async () => { try { setPlaylists(await window.api.playlists.duplicate(pl.id)); setToast({ id: Date.now(), kind: 'success', message: `Playlist "${pl.name}" duplicada.` }) } catch (error) { showError(error instanceof Error ? error.message : 'No se pudo duplicar la playlist.') } })() }}>Duplicar</button>
            <button type="button" className="track-context-item" onClick={() => { close(); setToast({ id: Date.now(), kind: 'success', message: 'Guardar PDF: próximamente.' }) }}>Guardar lista de pistas (PDF)</button>
            <button type="button" className="track-context-item" onClick={() => { close(); setActive('export') }}>Exportar lista</button>
            <div className="track-context-sep" />
            <button type="button" className="track-context-item" onClick={() => { close(); void handleAnalyze() }}>Re-analizar pistas</button>
            <button type="button" className="track-context-item" onClick={() => { close(); void handleCloudSyncNow() }}>Subir pistas</button>
            <div className="track-context-sep" />
            <button type="button" className="track-context-item danger" onClick={() => { close(); void handleDeletePlaylist(pl.id) }}>Eliminar lista</button>
          </div>
        )
      })() : null}

      {playlistDownloadDialog ? (() => {
        const dialog = playlistDownloadDialog
        const turningOn = dialog.next
        return (
          <div className="modal-backdrop" onClick={() => setPlaylistDownloadDialog(null)}>
            <div className="modal-card" onClick={(event) => event.stopPropagation()}>
              <h3>{turningOn ? 'Descargar pistas de la lista' : 'Detener descargas de la lista'}</h3>
              <p className="modal-copy">
                {turningOn
                  ? `Se descargarán las pistas de "${dialog.name}" que estén en la nube y falten en este equipo. Puede tardar y requiere espacio en disco.`
                  : `Se desactivará la descarga automática para "${dialog.name}". Las descargas que ya existen no se eliminarán.`}
              </p>
              <div className="modal-actions">
                <button className="btn btn-ghost" type="button" onClick={() => setPlaylistDownloadDialog(null)}>
                  CANCELAR
                </button>
                <button
                  className={`btn ${turningOn ? 'btn-primary' : 'btn-danger'}`}
                  type="button"
                  onClick={() => {
                    setPlaylistDownloadDialog(null)
                    setPlaylistDownloads((prev) => {
                      const next = new Set(prev)
                      if (turningOn) next.add(dialog.id)
                      else next.delete(dialog.id)
                      return next
                    })
                    if (!turningOn) {
                      setToast({ id: Date.now(), kind: 'success', message: `Descarga desactivada para "${dialog.name}".` })
                      return
                    }
                    void (async () => {
                      try {
                        const tracks = await window.api.playlists.getTracks(dialog.id)
                        let downloaded = 0
                        for (const t of tracks) {
                          const needsAudio = t.driveFileId && !t.filePath
                          const needsArt = t.driveArtworkId && !t.artworkPath
                          const needsWf = t.driveWaveformId && !t.waveform
                          if (needsAudio || needsArt || needsWf) {
                            try { await window.api.library.downloadTrack(t.id); if (needsAudio) downloaded += 1 } catch { /* continue */ }
                          }
                        }
                        await Promise.all([loadStats(), loadTracks(query, 0, false), loadFolders()])
                        await refreshPlaylistsSilently()
                        setToast({ id: Date.now(), kind: 'success', message: `Descarga de "${dialog.name}" completada: ${downloaded} track(s).` })
                      } catch (error) {
                        showError(error instanceof Error ? error.message : 'No se pudieron descargar las pistas de la lista.')
                      }
                    })()
                  }}
                >
                  {turningOn ? 'DESCARGAR' : 'APAGAR'}
                </button>
              </div>
            </div>
          </div>
        )
      })() : null}

      {smartModal ? (
        <SmartPlaylistModal
          initialName={smartModal.name ?? ''}
          initialRules={smartModal.rules ?? null}
          playlists={playlists.map((p) => ({ id: p.id, name: p.name }))}
          onClose={() => setSmartModal(null)}
          onSave={async (name, rules) => {
            try {
              if (smartModal.id) {
                setPlaylists(await window.api.playlists.updateSmart(smartModal.id, { name, rules }))
                if (activePlaylistId === smartModal.id) {
                  setPlaylistTracks(await window.api.playlists.getTracks(smartModal.id))
                }
              } else {
                setPlaylists(await window.api.playlists.createSmart(name, rules))
              }
              setSmartModal(null)
              setToast({ id: Date.now(), kind: 'success', message: `Smart Playlist "${name}" guardada.` })
            } catch (error) {
              showError(error instanceof Error ? error.message : 'No se pudo guardar la Smart Playlist.')
            }
          }}
        />
      ) : null}

      {trackDeleteTarget ? (
        <TrackDeleteDialog
          tracks={trackDeleteTarget}
          isCloudSynced={Boolean(cloudStatus?.userId) && (cloudStatus?.status === 'synced' || cloudStatus?.status === 'syncing')}
          onClose={() => setTrackDeleteTarget(null)}
          onConfirm={async (opts) => {
            try {
              const ids = trackDeleteTarget.map((t) => t.id)
              for (const id of ids) {
                await window.api.library.deleteTrack(id, opts)
              }
              setTrackDeleteTarget(null)
              setSelectedTrackId((current) => (current && ids.includes(current) ? null : current))
              setPlayerTrackId((current) => (current && ids.includes(current) ? null : current))
              setSelectedTrackIds((current) => current.filter((id) => !ids.includes(id)))
              await Promise.all([loadStats(), loadTracks(query, 0, false), loadFolders()])
              await refreshPlaylistsSilently()
              setToast({
                id: Date.now(),
                kind: 'success',
                message: ids.length === 1 ? 'Track eliminado.' : `${ids.length} tracks eliminados.`
              })
            } catch (error) {
              showError(error instanceof Error ? error.message : 'No se pudieron eliminar los tracks.')
            }
          }}
        />
      ) : null}

      {folderDeleteTarget ? (
        <FolderDeleteDialog
          node={folderDeleteTarget.node}
          tracks={folderDeleteTarget.tracks}
          isCloudSynced={Boolean(cloudStatus?.userId) && (cloudStatus?.status === 'synced' || cloudStatus?.status === 'syncing')}
          onClose={() => setFolderDeleteTarget(null)}
          onConfirm={async (opts) => {
            try {
              const ids = folderDeleteTarget.tracks.map((t) => t.id)
              const cloud = Boolean(cloudStatus?.userId) && (cloudStatus?.status === 'synced' || cloudStatus?.status === 'syncing')
              if (opts.mode === 'cloud-only') {
                for (const id of ids) await window.api.library.cloudDeleteTrack(id)
                setFolderDeleteTarget(null)
                setToast({ id: Date.now(), kind: 'success', message: `Eliminación en nube encolada para ${ids.length} track(s).` })
                return
              }
              if (opts.mode === 'remove-local') {
                let cleared = 0
                for (const t of folderDeleteTarget.tracks) {
                  if (t.driveFileId && t.filePath) {
                    await window.api.library.clearLocalTrack(t.id)
                    cleared += 1
                  }
                }
                await window.api.library.excludeFolder(folderDeleteTarget.node.path)
                setFolderDeleteTarget(null)
                await Promise.all([loadStats(), loadTracks(query, 0, false), loadFolders()])
                setToast({ id: Date.now(), kind: 'success', message: `Local quitado en ${cleared} track(s). Siguen en nube.` })
                return
              }
              for (const id of ids) {
                await window.api.library.deleteTrack(id, { cloud, deleteFile: false })
              }
              if (opts.mode === 'app+device') {
                await window.api.library.deleteFolder(folderDeleteTarget.node.path)
              } else {
                await window.api.library.excludeFolder(folderDeleteTarget.node.path)
              }
              setFolderDeleteTarget(null)
              setSelectedTrackId((current) => (current && ids.includes(current) ? null : current))
              setPlayerTrackId((current) => (current && ids.includes(current) ? null : current))
              setSelectedTrackIds((current) => current.filter((id) => !ids.includes(id)))
              await Promise.all([loadStats(), loadTracks(query, 0, false), loadFolders()])
              setToast({
                id: Date.now(),
                kind: 'success',
                message: `Carpeta eliminada de la app${cloud ? ' y la nube' : ''}${opts.mode === 'app+device' ? ' y del dispositivo' : ''}.`
              })
            } catch (error) {
              showError(error instanceof Error ? error.message : 'No se pudo eliminar la carpeta.')
            }
          }}
        />
      ) : null}

      {playlistDeleteTarget ? (
        <DeleteConfirmDialog
          title={
            playlistDeleteTarget.playlists.length + playlistDeleteTarget.folders.length === 1
              ? playlistDeleteTarget.folders.length === 1
                ? 'Eliminar carpeta'
                : 'Eliminar playlist'
              : `Eliminar ${playlistDeleteTarget.playlists.length + playlistDeleteTarget.folders.length} elementos`
          }
          label={
            playlistDeleteTarget.playlists.length + playlistDeleteTarget.folders.length === 1 ? (
              <strong>
                {playlistDeleteTarget.folders[0]?.name ?? playlistDeleteTarget.playlists[0]?.name}
              </strong>
            ) : (
              <strong>
                {playlistDeleteTarget.playlists.length} playlist(s), {playlistDeleteTarget.folders.length} carpeta(s)
              </strong>
            )
          }
          isCloudSynced={Boolean(cloudStatus?.userId) && (cloudStatus?.status === 'synced' || cloudStatus?.status === 'syncing')}
          showFileStep={false}
          onClose={() => setPlaylistDeleteTarget(null)}
          onConfirm={async (opts) => {
            try {
              const { playlists: pls, folders: flds } = playlistDeleteTarget
              for (const p of pls) await window.api.playlists.remove(p.id, { cloud: opts.cloud })
              for (const f of flds) await window.api.playlists.removeFolder(f.id, { cloud: opts.cloud })
              const [nextPlaylists, nextFolders] = await Promise.all([
                window.api.playlists.list(),
                window.api.playlists.listFolders()
              ])
              setPlaylists(nextPlaylists)
              setPlaylistFolders(nextFolders)
              if (activePlaylistId && pls.some((p) => p.id === activePlaylistId)) {
                setActivePlaylistId(null)
                setPlaylistTracks([])
                setCollectionKind('all')
              }
              setPlaylistDeleteTarget(null)
              setToast({
                id: Date.now(),
                kind: 'success',
                message: `${pls.length + flds.length} elemento(s) eliminados.`
              })
            } catch (error) {
              showError(error instanceof Error ? error.message : 'No se pudieron eliminar los elementos.')
            }
          }}
        />
      ) : null}

      {toast ? <Toast toast={toast} onClose={closeToast} /> : null}
    </div>
  )
}
