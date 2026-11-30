import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  APP_NAME,
  APP_VERSION,
  emptyLibraryStats,
  formatBpm,
  formatDuration,
  formatEnergy
} from '@setforge/core'
import type { LibraryStats, Track } from '@setforge/core'
import type { AnalysisProgress, ImportProgress } from '../../shared/ipc'
import TrackDetail from './TrackDetail'

type IconName =
  | 'library'
  | 'playlist'
  | 'track'
  | 'sync'
  | 'export'
  | 'settings'
  | 'search'
  | 'folder'

type NavId = 'library' | 'playlists' | 'tracks' | 'sync' | 'export' | 'settings'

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
  )
}

function Icon({ name, size = 18 }: { name: IconName; size?: number }): ReactNode {
  return (
    <svg
      width={size}
      height={size}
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
    id: 'playlists',
    label: 'Playlists',
    icon: 'playlist',
    soon: 'Fase 3',
    phase: 'Fase 3',
    description: 'Playlists manuales, smart playlists y orden con fractional indexing.'
  },
  {
    id: 'tracks',
    label: 'Tracks',
    icon: 'track',
    soon: 'Fase 2',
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
    id: 'export',
    label: 'Exportar',
    icon: 'export',
    soon: 'Fase 4',
    phase: 'Fase 4',
    description: 'M3U8, Rekordbox XML, Traktor NML y exportación a USB.'
  },
  {
    id: 'settings',
    label: 'Ajustes',
    icon: 'settings',
    soon: 'Fase 1',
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
  onSelect,
  onReveal,
  onLoadMore
}: {
  tracks: Track[]
  total: number
  loading: boolean
  selectedId: string | null
  onSelect: (id: string) => void
  onReveal: (id: string) => void
  onLoadMore: () => void
}): ReactNode {
  return (
    <section className="card library-card">
      <header className="library-header">
        <div>
          <h3>Tracks</h3>
          <p>
            {total.toLocaleString('es-MX')} {total === 1 ? 'track' : 'tracks'} en tu
            biblioteca · clic para detalles · doble clic para mostrar en la carpeta
          </p>
        </div>
        <span className="counter">{tracks.length.toLocaleString('es-MX')} visibles</span>
      </header>

      <div className="table-wrap">
        <table className="track-table">
          <thead>
            <tr>
              <th className="col-art" aria-label="Carátula" />
              <th>Título</th>
              <th>Artista</th>
              <th className="col-album">Álbum</th>
              <th className="col-bpm">BPM</th>
              <th className="col-key">Key</th>
              <th className="col-energy">Energía</th>
              <th className="col-genre">Género</th>
              <th className="col-duration">Dur.</th>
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
                <td className="col-art">
                  <TrackArt track={track} />
                </td>
                <td>
                  <span className="track-title">{track.title}</span>
                </td>
                <td className="track-artist">{track.artist}</td>
                <td className="col-album track-dim">{track.album ?? '—'}</td>
                <td className="col-bpm">{formatBpm(track.bpm)}</td>
                <td className="col-key">
                  <span className="key-pill" title={track.musicalKey ?? undefined}>
                    {track.camelotKey ?? track.musicalKey ?? '—'}
                  </span>
                </td>
                <td className="col-energy">
                  {track.energy != null ? (
                    <span className="energy" title={`Energía ${formatEnergy(track.energy)}/10`}>
                      <span className="energy-bar">
                        <span
                          style={{
                            width: `${Math.min(100, Math.max(0, (track.energy / 10) * 100))}%`
                          }}
                        />
                      </span>
                      <em>{formatEnergy(track.energy)}</em>
                    </span>
                  ) : (
                    <span className="track-dim">—</span>
                  )}
                </td>
                <td className="col-genre track-dim">{track.genre ?? '—'}</td>
                <td className="col-duration track-dim">{formatDuration(track.duration)}</td>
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
  const [toast, setToast] = useState<ToastMessage | null>(null)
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

  const loadTracks = useCallback(
    async (term: string, offset = 0, append = false): Promise<void> => {
      setLoading(true)
      try {
        const page = await window.api.library.getTracks(term, PAGE_SIZE, offset)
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
    []
  )

  const closeToast = useCallback(() => setToast(null), [])

  const showError = useCallback((message: string): void => {
    setToast({ id: Date.now(), kind: 'error', message })
  }, [])

  useEffect(() => {
    void loadStats()
  }, [loadStats])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadTracks(query, 0, false)
    }, 220)
    return () => window.clearTimeout(timer)
  }, [query, loadTracks])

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

  const handleImport = useCallback(async (): Promise<void> => {
    if (importing) return

    const folder = await window.api.library.pickFolder()
    if (!folder) return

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

      await Promise.all([loadStats(), loadTracks(query, 0, false)])
    } catch (error) {
      setToast({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'No se pudo importar la carpeta.'
      })
    } finally {
      setImporting(false)
      setProgress(null)
    }
  }, [importing, loadStats, loadTracks, query])

  const handleLoadMore = useCallback((): void => {
    void loadTracks(query, tracks.length, true)
  }, [loadTracks, query, tracks.length])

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
            <button className="btn btn-ghost" type="button" disabled>
              Nueva playlist
            </button>
          </div>
        </header>

        <main className="main">
          {active === 'library' ? (
            <>
              <StatsGrid stats={stats} />
              {progress ? <ImportProgressCard progress={progress} /> : null}
              {analysisProgress ? (
                <AnalysisProgressCard progress={analysisProgress} />
              ) : null}
              {loading && tracks.length === 0 && stats.tracks === 0 ? (
                <section className="card loading-card">
                  <span className="spinner" />
                  Cargando biblioteca…
                </section>
              ) : stats.tracks === 0 && tracks.length === 0 && !query ? (
                <EmptyLibrary onImport={() => void handleImport()} importing={importing} />
              ) : tracks.length === 0 ? (
                <NoResults query={query} />
              ) : (
                <TrackTable
                  tracks={tracks}
                  total={total}
                  loading={loading}
                  selectedId={selectedTrackId}
                  onSelect={setSelectedTrackId}
                  onReveal={(id) => void handleReveal(id)}
                  onLoadMore={handleLoadMore}
                />
              )}
            </>
          ) : (
            <Placeholder item={current} />
          )}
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
