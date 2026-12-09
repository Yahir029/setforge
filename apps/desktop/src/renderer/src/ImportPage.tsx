import { useEffect, useRef, useState } from 'react'
import type { DragEvent, ReactNode } from 'react'
import type { CloudSyncProgress } from '../../shared/ipc'

type StepStatus = 'idle' | 'active' | 'done' | 'skipped' | 'error'

interface ProgressStep {
  key: string
  label: string
  description: string
  cloud?: boolean
}

const PROGRESS_STEPS: ProgressStep[] = [
  {
    key: 'save',
    label: 'Guardar en SetForge',
    description: 'Guarda pistas, cues, playlists y carpetas en la base de datos.'
  },
  {
    key: 'analyse',
    label: 'Analizar tracks',
    description: 'Extrae metadatos, carátulas y datos de forma de onda.'
  },
  {
    key: 'smart',
    label: 'Actualizar smart playlists',
    description: 'Añade pistas nuevas a las listas inteligentes.'
  },
  {
    key: 'artwork',
    label: 'Subir carátulas',
    description: 'Sube las carátulas al almacenamiento en la nube.'
  },
  {
    key: 'upload',
    label: 'Subir tracks',
    description: 'Sube pistas y formas de onda a la nube.',
    cloud: true
  },
  {
    key: 'sync',
    label: 'Sincronizar bases de datos',
    description: 'Sincroniza playlists y carpetas en todos los dispositivos.'
  }
]

type PickerKind = 'file' | 'folder'

interface ToggleDef {
  key: string
  label: string
  default: boolean
}

interface ImporterDef {
  id: string
  name: string
  guide: string
  picker: PickerKind
  extensions?: string[]
  fileTitle: string
  pathPlaceholder: string
  dropHint: string
  startLabel: string
  toggles: ToggleDef[]
  emptyMessage?: string
}

const FULL_IMPORTERS: ImporterDef[] = [
  {
    id: 'onelibrary',
    name: 'OneLibrary (BETA)',
    guide: 'OneLibrary Import Guide',
    picker: 'file',
    extensions: ['db', 'sqlite', 'sqlite3'],
    fileTitle: 'Selecciona tu archivo OneLibrary',
    pathPlaceholder: 'Ruta del archivo OneLibrary',
    dropHint: 'Haz clic en Editar para seleccionar tu archivo o suelta tu db aquí',
    startLabel: 'INICIAR IMPORTACIÓN',
    toggles: [
      { key: 'analysis', label: 'Waveform/Grid Analysis', default: true },
      { key: 'mirror', label: 'Mirror Mode', default: false }
    ]
  },
  {
    id: 'rekordbox-xml',
    name: 'Rekordbox XML',
    guide: 'Rekordbox XML Import Guide',
    picker: 'file',
    extensions: ['xml'],
    fileTitle: 'Selecciona el XML de Rekordbox',
    pathPlaceholder: 'Ruta del archivo .xml',
    dropHint: 'Haz clic en Editar para seleccionar tu archivo o suelta tu xml aquí',
    startLabel: 'INICIAR IMPORTACIÓN',
    toggles: [
      { key: 'analysis', label: 'Track Analysis', default: true },
      { key: 'mirror', label: 'Mirror Mode', default: false }
    ]
  },
  {
    id: 'rekordbox',
    name: 'Rekordbox',
    guide: 'Rekordbox Import Guide',
    picker: 'folder',
    fileTitle: 'Selecciona la carpeta de Rekordbox',
    pathPlaceholder: 'Ruta de la carpeta de Rekordbox',
    dropHint: 'Haz clic en Editar para seleccionar tu carpeta o suéltala aquí',
    startLabel: 'INICIAR IMPORTACIÓN',
    toggles: [
      { key: 'analysis', label: 'Track Analysis', default: true },
      { key: 'mirror', label: 'Mirror Mode', default: false }
    ]
  },
  {
    id: 'traktor',
    name: 'Traktor',
    guide: 'TRAKTOR Import Guide',
    picker: 'file',
    extensions: ['nml'],
    fileTitle: 'Selecciona el NML de Traktor',
    pathPlaceholder: 'Ruta del archivo .nml',
    dropHint: 'Haz clic en Editar para seleccionar tu archivo o suelta tu nml aquí',
    startLabel: 'INICIAR IMPORTACIÓN',
    toggles: [
      { key: 'analysis', label: 'Track Analysis', default: true },
      { key: 'mirror', label: 'Mirror Mode', default: false }
    ]
  },
  {
    id: 'serato',
    name: 'Serato',
    guide: 'Serato Import Guide',
    picker: 'folder',
    fileTitle: 'Selecciona la carpeta Serato/Subcrates',
    pathPlaceholder: 'Ruta de Serato / Subcrates',
    dropHint: 'Haz clic en Editar para seleccionar tu carpeta o suelta tu crate aquí',
    startLabel: 'INICIAR IMPORTACIÓN',
    toggles: [
      { key: 'analysis', label: 'Waveform/Grid Analysis', default: true },
      { key: 'mirror', label: 'Mirror Mode', default: false },
      { key: 'compat', label: 'Compatibility mode', default: false }
    ]
  },
  {
    id: 'virtualdj',
    name: 'VirtualDJ',
    guide: 'VirtualDJ Import Guide',
    picker: 'file',
    extensions: ['xml'],
    fileTitle: 'Selecciona database.xml de VirtualDJ',
    pathPlaceholder: 'Ruta de database.xml',
    dropHint: 'Haz clic en Editar para seleccionar tu archivo o suelta tu xml aquí',
    startLabel: 'INICIAR IMPORTACIÓN',
    emptyMessage: '¡No se encontraron archivos database.xml!',
    toggles: [
      { key: 'analysis', label: 'Track Analysis', default: true },
      { key: 'hotcues', label: 'Import only HOTCUES & LOOPS', default: false },
      { key: 'mirror', label: 'Mirror Mode', default: false }
    ]
  },
  {
    id: 'engine-dj',
    name: 'Engine DJ',
    guide: 'Engine DJ Import Guide',
    picker: 'folder',
    fileTitle: 'Selecciona la carpeta de Engine DJ',
    pathPlaceholder: 'Ruta de la biblioteca Engine DJ',
    dropHint: 'Haz clic en Editar para seleccionar tu carpeta o suéltala aquí',
    startLabel: 'INICIAR IMPORTACIÓN',
    toggles: [
      { key: 'analysis', label: 'Track Analysis', default: true },
      { key: 'mirror', label: 'Mirror Mode', default: false }
    ]
  },
  {
    id: 'djay-pro',
    name: 'djay Pro',
    guide: 'djay Pro Import Guide',
    picker: 'folder',
    fileTitle: 'Selecciona la biblioteca de djay Pro',
    pathPlaceholder: 'Ruta de la biblioteca djay Pro',
    dropHint: 'Haz clic en Editar para seleccionar tu carpeta o suéltala aquí',
    startLabel: 'INICIAR IMPORTACIÓN',
    toggles: [
      { key: 'analysis', label: 'Track Analysis', default: true },
      { key: 'mirror', label: 'Mirror Mode', default: false }
    ]
  },
  {
    id: 'itunes',
    name: 'iTunes / Music',
    guide: 'iTunes Import Guide',
    picker: 'file',
    extensions: ['xml'],
    fileTitle: 'Selecciona iTunes Music Library.xml',
    pathPlaceholder: 'Ruta de iTunes Music Library.xml',
    dropHint: 'Haz clic en Editar para seleccionar tu archivo o suelta tu xml aquí',
    startLabel: 'INICIAR IMPORTACIÓN',
    toggles: [
      { key: 'analysis', label: 'Track Analysis', default: true },
      { key: 'mirror', label: 'Mirror Mode', default: false }
    ]
  },
  {
    id: 'djxml',
    name: 'DJXML',
    guide: 'DJXML Import Guide',
    picker: 'file',
    extensions: ['xml'],
    fileTitle: 'Selecciona el archivo DJXML',
    pathPlaceholder: 'Ruta del archivo .xml',
    dropHint: 'Haz clic en Editar para seleccionar tu archivo o suelta tu xml aquí',
    startLabel: 'INICIAR IMPORTACIÓN',
    toggles: [
      { key: 'analysis', label: 'Track Analysis', default: true },
      { key: 'mirror', label: 'Mirror Mode', default: false }
    ]
  }
]

const M3U_IMPORTERS: ImporterDef[] = [
  'M3U Playlists',
  'Ultramixer',
  'Mixxx',
  'DJUCED',
  'DEX',
  'Cross DJ'
].map((name, index) => ({
  id: `m3u-${index}`,
  name,
  guide: name === 'M3U Playlists' ? 'M3U Import Guide' : `${name} M3U Import Guide`,
  picker: 'file',
  extensions: ['m3u', 'm3u8'],
  fileTitle: `Selecciona el M3U de ${name}`,
  pathPlaceholder: 'Ruta del archivo .m3u / .m3u8',
  dropHint: 'Haz clic en el botón para seleccionar tu archivo o suelta tu m3u aquí',
  startLabel: 'SELECCIONAR M3U PARA IMPORTAR',
  toggles: [{ key: 'analysis', label: 'Waveform/Grid Analysis', default: true }]
}))

const ALL_IMPORTERS = [...FULL_IMPORTERS, ...M3U_IMPORTERS]
const ENABLED_IMPORTERS = new Set(['m3u-0']) // M3U Playlists only (besides Tracks)

function importerHint(def: ImporterDef): string {
  if (def.id.startsWith('m3u-')) return '.m3u / .m3u8'
  if (def.picker === 'folder') return 'Carpeta'
  return `.${def.extensions?.[0] ?? 'archivo'}`
}

const NAV_GROUPS: Array<{ title: string; items: Array<{ id: string; label: string; hint: string }> }> = [
  {
    title: 'Progreso',
    items: [{ id: 'progress', label: 'Progreso', hint: 'Estado del proceso' }]
  },
  {
    title: 'Importaciones completas',
    items: [
      { id: 'tracks', label: 'Tracks', hint: 'Carpetas de música' },
      ...FULL_IMPORTERS.map((def) => ({
        id: def.id,
        label: def.name,
        hint: importerHint(def)
      }))
    ]
  },
  {
    title: 'Importaciones M3U',
    items: M3U_IMPORTERS.map((def) => ({
      id: def.id,
      label: def.name,
      hint: importerHint(def)
    }))
  }
]

function MiniIcon({ name }: { name: 'edit' | 'reload' | 'folder' }): ReactNode {
  if (name === 'edit') {
    return (
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
      </svg>
    )
  }
  if (name === 'reload') {
    return (
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 12a9 9 0 1 1-2.6-6.4" />
        <path d="M21 3v6h-6" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  )
}

function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

interface ImporterCardProps {
  def: ImporterDef
  path: string
  toggles: Record<string, boolean>
  running: boolean
  enabled?: boolean
  onPathChange: (path: string) => void
  onToggle: (key: string) => void
  onStart: (def: ImporterDef, path: string) => void
  onNotify: (kind: 'success' | 'error', message: string) => void
}

function ImporterCard({
  def,
  path,
  toggles,
  running,
  enabled = true,
  onPathChange,
  onToggle,
  onStart,
  onNotify
}: ImporterCardProps): ReactNode {
  const choose = async (): Promise<void> => {
    try {
      if (def.picker === 'folder') {
        const folder = await window.api.library.pickFolder()
        if (folder) onPathChange(folder)
      } else {
        const file = await window.api.library.pickFile(def.fileTitle, def.extensions)
        if (file) onPathChange(file)
      }
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'No se pudo abrir el selector.')
    }
  }

  const reveal = async (): Promise<void> => {
    if (!path) return
    try {
      if (def.picker === 'folder') {
        await window.api.library.openPath(path)
      } else {
        await window.api.library.revealPath(path)
      }
    } catch {
      onNotify('error', 'No se pudo abrir la carpeta.')
    }
  }

  const reload = (): void => {
    if (!path) {
      onNotify('error', 'Selecciona primero un archivo o carpeta.')
      return
    }
    onNotify('success', `${def.name}: ruta recargada (${basename(path)}).`)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    const file = event.dataTransfer.files[0]
    if (!file) return
    const dropped = (file as File & { path?: string }).path ?? file.name
    onPathChange(dropped)
  }

  return (
    <article className="importer-card importer-card-panel">
      <header className="importer-head">
        <div>
          <h4>{def.name}</h4>
          <span className="importer-subtitle">Importador de {importerHint(def)}</span>
        </div>
        <a
          className="importer-guide"
          href={`https://setforge.app/guides/${def.id}`}
          target="_blank"
          rel="noreferrer"
        >
          {def.guide}
        </a>
      </header>

      <div className="importer-toggles">
        {def.toggles.map((toggle) => (
          <button
            key={toggle.key}
            type="button"
            className={`toggle-pill${toggles[toggle.key] ? ' on' : ''}`}
            aria-pressed={toggles[toggle.key]}
            onClick={() => onToggle(toggle.key)}
          >
            <span />
            {toggle.label}
          </button>
        ))}
      </div>

      <div className="importer-path">
        <input
          className="path-input"
          value={path}
          readOnly
          placeholder={def.pathPlaceholder}
          aria-label={def.pathPlaceholder}
        />
        <button className="icon-btn" type="button" title="Editar" aria-label="Editar" onClick={() => void choose()}>
          <MiniIcon name="edit" />
        </button>
        <button className="icon-btn" type="button" title="Recargar" aria-label="Recargar" onClick={reload}>
          <MiniIcon name="reload" />
        </button>
        <button className="icon-btn" type="button" title="Carpeta" aria-label="Abrir carpeta" onClick={() => void reveal()}>
          <MiniIcon name="folder" />
        </button>
      </div>

      {def.emptyMessage && !path ? (
        <p className="importer-message">{def.emptyMessage}</p>
      ) : null}

      {!enabled ? <p className="importer-message">Pendiente (aún no disponible).</p> : null}
      <button
        className="btn btn-primary importer-start"
        type="button"
        disabled={running || !enabled}
        onClick={() => {
          if (!enabled) return
          if (!path) {
            onNotify('error', 'Selecciona un archivo o carpeta primero.')
            return
          }
          onStart(def, path)
        }}
      >
        {enabled ? def.startLabel : 'PENDIENTE'}
      </button>

      <div
        className="importer-drop"
        onDragOver={(event) => event.preventDefault()}
        onDrop={handleDrop}
      >
        {def.dropHint}
      </div>
    </article>
  )
}

interface ImportPageProps {
  onNotify: (kind: 'success' | 'error', message: string) => void
  onImportTracks: (options?: { importFoldersAsPlaylists?: boolean }) => Promise<boolean>
  onRefreshLibrary?: () => Promise<void>
  onOpenCloudSettings?: () => void
  cloudConnected?: boolean
  cloudProgress?: CloudSyncProgress | null
  importProgress?: { phase: string; processed: number; total: number; currentFile?: string } | null
}

export default function ImportPage({ onNotify, onImportTracks, onRefreshLibrary, onOpenCloudSettings, cloudConnected = false, cloudProgress = null, importProgress = null }: ImportPageProps): ReactNode {
  const [section, setSection] = useState('progress')
  const [paths, setPaths] = useState<Record<string, string>>({})
  const [toggles, setToggles] = useState<Record<string, Record<string, boolean>>>(() =>
    Object.fromEntries(
      ALL_IMPORTERS.map((def) => [
        def.id,
        Object.fromEntries(def.toggles.map((toggle) => [toggle.key, toggle.default]))
      ])
    )
  )
  const [statuses, setStatuses] = useState<Record<string, StepStatus>>(() =>
    Object.fromEntries(PROGRESS_STEPS.map((step) => [step.key, 'idle']))
  )
  const [running, setRunning] = useState(false)
  const [activeName, setActiveName] = useState<string | null>(null)
  const [tracksAnalysis, setTracksAnalysis] = useState(true)
  const [tracksFolders, setTracksFolders] = useState(() => {
    try {
      const raw = window.localStorage.getItem('setforge.settings.v1')
      if (!raw) return true
      const parsed = JSON.parse(raw) as { importFoldersAsPlaylists?: boolean }
      return parsed.importFoldersAsPlaylists ?? true
    } catch { return true }
  })
  const [showSyncComplete, setShowSyncComplete] = useState(false)
  const [awaitingCloud, setAwaitingCloud] = useState(false)
  const seenActiveSync = useRef(false)

  useEffect(() => {
    if (!cloudProgress || !awaitingCloud) return
    const { phase, uploadTotal } = cloudProgress
    if (phase === 'pulling' || phase === 'pushing' || phase === 'uploading') {
      seenActiveSync.current = true
    }
    if (phase === 'pulling' || phase === 'pushing') {
      setStatuses((prev) => ({
        ...prev,
        artwork: prev.artwork === 'skipped' ? 'skipped' : prev.artwork,
        upload: uploadTotal && uploadTotal > 0 ? prev.upload : 'active',
        sync: 'active'
      }))
    }
    if (phase === 'uploading') {
      setStatuses((prev) => ({ ...prev, artwork: 'done', upload: 'active', sync: 'idle' }))
    }
    if (phase === 'done') {
      if (!seenActiveSync.current && (uploadTotal ?? 0) === 0) return
      setStatuses((prev) => ({
        ...prev,
        artwork: prev.artwork === 'skipped' ? 'skipped' : 'done',
        upload: 'done',
        sync: 'done'
      }))
      if ((uploadTotal ?? 0) > 0) {
        setShowSyncComplete(true)
      } else {
        window.setTimeout(() => resetSteps(), 2500)
      }
      setAwaitingCloud(false)
      seenActiveSync.current = false
    }
    if (phase === 'error') {
      if (!seenActiveSync.current) return
      setStatuses((prev) => ({ ...prev, sync: 'error' }))
      setAwaitingCloud(false)
      seenActiveSync.current = false
    }
  }, [awaitingCloud, cloudProgress?.phase, cloudProgress?.uploadTotal, cloudProgress?.uploadDone, cloudProgress?.pushed, cloudProgress?.pulled])

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => window.setTimeout(resolve, ms))

  const resetSteps = (): void => {
    setStatuses(Object.fromEntries(PROGRESS_STEPS.map((step) => [step.key, 'idle'])))
  }

  const openLogs = async (): Promise<void> => {
    try {
      await window.api.library.openLogs()
    } catch {
      onNotify('error', 'No se pudo abrir la carpeta de registros.')
    }
  }

  const startTracksImport = async (): Promise<void> => {
    if (running) return
    setSection('progress')
    setRunning(true)
    setActiveName('Tracks')
    seenActiveSync.current = false
    setAwaitingCloud(cloudConnected)
    resetSteps()

    setStatuses((previous) => ({ ...previous, save: 'active' }))
    const imported = await onImportTracks({ importFoldersAsPlaylists: tracksFolders })

    if (!imported) {
      resetSteps()
      setAwaitingCloud(false)
      setRunning(false)
      setActiveName(null)
      return
    }

    setStatuses((previous) => ({ ...previous, save: 'done', analyse: tracksAnalysis ? 'active' : 'skipped' }))
    if (tracksAnalysis) {
      await sleep(300)
      setStatuses((previous) => ({ ...previous, analyse: 'done' }))
    }
    setStatuses((previous) => ({ ...previous, smart: 'active' }))
    await sleep(300)
    setStatuses((previous) => ({
      ...previous,
      smart: 'done',
      artwork: cloudConnected ? 'idle' : 'skipped',
      upload: cloudConnected ? 'idle' : 'skipped',
      sync: cloudConnected ? 'idle' : 'skipped'
    }))
    setRunning(false)
    setActiveName(null)
    if (cloudConnected) {
      setAwaitingCloud(true)
    } else {
      onNotify('success', 'Importación de Tracks completada.')
    }
  }

  const startM3UImport = async (def: ImporterDef, path: string): Promise<void> => {
    if (running) return
    setSection('progress')
    setRunning(true)
    setActiveName(def.name)
    seenActiveSync.current = false
    setAwaitingCloud(cloudConnected)
    resetSteps()
    setStatuses((prev) => ({ ...prev, save: 'active' }))
    try {
      const raw = window.localStorage.getItem('setforge.settings.v1')
      const s = raw ? JSON.parse(raw) as { excludeTracksUnder10s?: boolean } : {}
      const summary = await window.api.library.importM3U(path, { excludeTracksUnder10s: s.excludeTracksUnder10s ?? true })
      setStatuses((prev) => ({ ...prev, save: 'done', analyse: 'skipped', smart: 'done', artwork: cloudConnected ? 'idle' : 'skipped', upload: cloudConnected ? 'idle' : 'skipped', sync: cloudConnected ? 'idle' : 'skipped' }))
      await onRefreshLibrary?.()
      onNotify('success', `M3U importado: ${summary.imported} nuevos · ${summary.updated} actualizados${summary.failed ? ` · ${summary.failed} con error` : ''}. Playlist: ${summary.playlistName ?? 'M3U'}.`)
      if (cloudConnected) setAwaitingCloud(true)
    } catch (error) {
      resetSteps()
      onNotify('error', error instanceof Error ? error.message : 'No se pudo importar el M3U.')
      setAwaitingCloud(false)
    } finally {
      setRunning(false)
      setActiveName(null)
    }
  }

  const startSimulatedImport = async (def: ImporterDef, path: string): Promise<void> => {
    if (running) return
    setSection('progress')
    setRunning(true)
    setActiveName(def.name)
    resetSteps()

    for (const step of PROGRESS_STEPS) {
      setStatuses((previous) => ({ ...previous, [step.key]: 'active' }))
      await sleep(480)
      setStatuses((previous) => ({ ...previous, [step.key]: 'done' }))
    }

    setRunning(false)
    setActiveName(null)
    onNotify(
      'success',
      `${def.name}: ${basename(path)} validado. El importador completo llegará en una próxima fase.`
    )
  }

  const progressPanel = (
    <div className="card progress-card">
      <header className="progress-head">
        <div>
          <h3>Progreso</h3>
          <p>
            {running
              ? `Importando ${activeName ?? ''}…`
              : 'Estado de la última importación. Sin procesos en curso.'}
          </p>
        </div>
        <button className="btn btn-ghost btn-small" type="button" onClick={() => void openLogs()}>
          Abrir carpeta de registros
        </button>
      </header>

      <ol className="progress-steps">
        {PROGRESS_STEPS.map((step, index) => {
          const isUpload = step.key === 'upload'
          const uploading = isUpload && cloudProgress?.phase === 'uploading'
          const uploadTotal = cloudProgress?.uploadTotal ?? 0
          const uploadDone = cloudProgress?.uploadDone ?? 0
          const uploadFailed = cloudProgress?.uploadFailed ?? 0
          const pct = uploadTotal > 0 ? Math.round((uploadDone / uploadTotal) * 100) : 0
          return (
          <li key={step.key} className={`progress-step is-${statuses[step.key]}`}>
            <span className="step-dot">
              {statuses[step.key] === 'done' ? '✓' : index + 1}
            </span>
            <div className="step-body">
              <strong>{step.label}</strong>
              <span>{step.description}</span>
              {step.key === 'save' && statuses.save === 'active' && importProgress ? (
                <div className="upload-progress-meta"><span>{importProgress.phase === 'scanning' ? 'Escaneando...' : `${importProgress.processed}/${importProgress.total}`}</span><span>{importProgress.currentFile ?? ''}</span></div>
              ) : null}
              {isUpload && uploading ? (
                <div className="upload-progress">
                  <div className="upload-progress-bar"><div className="upload-progress-fill" style={{ width: `${pct}%` }} /></div>
                  <div className="upload-progress-meta"><span>{pct}%</span><span>{uploadDone} of {uploadTotal}</span></div>
                  <div className="upload-progress-info">
                    <div><span>Upload Speed</span><strong>Calculando...</strong></div>
                    <div><span>Currently Uploading</span><strong>{(cloudProgress?.currentFiles ?? []).join(', ') || '—'}</strong></div>
                    <div><span>Failed Uploads</span><strong>{uploadFailed}</strong></div>
                  </div>
                  <button className="btn btn-ghost btn-small" type="button" onClick={() => void window.api.cloud.stopAutoSync()}>
                    Cancel Upload
                  </button>
                </div>
              ) : null}
              {step.cloud && !cloudConnected ? (
                <button
                  className="step-cloud"
                  type="button"
                  onClick={() => onOpenCloudSettings?.()}
                >
                  Conectar nube
                </button>
              ) : null}
            </div>
          </li>
        )})}
      </ol>
      {showSyncComplete ? (
        <div className="modal-backdrop" onClick={() => { setShowSyncComplete(false); resetSteps() }}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ textAlign: 'center' }}>
            <div style={{ width: 56, height: 56, borderRadius: '50%', background: 'rgba(34,197,94,0.15)', color: '#22c55e', display: 'grid', placeItems: 'center', fontSize: 28, margin: '0 auto 12px' }}>✓</div>
            <h3>Import and sync complete.</h3>
            <div className="modal-actions" style={{ justifyContent: 'center' }}>
              <button type="button" className="btn btn-primary" onClick={() => { setShowSyncComplete(false); resetSteps() }}>Ok</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )

  const tracksPanel = (
    <article className="importer-card importer-card-panel">
      <header className="importer-head">
        <div>
          <h4>Tracks</h4>
          <span className="importer-subtitle">Importación de carpetas de música</span>
        </div>
        <a
          className="importer-guide"
          href="https://setforge.app/guides/tracks"
          target="_blank"
          rel="noreferrer"
        >
          Tracks Import Guide
        </a>
      </header>

      <div className="importer-toggles">
        <button
          type="button"
          className={`toggle-pill${tracksAnalysis ? ' on' : ''}`}
          aria-pressed={tracksAnalysis}
          onClick={() => setTracksAnalysis((value) => !value)}
        >
          <span />
          Waveform/Grid Analysis
        </button>
        <button
          type="button"
          className={`toggle-pill${tracksFolders ? ' on' : ''}`}
          aria-pressed={tracksFolders}
          onClick={() => setTracksFolders((value) => !value)}
        >
          <span />
          Import Folders As Playlists
        </button>
      </div>

      <button
        className="btn btn-primary importer-start"
        type="button"
        disabled={running}
        onClick={() => void startTracksImport()}
      >
        SELECCIONAR CARPETAS PARA IMPORTAR
      </button>

      <div
        className="importer-drop"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault()
          onNotify('success', 'Suelta la carpeta en el diálogo de importación para procesarla.')
        }}
      >
        Haz clic en el botón para seleccionar tracks/carpetas o suelta una carpeta aquí
      </div>
    </article>
  )

  return (
    <section className="settings-page" aria-label="Importar">
      <aside className="settings-nav import-nav" aria-label="Secciones de importación">
        {NAV_GROUPS.map((group) => (
          <div className="import-nav-group" key={group.title}>
            <span className="import-nav-group-title">{group.title}</span>
            {group.items.map((item) => (
              <button
                key={item.id}
                type="button"
                className={section === item.id ? 'active' : undefined}
                onClick={() => setSection(item.id)}
              >
                <strong>{item.label}</strong>
                <span>{item.hint}</span>
              </button>
            ))}
          </div>
        ))}
      </aside>

      <div className="settings-content">
        {section === 'progress' ? progressPanel : null}
        {section === 'tracks' ? tracksPanel : null}
        {ALL_IMPORTERS.map((def) =>
          section === def.id ? (
            <ImporterCard
              key={def.id}
              def={def}
              path={paths[def.id] ?? ''}
              toggles={toggles[def.id] ?? {}}
              running={running}
              enabled={ENABLED_IMPORTERS.has(def.id)}
              onPathChange={(path) =>
                setPaths((previous) => ({ ...previous, [def.id]: path }))
              }
              onToggle={(key) =>
                setToggles((previous) => ({
                  ...previous,
                  [def.id]: {
                    ...previous[def.id],
                    [key]: !previous[def.id]?.[key]
                  }
                }))
              }
              onStart={(importer, path) => {
                if (importer.id === 'm3u-0') void startM3UImport(importer, path)
                else void startSimulatedImport(importer, path)
              }}
              onNotify={onNotify}
            />
          ) : null
        )}
      </div>
    </section>
  )
}
