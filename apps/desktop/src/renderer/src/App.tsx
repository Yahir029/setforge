import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { APP_NAME, APP_VERSION } from '@setforge/core'

type IconName =
  | 'library'
  | 'playlist'
  | 'track'
  | 'sync'
  | 'export'
  | 'settings'
  | 'search'

type NavId = 'library' | 'playlists' | 'tracks' | 'sync' | 'export' | 'settings'

interface NavItem {
  id: NavId
  label: string
  icon: IconName
  soon?: string
  phase: string
  description: string
}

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

const STATS = [
  { label: 'Tracks', value: '0', hint: 'Sin importar todavía' },
  { label: 'Playlists', value: '0', hint: 'Crea la primera' },
  { label: 'Analizadas', value: '0%', hint: 'BPM · Key · Energía' },
  { label: 'Duplicados', value: '—', hint: 'Checker pendiente' }
]

const CHECKLIST = [
  { label: 'Monorepo + Electron + React + TypeScript', done: true },
  { label: 'Paquetes core / audio / exporters / sync', done: true },
  { label: 'Importar biblioteca y SQLite', done: false, phase: 'Fase 1' },
  { label: 'Análisis de BPM, key y energía', done: false, phase: 'Fase 2' },
  { label: 'Playlists y búsqueda', done: false, phase: 'Fase 3' },
  { label: 'Exportar a Rekordbox / Traktor / USB', done: false, phase: 'Fase 4' },
  { label: 'Sync en tiempo real con Firebase', done: false, phase: 'Fase 5' }
]

type RoadmapState = 'done' | 'current' | 'next'

const ROADMAP: Array<{ phase: string; title: string; state: RoadmapState }> = [
  { phase: 'Fase 0', title: 'Fundación y diseño', state: 'done' },
  { phase: 'Fase 1', title: 'Biblioteca, SQLite y metadatos', state: 'current' },
  { phase: 'Fase 2', title: 'Análisis, waveform y cue points', state: 'next' },
  { phase: 'Fase 3', title: 'Playlists, smart playlists y búsqueda', state: 'next' },
  { phase: 'Fase 4', title: 'Exportación a software de DJ', state: 'next' },
  { phase: 'Fase 5', title: 'Firebase: cuentas y sync en tiempo real', state: 'next' }
]

function LibraryView(): ReactNode {
  const doneCount = CHECKLIST.filter((item) => item.done).length

  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <span className="pill">
            <span className="pill-dot" />
            Fase 0 · Fundación
          </span>
          <h2>Tu biblioteca, forjada.</h2>
          <p>
            Importa, analiza y exporta tu música a cualquier software de DJ. La base ya está en
            marcha; ahora vamos por los tracks, las playlists y la sincronización.
          </p>
          <div className="hero-actions">
            <button className="btn btn-primary" type="button" disabled>
              Importar música
              <span className="soon">Fase 1</span>
            </button>
            <button className="btn btn-ghost" type="button" disabled>
              Conectar Firebase
              <span className="soon">Fase 5</span>
            </button>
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

      <section className="stats" aria-label="Resumen de la biblioteca">
        {STATS.map((stat) => (
          <article className="stat" key={stat.label}>
            <span className="stat-label">{stat.label}</span>
            <strong className="stat-value">{stat.value}</strong>
            <span className="stat-hint">{stat.hint}</span>
          </article>
        ))}
      </section>

      <div className="grid-2">
        <section className="card">
          <header className="card-header">
            <div>
              <h3>Primeros pasos</h3>
              <p>Lo que ya está y lo que viene.</p>
            </div>
            <span className="counter">
              {doneCount} / {CHECKLIST.length}
            </span>
          </header>
          <ul className="checklist">
            {CHECKLIST.map((item) => (
              <li key={item.label} className={item.done ? 'done' : undefined}>
                <span className="check">{item.done ? '✓' : ''}</span>
                <span>{item.label}</span>
                {!item.done && item.phase ? <span className="phase">{item.phase}</span> : null}
              </li>
            ))}
          </ul>
        </section>

        <section className="card">
          <header className="card-header">
            <div>
              <h3>Roadmap</h3>
              <p>Construcción por fases, sin copiar nada.</p>
            </div>
          </header>
          <ol className="roadmap">
            {ROADMAP.map((item) => (
              <li key={item.phase} className={item.state}>
                <span className="roadmap-dot" />
                <div>
                  <span className="roadmap-phase">{item.phase}</span>
                  <span className="roadmap-title">{item.title}</span>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <section className="card empty-state">
        <div className="empty-icon">
          <Icon name="track" size={28} />
        </div>
        <h3>Tu biblioteca está vacía</h3>
        <p>
          En la Fase 1 podrás arrastrar una carpeta y SetForge leerá tags, artwork, duración y
          guardará todo en SQLite. Después vendrán el análisis y la exportación.
        </p>
        <div className="empty-hint">Arrastra una carpeta de música · próximamente</div>
      </section>
    </>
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
  const searchRef = useRef<HTMLInputElement>(null)

  const current = NAV_ITEMS.find((item) => item.id === active) ?? NAV_ITEMS[0]
  const versions = window.api?.versions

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

  return (
    <div className="app">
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
            <p>La nube llega en la Fase 5. Nada se sube todavía.</p>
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
                placeholder="Buscar tracks, artistas, playlists…"
                aria-label="Buscar"
              />
              <kbd>Ctrl K</kbd>
            </label>
            <span className="chip">
              <span className="status-dot" />
              Local
            </span>
            <button className="btn btn-ghost" type="button" disabled>
              Importar
            </button>
            <button className="btn btn-primary" type="button" disabled>
              Nueva playlist
            </button>
          </div>
        </header>

        <main className="main">
          {active === 'library' ? <LibraryView /> : <Placeholder item={current} />}
        </main>

        <footer className="statusbar">
          <span>
            {APP_NAME} v{APP_VERSION} · Electron {versions?.electron ?? 'dev'} · Chromium{' '}
            {versions?.chrome ?? 'dev'}
          </span>
          <span>Fase 0 · base lista · SQLite pendiente</span>
        </footer>
      </div>
    </div>
  )
}
