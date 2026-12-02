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
  AnalysisProgress,
  CloudStatus,
  CloudSyncProgress,
  CloudSyncResult,
  ImportProgress,
  LibraryFolder
} from '../../shared/ipc'
import ExportPage from './ExportPage'
import ImportPage from './ImportPage'
import CollectionSidebar from './CollectionSidebar'
import type { CollectionKind } from './CollectionSidebar'
import PlaylistPanel from './PlaylistPanel'
import SettingsPage from './SettingsPage'
import TrackDetail from './TrackDetail'

type IconName =
  | 'library'
  | 'playlist'
  | 'track'
  | 'sync'
  | 'import'
  | 'export'
  | 'settings'
  | 'search'
  | 'folder'
  | 'heart'

/**
 * Google sign-in needs a browser context, so the popup runs in the renderer.
 * The resulting ID token is handed to the main process, where Firebase Auth
 * and Firestore live.
 */
async function requestGoogleIdToken(config: FirebaseSyncConfig): Promise<string> {
  // Load the Firebase Auth SDK only when the user chooses Google sign-in.
  const [{ getApps, initializeApp }, { getAuth, GoogleAuthProvider, signInWithPopup }] =
    await Promise.all([import('firebase/app'), import('firebase/auth')])
  const app =
    getApps().find((existing) => existing.name === 'setforge-renderer') ??
    initializeApp(config, 'setforge-renderer')
  const auth = getAuth(app)
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  const result = await signInWithPopup(auth, provider)
  const credential = GoogleAuthProvider.credentialFromResult(result)
  if (!credential?.idToken) {
    throw new Error('Google no devolvió un token de identidad.')
  }
  return credential.idToken
}

type NavId =
  | 'library'
  | 'tracks'
  | 'sync'
  | 'import'
  | 'export'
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
    id: 'tracks',
    label: 'Tracks',
    icon: 'track',
    phase: 'Fase 2',
    description: 'Waveforms, BPM, tonalidad, energía y cue points por track.'
  },
  {
    id: 'sync',
    label: 'Sync',
    icon: 'sync',
    soon: 'Fase 5',
    phase: 'Fase 5',
    description: 'Sincronización en tiempo real entre equipos y móvil con Firebase.'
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
    id: 'settings',
    label: 'Ajustes',
    icon: 'settings',
    phase: 'Fase 1',
    description: 'Rutas de música, apariencia, cuenta y preferencias de análisis.'
  }
]

function StatsGrid({ stats }: { stats: LibraryStats }): ReactNode {
  const analyzedPercent =
    stats.tracks > 0 ? Math.round((stats.analyzed / stats.tracks) * 100) : 0

  const items = [
    {
      label: 'Tracks',
      value: stats.tracks.toLocaleString('es-MX'),
      hint: stats.tracks === 0 ? 'sin importar todavía' : 'en la biblioteca'
    },
    {
      label: 'Playlists',
      value: stats.playlists.toLocaleString('es-MX'),
      hint: stats.playlists === 0 ? 'crea la primera' : 'listas guardadas'
    },
    {
      label: 'Analizadas',
      value: `${analyzedPercent}%`,
      hint: `${stats.analyzed.toLocaleString('es-MX')} con BPM y key`
    },
    {
      label: 'Duplicados',
      value: '—',
      hint: 'checker pendiente'
    }
  ]

  return (
    <section className="stats" aria-label="Resumen de la biblioteca">
      {items.map((item) => (
        <article className="stat" key={item.label}>
          <span className="stat-label">{item.label}</span>
          <strong className="stat-value">{item.value}</strong>
          <span className="stat-hint">{item.hint}</span>
        </article>
      ))}
    </section>
  )
}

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
  const url = track.artworkPath
    ? `setforge-media://artwork/${encodeURIComponent(track.artworkPath)}`
    : null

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
  onSelect,
  onToggleSelect,
  onToggleAll,
  onReveal,
  onLoadMore
}: {
  tracks: Track[]
  total: number
  loading: boolean
  selectedId: string | null
  selectedIds: string[]
  title?: string
  description?: string
  onSelect: (id: string) => void
  onToggleSelect: (id: string) => void
  onToggleAll: (checked: boolean) => void
  onReveal: (id: string) => void
  onLoadMore: () => void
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
              `${total.toLocaleString('es-MX')} ${total === 1 ? 'track' : 'tracks'} en tu biblioteca · clic para detalles · doble clic para mostrar en la carpeta`}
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
                title={track.filePath}
                onClick={() => onSelect(track.id)}
                onDoubleClick={() => onReveal(track.id)}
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
                    className={`heart-btn${(track.rating ?? 0) > 0 ? ' active' : ''}`}
                    aria-label={`Marcar favorita ${track.title}`}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <Icon name="heart" size={13} />
                  </button>
                </td>
                <td className="col-added">{formatAddedDate(track.addedAt)}</td>
                <td>
                  <span className="track-title">{track.title}</span>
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
                    {track.camelotKey ?? track.musicalKey ?? '—'}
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

function EmptyLibrary({
  onImport,
  importing
}: {
  onImport: () => void
  importing: boolean
}): ReactNode {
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
            Elige una carpeta y SetForge leerá tags, carátulas y duración. Todo se guarda
            en SQLite en tu equipo; nada se sube a la nube todavía.
          </p>
          <div className="hero-actions">
            <button
              className="btn btn-primary"
              type="button"
              onClick={onImport}
              disabled={importing}
            >
              {importing ? 'Importando…' : 'Elegir carpeta'}
            </button>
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

  return (
    <section className="card import-card">
      <div className="import-head">
        <div>
          <strong>
            {scanning
              ? 'Buscando archivos de audio…'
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
                : `Analizando ${progress.index.toLocaleString('es-MX')} / ${progress.total.toLocaleString('es-MX')}`}
          </strong>
          <span>{progress.title ?? 'BPM, tonalidad, energía y waveform'}</span>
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
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([])
  const [collectionKind, setCollectionKind] = useState<CollectionKind>('all')
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null)
  const [playlistTracks, setPlaylistTracks] = useState<Track[]>([])
  const [creatingPlaylist, setCreatingPlaylist] = useState(false)
  const [folders, setFolders] = useState<LibraryFolder[]>([])
  const [playlistFolders, setPlaylistFolders] = useState<PlaylistFolderSummary[]>([])
  const [activeFolder, setActiveFolder] = useState<{ path: string; name: string } | null>(null)

  const [toast, setToast] = useState<ToastMessage | null>(null)
  const [cloudStatus, setCloudStatus] = useState<CloudStatus | null>(null)
  const [cloudSyncResult, setCloudSyncResult] = useState<CloudSyncResult | null>(null)
  const [cloudProgress, setCloudProgress] = useState<CloudSyncProgress | null>(null)
  const [cloudEmail, setCloudEmail] = useState('')
  const [cloudPassword, setCloudPassword] = useState('')
  const [cloudAuthBusy, setCloudAuthBusy] = useState(false)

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

  const handleDeletePlaylist = async (id: string): Promise<void> => {
    try {
      setPlaylists(await window.api.playlists.remove(id))
      setStats(await window.api.library.getStats())
      if (activePlaylistId === id) {
        setActivePlaylistId(null)
        setPlaylistTracks([])
        setCollectionKind('all')
      }
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo eliminar la playlist.'
      })
    }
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
      setPlaylists(await window.api.playlists.list())
      if (activePlaylistId === playlistId) {
        setPlaylistTracks(await window.api.playlists.getTracks(playlistId))
      }
      setToast({
        id: Date.now(),
        kind: 'success',
        message: `${selectedTrackIds.length} track(s) añadidos a la playlist.`
      })
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudieron añadir los tracks.'
      })
    }
  }

  // Helper to determine page based on active tab
  const getRenderPage = () => {
    if (active === 'library') {
      const recentTracks = [...tracks].sort((a, b) => b.addedAt.localeCompare(a.addedAt))
      const visibleTracks =
        collectionKind === 'recent'
          ? recentTracks
          : collectionKind === 'playlist'
            ? playlistTracks
            : collectionKind === 'folder'
              ? tracks
              : tracks
      const visibleTotal =
        collectionKind === 'playlist'
          ? playlistTracks.length
          : collectionKind === 'folder'
            ? total
            : total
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
          <label className="library-search">
            <Icon name="search" size={15} />
            <input
              value={query}
              onChange={(event) => handleQueryChange(event.target.value)}
              placeholder="Buscar en todos los tracks"
              aria-label="Buscar en todos los tracks"
            />
          </label>

          <StatsGrid stats={stats} />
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
            <EmptyLibrary onImport={() => void handleImport()} importing={importing} />
          ) : visibleTracks.length === 0 ? (
            <NoResults query={query} />
          ) : (
            <TrackTable
              tracks={visibleTracks}
              total={visibleTotal}
              loading={loading}
              selectedId={selectedTrackId}
              selectedIds={selectedTrackIds}
              title={title}
              description={description}
              onSelect={setSelectedTrackId}
              onToggleSelect={handleToggleSelect}
              onToggleAll={handleToggleAll}
              onReveal={(id) => void handleReveal(id)}
              onLoadMore={handleLoadMore}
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
    if (active === 'tracks') {
      return (
        <TrackTable
          tracks={tracks}
          total={total}
          loading={loading}
          selectedId={selectedTrackId}
          selectedIds={selectedTrackIds}
          onSelect={setSelectedTrackId}
          onToggleSelect={handleToggleSelect}
          onToggleAll={handleToggleAll}
          onReveal={(id) => void handleReveal(id)}
          onLoadMore={handleLoadMore}
        />
      )
    }
    if (active === 'sync') {
      const cloudBackend = cloudStatus?.backend ?? 'firebase'
      const cloudState = cloudStatus?.status ?? 'local'
      const cloudLastSync = cloudStatus?.lastSyncAt ?? null
      const cloudUserId = cloudStatus?.userId ?? null
      return (
        <section className="card sync-page">
          <header className="library-header">
            <h3>Sync</h3>
          </header>
          <div className="settings-panel">
            <h3>Conexión a la nube</h3>
            <p className="settings-lead">
              Sincronización en tiempo real entre equipos y móvil con Firebase.
            </p>
            <div className="settings-metrics">
              <div>
                <span>Backend</span>
                <strong>{cloudBackend}</strong>
              </div>
              <div>
                <span>Estado</span>
                <strong>{cloudState}</strong>
              </div>
              <div>
                <span>Usuario</span>
                <strong>{cloudStatus?.displayName ?? cloudUserId ?? '—'}</strong>
              </div>
              <div>
                <span>Última sincronización</span>
                <strong>{cloudLastSync ?? '—'}</strong>
              </div>
            </div>
            <div className="settings-actions">
              <button
                className="btn btn-primary"
                type="button"
                onClick={() => void handleCloudSyncNow()}
                disabled={cloudProgress?.phase === 'pushing' || cloudProgress?.phase === 'pulling'}
              >
                {cloudProgress?.phase === 'pushing' || cloudProgress?.phase === 'pulling'
                  ? 'Sincronizando…'
                  : 'Sincronizar ahora'}
              </button>
              <button
                className={`btn ${cloudStatus?.autoSync ? 'btn-primary' : 'btn-ghost'}`}
                type="button"
                onClick={() => void handleCloudAutoSync(!(cloudStatus?.autoSync ?? false))}
              >
                {cloudStatus?.autoSync ? 'Auto-sync activo (60 s)' : 'Activar auto-sync (60 s)'}
              </button>
            </div>
            {cloudUserId ? (
              <div className="settings-actions">
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => void handleCloudSignOut()}
                >
                  Cerrar sesión
                </button>
              </div>
            ) : (
              <div className="settings-actions">
                <input
                  className="settings-input"
                  type="email"
                  placeholder="Correo electrónico"
                  value={cloudEmail}
                  onChange={(event) => setCloudEmail(event.target.value)}
                />
                <input
                  className="settings-input"
                  type="password"
                  placeholder="Contraseña"
                  value={cloudPassword}
                  onChange={(event) => setCloudPassword(event.target.value)}
                />
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={cloudAuthBusy || !cloudEmail.trim() || !cloudPassword}
                  onClick={() => void handleCloudLogin()}
                >
                  {cloudAuthBusy ? 'Iniciando…' : 'Iniciar sesión'}
                </button>
                <button
                  className="btn btn-ghost"
                  type="button"
                  disabled={cloudAuthBusy}
                  onClick={() => void handleCloudGoogleLogin()}
                >
                  Continuar con Google
                </button>
              </div>
            )}
            {!cloudStatus?.config?.apiKey ? (
              <p className="empty-hint">
                Configura Firebase en <code>apps/desktop/.env</code> para activar la nube.
              </p>
            ) : null}
            {cloudSyncResult ? (
              <p className="empty-hint">
                Sincronización completada: {cloudSyncResult.pulled} cambios leídos ·{' '}
                {cloudSyncResult.pushed} enviados · {(cloudSyncResult.durationMs / 1000).toFixed(2)}s
              </p>
            ) : null}
          </div>
        </section>
      )
    }
    if (active === 'settings') {
      return (
        <SettingsPage
          libraryStats={stats}
          onNotify={(kind, message) => setToast({ id: Date.now(), kind, message })}
          onCloudSyncNow={() => void handleCloudSyncNow()}
          onCloudSignIn={(email, password) => void handleCloudSignIn(email, password)}
          onCloudSignOut={() => void handleCloudSignOut()}
        />
      )
    }
    return <Placeholder item={current} />
  }
  const searchRef = useRef<HTMLInputElement>(null)

  const current = NAV_ITEMS.find((item) => item.id === active) ?? NAV_ITEMS[0]
  const versions = window.api?.versions

  const loadStats = useCallback(async (): Promise<void> => {
    try {
      setStats(await window.api.library.getStats())
    } catch {
      // Keep the previous stats if the database is not ready yet.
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
  }, [])

  const handleCloudSignIn = useCallback(async (email: string, password: string): Promise<void> => {
    try {
      const result = await window.api.cloud.signIn(email, password)
      const status = await window.api.cloud.status()
      setCloudStatus(status)
      setToast({ id: Date.now(), kind: 'success', message: `Sesión iniciada (${status.displayName ?? result.userId}).` })
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo iniciar sesión en la nube.'
      })
    }
  }, [])

  const handleCloudLogin = useCallback(async (): Promise<void> => {
    setCloudAuthBusy(true)
    try {
      const result = await window.api.cloud.signIn(cloudEmail.trim(), cloudPassword)
      const status = await window.api.cloud.status()
      setCloudStatus(status)
      setCloudPassword('')
      setToast({ id: Date.now(), kind: 'success', message: `Sesión iniciada (${status.displayName ?? result.userId}).` })
      // Push any local changes that were queued before signing in.
      await handleCloudSyncNow()
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo iniciar sesión en la nube.'
      })
    } finally {
      setCloudAuthBusy(false)
    }
  }, [cloudEmail, cloudPassword, handleCloudSyncNow])

  const handleCloudGoogleLogin = useCallback(async (): Promise<void> => {
    setCloudAuthBusy(true)
    try {
      const config = await window.api.cloud.config()
      if (!config?.apiKey) {
        throw new Error('Configura Firebase en apps/desktop/.env antes de usar Google.')
      }
      const idToken = await requestGoogleIdToken(config)
      const result = await window.api.cloud.signInWithGoogle(idToken)
      const status = await window.api.cloud.status()
      setCloudStatus(status)
      setToast({ id: Date.now(), kind: 'success', message: `Sesión iniciada (${status.displayName ?? result.userId}).` })
      // Push any local changes that were queued before signing in.
      await handleCloudSyncNow()
    } catch (error) {
      const code = (error as { code?: string } | null)?.code
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        // The user closed the Google window; not an error worth surfacing.
        return
      }
      console.error('Google sign-in failed:', error)
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo iniciar sesión con Google.'
      })
    } finally {
      setCloudAuthBusy(false)
    }
  }, [handleCloudSyncNow])

  const handleCloudSignOut = useCallback(async (): Promise<void> => {
    await window.api.cloud.signOut()
    const status = await window.api.cloud.status()
    setCloudStatus(status)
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
    void window.api.cloud.status().then((status) => {
      if (!disposed) setCloudStatus(status)
    }).catch(() => {
      // Cloud status is optional; keep the local-first view when it is unavailable.
    })
    const unsubscribe = window.api.cloud.onSyncProgress((progress) => setCloudProgress(progress))
    return () => {
      disposed = true
      unsubscribe()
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

  useEffect(() => {
    void loadStats()
  }, [loadStats])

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

  const handleDeletePlaylistFolder = async (id: string): Promise<void> => {
    try {
      setPlaylistFolders(await window.api.playlists.removeFolder(id))
      setPlaylists(await window.api.playlists.list())
      setToast({ id: Date.now(), kind: 'success', message: 'Carpeta eliminada.' })
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo eliminar la carpeta.'
      })
    }
  }

  const handleBulkDeleteSidebar = async (selection: {
    playlists: string[]
    folders: string[]
  }): Promise<void> => {
    try {
      await Promise.all([
        ...selection.playlists.map((id) => window.api.playlists.remove(id)),
        ...selection.folders.map((id) => window.api.playlists.removeFolder(id))
      ])
      const [nextPlaylists, nextFolders] = await Promise.all([
        window.api.playlists.list(),
        window.api.playlists.listFolders()
      ])
      setPlaylists(nextPlaylists)
      setPlaylistFolders(nextFolders)
      if (activePlaylistId && selection.playlists.includes(activePlaylistId)) {
        setActivePlaylistId(null)
        setPlaylistTracks([])
        setCollectionKind('all')
      }
      setToast({
        id: Date.now(),
        kind: 'success',
        message: `${selection.playlists.length + selection.folders.length} elemento(s) eliminados.`
      })
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudieron eliminar los elementos.'
      })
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

  const handleImport = useCallback(async (): Promise<boolean> => {
    if (importing) return false

    const folder = await window.api.library.pickFolder()
    if (!folder) return false

    setImporting(true)
    setProgress({ phase: 'scanning', processed: 0, total: 0 })

    try {
      const summary = await window.api.library.importFolder(folder)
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
  }, [importing, loadStats, loadTracks, query])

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
      const summary = await window.api.library.analyzeTracks(null, false)

      if (summary.total === 0) {
        setToast({ id: Date.now(), kind: 'success', message: 'Todo está analizado.' })
      } else {
        const parts = [`${summary.analyzed.toLocaleString('es-MX')} analizados`]
        if (summary.failed > 0) {
          parts.push(`${summary.failed.toLocaleString('es-MX')} con error`)
        }
        setToast({
          id: Date.now(),
          kind: summary.failed > 0 ? 'error' : 'success',
          message: parts.join(' · ')
        })
        setAnalysisVersion((version) => version + 1)
        await Promise.all([loadStats(), loadTracks(query, 0, false)])
      }
    } catch (error) {
      showError(error instanceof Error ? error.message : 'No se pudo analizar la biblioteca.')
    } finally {
      setAnalyzing(false)
      setAnalysisProgress(null)
    }
  }, [analyzing, loadStats, loadTracks, query, showError])

  const handleTrackChanged = useCallback((): void => {
    void loadStats()
    void loadTracks(query, 0, false)
  }, [loadStats, loadTracks, query])

  return (
    <div className={selectedTrackId ? 'app detail-open' : 'app'}>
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
              onClick={() => setActive(item.id)}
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
        />

        <div className="sidebar-card">
          <span className="status-dot" />
          <div>
            <strong>Modo local</strong>
            <p>SQLite en tu equipo. La nube llega en la Fase 5.</p>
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
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Buscar título, artista, álbum…"
                aria-label="Buscar"
              />
              <kbd>Ctrl K</kbd>
            </label>
            <span className="chip">
              <span className="status-dot" />
              Local
            </span>
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => void handleImport()}
              disabled={importing}
            >
              {importing ? 'Importando…' : 'Importar carpeta'}
            </button>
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

        <main className="main">
          {getRenderPage()}
        </main>

        <footer className="statusbar">
          <span>
            {APP_NAME} v{APP_VERSION} · Electron {versions?.electron ?? 'dev'} · Chromium{' '}
            {versions?.chrome ?? 'dev'}
          </span>
          <span>{stats.tracks.toLocaleString('es-MX')} tracks · SQLite local</span>
        </footer>
      </div>

      {selectedTrackId ? (
        <TrackDetail
          trackId={selectedTrackId}
          refreshKey={analysisVersion}
          onClose={() => setSelectedTrackId(null)}
          onChanged={handleTrackChanged}
          onError={showError}
        />
      ) : null}

      {toast ? <Toast toast={toast} onClose={closeToast} /> : null}
    </div>
  )
}
