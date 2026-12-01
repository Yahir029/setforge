import { useState } from 'react'
import type { ReactNode } from 'react'

interface ExportDef {
  id: string
  label: string
  hint: string
  star?: boolean
}

interface ExportGroup {
  title: string
  items: ExportDef[]
}

const EXPORT_GROUPS: ExportGroup[] = [
  {
    title: 'Exportaciones USB',
    items: [
      { id: 'rekordbox-usb', label: 'Rekordbox USB', hint: 'USB' },
      { id: 'engine-dj-usb', label: 'Engine DJ USB', hint: 'USB' },
      { id: 'virtualdj-usb', label: 'VirtualDJ USB', hint: 'USB' }
    ]
  },
  {
    title: 'Exportaciones completas',
    items: [
      { id: 'rekordbox-xml', label: 'Rekordbox XML', hint: '.xml' },
      { id: 'rekordbox', label: 'Rekordbox', hint: 'Base de datos' },
      { id: 'traktor', label: 'TRAKTOR', hint: '.nml' },
      { id: 'serato', label: 'Serato', hint: 'Crates' },
      { id: 'virtualdj', label: 'VirtualDJ', hint: '.xml', star: true },
      { id: 'engine-dj', label: 'Engine DJ', hint: 'Base de datos' },
      { id: 'djay-pro', label: 'djay Pro', hint: 'Base de datos' },
      { id: 'itunes', label: 'iTunes / Music', hint: '.xml' },
      { id: 'djxml', label: 'DJXML', hint: '.xml' },
      { id: 'track-tags', label: 'Track Tags', hint: 'Etiquetas' }
    ]
  },
  {
    title: 'Exportaciones M3U',
    items: [
      { id: 'm3u-playlists', label: 'M3U Playlists', hint: '.m3u / .m3u8' },
      { id: 'ultramixer', label: 'Ultramixer', hint: '.m3u / .m3u8' },
      { id: 'mixxx', label: 'Mixxx', hint: '.m3u / .m3u8' },
      { id: 'djuced', label: 'DJUCED', hint: '.m3u / .m3u8' },
      { id: 'dex', label: 'DEX', hint: '.m3u / .m3u8' },
      { id: 'cross-dj', label: 'Cross DJ', hint: '.m3u / .m3u8' }
    ]
  }
]

const ALL_EXPORTS: ExportDef[] = EXPORT_GROUPS.flatMap((group) => group.items)

const GOLD_FEATURES = [
  'Exportar a USB de Rekordbox',
  'Sincronizar tu móvil',
  'Sincronizar múltiples computadoras',
  'Descargar listas de reproducción',
  'Escuchar sin conexión',
  'Herramientas avanzadas de biblioteca',
  'Exportación USB para hardware Pioneer/Denon',
  'Exportación USB móvil para Pioneer',
  'Gestión unificada de biblioteca'
]

function CheckIcon(): ReactNode {
  return (
    <svg
      viewBox="0 0 24 24"
      width="13"
      height="13"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m4 12.5 5 5L20 6.5" />
    </svg>
  )
}

function CrownIcon(): ReactNode {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 8l4 3 5-6 5 6 4-3-2 11H5z" />
      <path d="M5 19h14" />
    </svg>
  )
}

interface ExportPageProps {
  onNotify: (kind: 'success' | 'error', message: string) => void
}

export default function ExportPage({ onNotify }: ExportPageProps): ReactNode {
  const [selectedId, setSelectedId] = useState('rekordbox-usb')
  const selected = ALL_EXPORTS.find((item) => item.id === selectedId) ?? ALL_EXPORTS[0]

  return (
    <section className="settings-page export-page" aria-label="Exportar">
      <aside className="settings-nav import-nav export-nav" aria-label="Opciones de exportación">
        {EXPORT_GROUPS.map((group) => (
          <div className="import-nav-group" key={group.title}>
            <span className="import-nav-group-title">{group.title}</span>
            {group.items.map((item) => (
              <button
                key={item.id}
                type="button"
                className={selectedId === item.id ? 'active' : undefined}
                onClick={() => setSelectedId(item.id)}
              >
                <strong>
                  {item.label}
                  {item.star ? (
                    <em className="export-star" title="Función GOLD">
                      *
                    </em>
                  ) : null}
                </strong>
                <span>{item.hint}</span>
              </button>
            ))}
          </div>
        ))}
      </aside>

      <div className="settings-content">
        <article className="card gold-panel">
          <header className="gold-panel-head">
            <span className="gold-badge">
              <CrownIcon />
              GOLD
            </span>
            <span className="gold-target">
              {selected.label} · {selected.hint}
            </span>
          </header>

          <h3>Tu prueba de SetForge:GOLD ha finalizado.</h3>
          <p className="gold-lead">
            Actualiza a SetForge:GOLD por solo <strong>$7 al mes</strong> para habilitar la
            exportación y mucho más.
          </p>

          <button
            className="btn btn-primary gold-cta"
            type="button"
            onClick={() =>
              onNotify('success', 'La compra de SetForge:GOLD estará disponible muy pronto.')
            }
          >
            <CrownIcon />
            ACTUALIZAR A SETFORGE:GOLD
          </button>

          <div className="gold-features">
            <span className="gold-features-title">GOLD:FEATURES</span>
            <ul>
              {GOLD_FEATURES.map((feature) => (
                <li key={feature}>
                  <span className="gold-check">
                    <CheckIcon />
                  </span>
                  {feature}
                </li>
              ))}
            </ul>
          </div>

          <p className="gold-footnote">
            La exportación está deshabilitada mientras la suscripción GOLD no esté activa.
          </p>
        </article>
      </div>
    </section>
  )
}
