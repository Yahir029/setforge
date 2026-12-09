import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { PlaylistFolderSummary, PlaylistSummary } from '@setforge/core'
import type { AppPaths, DriveInfo, ExportNowResult } from '../../shared/ipc'

type ExportKind = 'usb' | 'file'
type PickerKind = 'folder' | 'file'

interface ExportToggle {
  key: string
  label: string
  default: boolean
}

interface ExportNotice {
  tone: 'warning' | 'success'
  text: string
}

interface ExportTarget {
  id: string
  label: string
  hint: string
  kind: ExportKind
  picker: PickerKind
  extensions?: string[]
  subtitle: string
  toggles: ExportToggle[]
  notice?: ExportNotice
}

interface ExportGroup {
  title: string
  items: ExportTarget[]
}

const TARGETS: ExportTarget[] = [
  {
    id: 'rekordbox-usb',
    label: 'Rekordbox USB',
    hint: 'USB',
    kind: 'usb',
    picker: 'folder',
    subtitle: 'Prepara una unidad USB para equipos Pioneer con tu biblioteca y playlists.',
    toggles: [{ key: 'copyHotCues', label: 'Copiar hot cues a memory cues', default: true }]
  },
  {
    id: 'engine-dj-usb',
    label: 'Engine DJ USB',
    hint: 'USB',
    kind: 'usb',
    picker: 'folder',
    subtitle: 'Exporta tu biblioteca a una unidad USB para hardware Denon / Engine DJ.',
    toggles: [
      { key: 'saveTags', label: 'Guardar etiquetas de SetForge en comentarios', default: true },
      { key: 'memoryAsHotCues', label: 'Exportar memory cues como hot cues', default: true },
      { key: 'beatgridLock', label: 'Bloqueo de beatgrid', default: false }
    ]
  },
  {
    id: 'virtualdj-usb',
    label: 'VirtualDJ USB',
    hint: 'USB',
    kind: 'usb',
    picker: 'folder',
    subtitle: 'Copia tu biblioteca y playlists a una unidad externa para VirtualDJ.',
    toggles: [
      { key: 'saveTags', label: 'Guardar etiquetas de SetForge en comentarios', default: true }
    ]
  },
  {
    id: 'rekordbox-xml',
    label: 'Rekordbox XML',
    hint: '.xml',
    kind: 'file',
    picker: 'file',
    extensions: ['xml'],
    subtitle: 'Genera un archivo XML compatible con Rekordbox.',
    toggles: [
      { key: 'copyHotCues', label: 'Copiar hot cues a memory cues', default: true },
      { key: 'saveTags', label: 'Guardar etiquetas de SetForge en comentarios', default: true }
    ]
  },
  {
    id: 'rekordbox',
    label: 'Rekordbox',
    hint: 'Base de datos',
    kind: 'file',
    picker: 'folder',
    subtitle: 'Exporta tu biblioteca a la carpeta de base de datos de Rekordbox.',
    toggles: [
      { key: 'saveTags', label: 'Guardar etiquetas de SetForge en comentarios', default: true },
      { key: 'copyHotCues', label: 'Copiar hot cues a memory cues', default: true },
      { key: 'myTag', label: 'Exportar etiquetas de SetForge a MyTag', default: true }
    ]
  },
  {
    id: 'traktor',
    label: 'TRAKTOR',
    hint: '.nml',
    kind: 'file',
    picker: 'file',
    extensions: ['nml'],
    subtitle: 'Genera una colección NML lista para importar en TRAKTOR.',
    toggles: [
      { key: 'saveTags', label: 'Guardar etiquetas de SetForge en comentarios', default: true },
      { key: 'analysisLock', label: 'Bloqueo de análisis', default: true }
    ]
  },
  {
    id: 'serato',
    label: 'Serato',
    hint: 'Crates',
    kind: 'file',
    picker: 'folder',
    subtitle: 'Escribe metadatos y cues en tus pistas y genera los crates de Serato.',
    toggles: [
      { key: 'saveTags', label: 'Guardar etiquetas de SetForge en comentarios', default: true },
      {
        key: 'updateTrackTags',
        label: 'Actualizar etiquetas de pista (requerido para Serato)',
        default: true
      },
      { key: 'updateChangedOnly', label: 'Actualizar solo etiquetas cambiadas', default: false },
      { key: 'overwriteGrids', label: 'Sobrescribir beatgrids existentes', default: false },
      { key: 'compatibility', label: 'Modo compatibilidad', default: false }
    ],
    notice: {
      tone: 'warning',
      text: 'Los metadatos y cues se escribirán en las etiquetas de las pistas.'
    }
  },
  {
    id: 'virtualdj',
    label: 'VirtualDJ',
    hint: '.xml',
    kind: 'file',
    picker: 'file',
    extensions: ['xml'],
    subtitle: 'Actualiza la base de datos de VirtualDJ con tu biblioteca y playlists.',
    toggles: [
      { key: 'saveTags', label: 'Guardar etiquetas de SetForge en comentarios', default: true }
    ],
    notice: {
      tone: 'success',
      text: 'ACTUALIZADO · Detecta y exporta a todas las unidades · filtros inteligentes · conserva rejillas · copias por unidad'
    }
  },
  {
    id: 'engine-dj',
    label: 'Engine DJ',
    hint: 'Base de datos',
    kind: 'file',
    picker: 'folder',
    subtitle: 'Exporta tu biblioteca a la carpeta de Engine DJ.',
    toggles: [
      { key: 'saveTags', label: 'Guardar etiquetas de SetForge en comentarios', default: true },
      { key: 'memoryAsHotCues', label: 'Exportar memory cues como hot cues', default: true },
      { key: 'beatgridLock', label: 'Bloqueo de beatgrid', default: false }
    ]
  },
  {
    id: 'djay-pro',
    label: 'djay Pro',
    hint: 'Base de datos',
    kind: 'file',
    picker: 'folder',
    subtitle: 'Exporta tu biblioteca para djay Pro.',
    toggles: [
      { key: 'saveTags', label: 'Guardar etiquetas de SetForge en comentarios', default: true }
    ]
  },
  {
    id: 'itunes',
    label: 'iTunes / Music',
    hint: '.xml',
    kind: 'file',
    picker: 'file',
    extensions: ['xml'],
    subtitle: 'Genera una biblioteca XML compatible con iTunes / Music.',
    toggles: [
      { key: 'saveTags', label: 'Guardar etiquetas de SetForge en comentarios', default: true }
    ]
  },
  {
    id: 'djxml',
    label: 'DJXML',
    hint: '.xml',
    kind: 'file',
    picker: 'file',
    extensions: ['xml'],
    subtitle: 'Exporta tu biblioteca en formato DJXML.',
    toggles: [
      { key: 'saveTags', label: 'Guardar etiquetas de SetForge en comentarios', default: true }
    ]
  },
  {
    id: 'track-tags',
    label: 'Track Tags',
    hint: 'Etiquetas',
    kind: 'file',
    picker: 'folder',
    subtitle: 'Escribe las etiquetas de SetForge en los archivos de audio.',
    toggles: [
      { key: 'saveTags', label: 'Guardar etiquetas de SetForge en comentarios', default: true }
    ]
  },
  {
    id: 'm3u-playlists',
    label: 'M3U Playlists',
    hint: '.m3u / .m3u8',
    kind: 'file',
    picker: 'folder',
    subtitle: 'Genera archivos M3U8 para reproductores y software de DJ.',
    toggles: []
  },
  {
    id: 'ultramixer',
    label: 'Ultramixer',
    hint: '.m3u / .m3u8',
    kind: 'file',
    picker: 'folder',
    subtitle: 'Exporta playlists M3U8 para Ultramixer.',
    toggles: []
  },
  {
    id: 'mixxx',
    label: 'Mixxx',
    hint: '.m3u / .m3u8',
    kind: 'file',
    picker: 'folder',
    subtitle: 'Exporta playlists M3U8 para Mixxx.',
    toggles: []
  },
  {
    id: 'djuced',
    label: 'DJUCED',
    hint: '.m3u / .m3u8',
    kind: 'file',
    picker: 'folder',
    subtitle: 'Exporta playlists M3U8 para DJUCED.',
    toggles: []
  },
  {
    id: 'dex',
    label: 'DEX',
    hint: '.m3u / .m3u8',
    kind: 'file',
    picker: 'folder',
    subtitle: 'Exporta playlists M3U8 para DEX.',
    toggles: []
  },
  {
    id: 'cross-dj',
    label: 'Cross DJ',
    hint: '.m3u / .m3u8',
    kind: 'file',
    picker: 'folder',
    subtitle: 'Exporta playlists M3U8 para Cross DJ.',
    toggles: []
  }
]

const EXPORT_GROUPS: ExportGroup[] = [
  {
    title: 'Exportaciones USB',
    items: TARGETS.filter((target) => target.kind === 'usb')
  },
  {
    title: 'Exportaciones completas',
    items: TARGETS.filter(
      (target) =>
        target.kind === 'file' &&
        !['m3u-playlists', 'ultramixer', 'mixxx', 'djuced', 'dex', 'cross-dj'].includes(target.id)
    )
  },
  {
    title: 'Exportaciones M3U',
    items: TARGETS.filter((target) =>
      ['m3u-playlists', 'ultramixer', 'mixxx', 'djuced', 'dex', 'cross-dj'].includes(target.id)
    )
  }
]

const ALL_TARGETS = EXPORT_GROUPS.flatMap((group) => group.items)

const INITIAL_TOGGLES: Record<string, Record<string, boolean>> = Object.fromEntries(
  TARGETS.map((target) => [
    target.id,
    Object.fromEntries(target.toggles.map((toggle) => [toggle.key, toggle.default]))
  ])
)

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function pathJoin(base: string, ...parts: string[]): string {
  const separator = base.includes('\\') ? '\\' : '/'
  const trimmed = base.replace(/[\\/]+$/, '')
  return [trimmed, ...parts.map((part) => part.replace(/^[\\/]+/, ''))].join(separator)
}

function defaultDestination(target: ExportTarget, paths: AppPaths): string {
  switch (target.id) {
    case 'rekordbox-xml':
      return pathJoin(paths.music, 'rekordbox.xml')
    case 'rekordbox':
      return pathJoin(paths.music, 'rekordbox')
    case 'traktor':
      return pathJoin(paths.music, 'collection.nml')
    case 'serato':
      return pathJoin(paths.music, '_Serato_')
    case 'virtualdj':
      return pathJoin(paths.music, 'VirtualDJ', 'database.xml')
    case 'engine-dj':
      return pathJoin(paths.music, 'Engine Library')
    case 'djay-pro':
      return pathJoin(paths.music, 'djay')
    case 'itunes':
      return pathJoin(paths.music, 'iTunes Music Library.xml')
    case 'djxml':
      return pathJoin(paths.music, 'SetForge Library.xml')
    case 'track-tags':
      return paths.music
    default:
      return pathJoin(paths.music, 'SetForge Export')
  }
}

function formatBytes(value?: number): string {
  if (!value || value <= 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let amount = value
  let index = 0
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024
    index += 1
  }
  return `${amount.toFixed(amount >= 10 || index === 0 ? 0 : 1)} ${units[index]}`
}

function RefreshIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.6-6.4" />
      <path d="M21 4v5h-5" />
    </svg>
  )
}

function EditIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m4 20 4-1 10-10a2.1 2.1 0 0 0-3-3L5 16z" />
      <path d="M13.5 6.5l3 3" />
    </svg>
  )
}

function FolderIcon({ size = 15 }: { size?: number }): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M3 10h18" />
    </svg>
  )
}

function DriveIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="8" width="18" height="9" rx="2" />
      <path d="M7 12h.01M11 12h.01" />
      <path d="M5 8V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v2" />
    </svg>
  )
}

function MusicIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="7" cy="18" r="2.5" />
      <path d="M9.5 18V6l9-2v9" />
      <circle cx="16" cy="15.5" r="2.5" />
    </svg>
  )
}

function SparkIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8" />
    </svg>
  )
}

interface ExportPageProps {
  onNotify: (kind: 'success' | 'error', message: string) => void
}

export default function ExportPage({ onNotify }: ExportPageProps): ReactNode {
  const [selectedId, setSelectedId] = useState('rekordbox-usb')
  const selected = ALL_TARGETS.find((target) => target.id === selectedId) ?? ALL_TARGETS[0]

  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([])
  const [folders, setFolders] = useState<PlaylistFolderSummary[]>([])
  const [paths, setPaths] = useState<AppPaths | null>(null)

  const [drives, setDrives] = useState<DriveInfo[]>([])
  const [device, setDevice] = useState<DriveInfo | null>(null)
  const [deviceLoading, setDeviceLoading] = useState(false)
  const [deviceModal, setDeviceModal] = useState(false)

  const [destinations, setDestinations] = useState<Record<string, string>>(() =>
    readStored('setforge.export.destinations', {})
  )
  const [toggles, setToggles] = useState<Record<string, Record<string, boolean>>>(() => {
    const stored = readStored<Record<string, Record<string, boolean>>>('setforge.export.toggles', {})
    const merged: Record<string, Record<string, boolean>> = {}
    for (const target of TARGETS) {
      merged[target.id] = { ...INITIAL_TOGGLES[target.id], ...(stored[target.id] ?? {}) }
    }
    return merged
  })

  const [playlistChecks, setPlaylistChecks] = useState<Record<string, boolean>>({})
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<ExportNowResult | null>(null)

  const refreshDrives = useCallback(async (): Promise<void> => {
    setDeviceLoading(true)
    try {
      const list = await window.api.system.listDrives()
      setDrives(list)
      setDevice((current) => {
        if (!current) return null
        return list.find((drive) => drive.path === current.path) ?? null
      })
    } catch {
      setDrives([])
    } finally {
      setDeviceLoading(false)
    }
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        const [nextPlaylists, nextFolders] = await Promise.all([
          window.api.playlists.list(),
          window.api.playlists.listFolders()
        ])
        setPlaylists(nextPlaylists)
        setFolders(nextFolders)
      } catch {
        // The library may still be opening; keep the screen usable.
      }
    })()
    void (async () => {
      try {
        const nextPaths = await window.api.system.paths()
        setPaths(nextPaths)
      } catch {
        // Paths are optional; the user can still pick a destination manually.
      }
    })()
    void refreshDrives()
  }, [refreshDrives])

  useEffect(() => {
    if (!paths) return
    setDestinations((current) => {
      let changed = false
      const next = { ...current }
      for (const target of TARGETS) {
        if (target.kind === 'file' && !next[target.id]) {
          next[target.id] = defaultDestination(target, paths)
          changed = true
        }
      }
      return changed ? next : current
    })
  }, [paths])

  useEffect(() => {
    window.localStorage.setItem('setforge.export.destinations', JSON.stringify(destinations))
  }, [destinations])

  useEffect(() => {
    window.localStorage.setItem('setforge.export.toggles', JSON.stringify(toggles))
  }, [toggles])

  useEffect(() => {
    setPlaylistChecks((current) => {
      let changed = false
      const next = { ...current }
      for (const playlist of playlists) {
        if (!(playlist.id in next)) {
          next[playlist.id] = true
          changed = true
        }
      }
      for (const id of Object.keys(next)) {
        if (!playlists.some((playlist) => playlist.id === id)) {
          delete next[id]
          changed = true
        }
      }
      return changed ? next : current
    })
  }, [playlists])

  const destination = selected.kind === 'usb' ? device?.path ?? '' : destinations[selected.id] ?? ''

  const checkedPlaylists = useMemo(
    () => playlists.filter((playlist) => playlistChecks[playlist.id] !== false),
    [playlistChecks, playlists]
  )

  const allChecked = checkedPlaylists.length === playlists.length

  const setAllChildren = (value: boolean): void => {
    setPlaylistChecks(Object.fromEntries(playlists.map((playlist) => [playlist.id, value])))
  }

  const togglePlaylist = (id: string): void => {
    setPlaylistChecks((current) => ({ ...current, [id]: current[id] === false }))
  }

  const toggleFolder = (folderId: string): void => {
    const members = playlists.filter((playlist) => playlist.folderId === folderId)
    if (members.length === 0) return
    const allMembersChecked = members.every((playlist) => playlistChecks[playlist.id] !== false)
    setPlaylistChecks((current) => {
      const next = { ...current }
      for (const playlist of members) next[playlist.id] = !allMembersChecked
      return next
    })
  }

  const toggleOption = (key: string): void => {
    setToggles((current) => ({
      ...current,
      [selected.id]: {
        ...(current[selected.id] ?? {}),
        [key]: !(current[selected.id]?.[key] ?? false)
      }
    }))
  }

  const editDestination = async (): Promise<void> => {
    try {
      const next =
        selected.picker === 'file'
          ? await window.api.library.pickSaveFile(
              `Guardar ${selected.label}`,
              destination || (paths ? defaultDestination(selected, paths) : ''),
              selected.extensions
            )
          : await window.api.library.pickFolder(
              `Selecciona la carpeta de destino para ${selected.label}`
            )
      if (next) {
        setDestinations((current) => ({ ...current, [selected.id]: next }))
      }
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'No se pudo abrir el selector.')
    }
  }

  const revealDestination = async (): Promise<void> => {
    if (!destination) {
      onNotify('error', 'Selecciona una ubicación de destino primero.')
      return
    }
    try {
      if (selected.picker === 'file') {
        await window.api.library.revealPath(destination)
      } else {
        await window.api.library.openPath(destination)
      }
    } catch {
      onNotify('error', 'No se pudo abrir la carpeta.')
    }
  }

  const reloadDestination = (): void => {
    if (!destination) {
      onNotify('error', 'Selecciona una ubicación de destino primero.')
      return
    }
    onNotify('success', `${selected.label}: ruta recargada.`)
  }

  const runExport = async (): Promise<void> => {
    setResult(null)
    if (selected.kind === 'usb' && !device) {
      onNotify('error', 'Selecciona una unidad externa para exportar.')
      setDeviceModal(true)
      return
    }
    if (selected.kind === 'file' && !destination) {
      onNotify('error', 'Selecciona una ubicación de destino para exportar.')
      return
    }
    if (checkedPlaylists.length === 0) {
      onNotify('error', 'Selecciona al menos una lista para exportar.')
      return
    }

    setRunning(true)
    try {
      const outcome = await window.api.library.exportNow({
        format: selected.id,
        destination,
        playlistIds: checkedPlaylists.map((playlist) => playlist.id),
        includeAll: false,
        includeFavourites: false,
        options: toggles[selected.id]
      })
      setResult(outcome)
      onNotify(outcome.ok ? 'success' : 'error', outcome.message)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'No se pudo completar la exportación.'
      setResult({
        ok: false,
        message,
        filesWritten: 0,
        tracksExported: 0,
        skipped: 0,
        errors: []
      })
      onNotify('error', message)
    } finally {
      setRunning(false)
    }
  }

  const folderTrackCount = (folderId: string): number =>
    playlists
      .filter((playlist) => playlist.folderId === folderId)
      .reduce((total, playlist) => total + playlist.trackCount, 0)

  const folderChecked = (folderId: string): boolean => {
    const members = playlists.filter((playlist) => playlist.folderId === folderId)
    return members.length > 0 && members.every((playlist) => playlistChecks[playlist.id] !== false)
  }

  const noDrives = selected.kind === 'usb' && drives.length === 0 && !deviceLoading
  const options = toggles[selected.id] ?? {}
  const isUnsupported = ['rekordbox-usb', 'engine-dj-usb', 'virtualdj-usb', 'rekordbox', 'serato', 'virtualdj', 'engine-dj', 'djay-pro', 'itunes', 'djxml', 'track-tags'].includes(
    selected.id
  )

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
                onClick={() => {
                  setSelectedId(item.id)
                  setResult(null)
                }}
              >
                <strong>{item.label}</strong>
                <span>{item.hint}</span>
              </button>
            ))}
          </div>
        ))}
      </aside>

      <div className="settings-content">
        <article className="export-panel">
          <header className="export-head">
            <div className="export-head-title">
              <h3>{selected.label}</h3>
              <p>{selected.subtitle}</p>
            </div>
            <div className="export-head-links">
              <button
                type="button"
                className="export-link"
                onClick={() =>
                  onNotify(
                    'success',
                    'SetForge no se hace responsable del uso del material exportado. Verifica siempre tus copias de seguridad.'
                  )
                }
              >
                Disclaimer
              </button>
              <a
                className="export-link export-guide"
                href={`https://setforge.app/guides/export/${selected.id}`}
                target="_blank"
                rel="noreferrer"
              >
                {selected.label} Export Guide
              </a>
            </div>
          </header>

          {selected.kind === 'usb' ? (
            <div className="export-destination export-destination-usb">
              <button
                type="button"
                className={`export-device${device ? ' has-device' : ''}`}
                onClick={() => {
                  void refreshDrives()
                  setDeviceModal(true)
                }}
              >
                <span className="export-device-icon">
                  <DriveIcon />
                </span>
                <span className="export-device-copy">
                  <strong>{device ? device.name : 'Please select...'}</strong>
                  <span>{device ? device.path : 'Selecciona la unidad externa de destino'}</span>
                </span>
                {device ? (
                  <span className="export-device-space">
                    {formatBytes(device.freeBytes)} libres
                  </span>
                ) : null}
                <span className="export-change-device">Change Device</span>
              </button>
            </div>
          ) : (
            <div className="export-destination export-path">
              <input
                className="path-input"
                value={destination}
                readOnly
                aria-label="Ruta de destino"
                placeholder="Selecciona una ubicación de destino"
              />
              <button
                className="icon-btn"
                type="button"
                title="Editar"
                aria-label="Editar"
                onClick={() => void editDestination()}
              >
                <EditIcon />
              </button>
              <button
                className="icon-btn"
                type="button"
                title="Recargar"
                aria-label="Recargar"
                onClick={reloadDestination}
              >
                <RefreshIcon />
              </button>
              <button
                className="icon-btn"
                type="button"
                title="Carpeta"
                aria-label="Abrir carpeta"
                onClick={() => void revealDestination()}
              >
                <FolderIcon />
              </button>
            </div>
          )}

          {noDrives ? (
            <div className="export-drive-warning" role="alert">
              <div className="export-drive-warning-icon">
                <DriveIcon />
              </div>
              <div>
                <h4>¡No se encontraron unidades externas!</h4>
                <p>
                  Si estás seguro de que está conectada, haz clic en Change Device y selecciónala
                  manualmente.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  void refreshDrives()
                  setDeviceModal(true)
                }}
              >
                Change Device
              </button>
            </div>
          ) : null}

          {selected.toggles.length > 0 ? (
            <div className="export-options" role="group" aria-label="Opciones de exportación">
              {selected.toggles.map((toggle) => {
                const active = Boolean(options[toggle.key])
                return (
                  <button
                    key={toggle.key}
                    type="button"
                    role="switch"
                    aria-checked={active}
                    className={`export-switch${active ? ' on' : ''}`}
                    onClick={() => toggleOption(toggle.key)}
                  >
                    <span className="export-switch-track" aria-hidden="true">
                      <span className="export-switch-thumb" />
                    </span>
                    <span className="export-switch-label">{toggle.label}</span>
                  </button>
                )
              })}
            </div>
          ) : null}

          {selected.notice ? (
            <p className={`export-notice ${selected.notice.tone}`}>{selected.notice.text}</p>
          ) : null}

          <div className="export-selection">
            <div className="export-selection-head">
              <h4>Selecciona qué playlists incluir</h4>
              <span>{checkedPlaylists.length} seleccionadas</span>
            </div>

            <label className="export-check export-check-all">
              <input
                type="checkbox"
                checked={allChecked}
                onChange={(event) => setAllChildren(event.target.checked)}
              />
              <span className="export-check-box" aria-hidden="true" />
              <span className="export-check-icon">
                <SparkIcon />
              </span>
              <span className="export-check-name">Export Everything</span>
              <span className="export-check-count">
                {playlists.reduce((total, playlist) => total + playlist.trackCount, 0)}
              </span>
            </label>

            <div className="export-check-list">
              {folders.map((folder) => (
                <label className="export-check" key={folder.id}>
                  <input
                    type="checkbox"
                    checked={folderChecked(folder.id)}
                    disabled={playlists.every((playlist) => playlist.folderId !== folder.id)}
                    onChange={() => toggleFolder(folder.id)}
                  />
                  <span className="export-check-box" aria-hidden="true" />
                  <span className="export-check-icon folder">
                    <FolderIcon size={14} />
                  </span>
                  <span className="export-check-name">{folder.name}</span>
                  <span className="export-check-count">
                    {folderTrackCount(folder.id)} tracks · {folder.playlistCount} listas
                  </span>
                </label>
              ))}

              {playlists.map((playlist) => (
                <label className="export-check" key={playlist.id}>
                  <input
                    type="checkbox"
                    checked={playlistChecks[playlist.id] !== false}
                    onChange={() => togglePlaylist(playlist.id)}
                  />
                  <span className="export-check-box" aria-hidden="true" />
                  <span className={`export-check-icon${playlist.isSmart ? ' smart' : ''}`}>
                    <MusicIcon />
                  </span>
                  <span className="export-check-name">{playlist.name}</span>
                  {playlist.isSmart ? <em className="export-smart">SMART</em> : null}
                  <span className="export-check-count">{playlist.trackCount}</span>
                </label>
              ))}

              {playlists.length === 0 && folders.length === 0 ? (
                <p className="export-empty">Todavía no tienes playlists. Crea una para exportarla.</p>
              ) : null}
            </div>
          </div>

          <button
            className="export-start"
            type="button"
            disabled={running || (selected.kind === 'usb' ? !device : !destination)}
            onClick={() => void runExport()}
          >
            {running ? 'EXPORTANDO…' : 'START EXPORT'}
          </button>

          {isUnsupported ? (
            <p className="export-footnote">
              Motor de escritura en preparación: la configuración se guarda y el archivo se
              generará en cuanto el formato esté disponible.
            </p>
          ) : null}

          {result ? (
            <div className={`export-result ${result.ok ? 'ok' : 'error'}`}>
              <strong>{result.ok ? 'Exportación completada' : 'No se pudo exportar'}</strong>
              <span>{result.message}</span>
              {result.skipped > 0 ? (
                <span className="export-result-meta">
                  {result.skipped} track(s) sin archivo local se omitieron.
                </span>
              ) : null}
              {result.filePath ? (
                <button
                  type="button"
                  className="export-result-link"
                  onClick={() => {
                    const target = result.filePath
                    if (!target) return
                    void (/\.[^/\\]+$/.test(target)
                      ? window.api.library.revealPath(target)
                      : window.api.library.openPath(target))
                  }}
                >
                  Mostrar ubicación
                </button>
              ) : null}
            </div>
          ) : null}
        </article>
      </div>

      {deviceModal ? (
        <div
          className="export-modal-backdrop"
          role="presentation"
          onClick={() => setDeviceModal(false)}
        >
          <div
            className="export-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Seleccionar dispositivo"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="export-modal-head">
              <div>
                <h3>Seleccionar dispositivo</h3>
                <p>Elige la unidad externa donde quieres exportar.</p>
              </div>
              <button
                type="button"
                className="export-modal-close"
                aria-label="Cerrar"
                onClick={() => setDeviceModal(false)}
              >
                ×
              </button>
            </header>

            {drives.length === 0 ? (
              <div className="export-modal-empty">
                <strong>No external drives found!</strong>
                <p>
                  Conecta una unidad USB o disco externo y pulsa Actualizar. Si ya está conectada,
                  comprueba que el sistema la haya montado.
                </p>
              </div>
            ) : (
              <ul className="export-drive-list">
                {drives.map((drive) => (
                  <li key={drive.path}>
                    <button
                      type="button"
                      className={device?.path === drive.path ? 'selected' : undefined}
                      onClick={() => {
                        setDevice(drive)
                        setDeviceModal(false)
                      }}
                    >
                      <span className="export-drive-list-icon">
                        <DriveIcon />
                      </span>
                      <span className="export-drive-list-copy">
                        <strong>{drive.name}</strong>
                        <span>{drive.path}</span>
                      </span>
                      <span className="export-drive-list-space">
                        {formatBytes(drive.freeBytes)} libres
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <footer className="export-modal-foot">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => void refreshDrives()}
              >
                Actualizar
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setDeviceModal(false)}
              >
                Cerrar
              </button>
            </footer>
          </div>
        </div>
      ) : null}
    </section>
  )
}
