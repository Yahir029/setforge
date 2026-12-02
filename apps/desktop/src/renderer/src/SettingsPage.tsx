import { useState } from 'react'
import type { ReactNode } from 'react'

export type SettingsSection =
  | 'account'
  | 'stats'
  | 'advanced'
  | 'cloud'
  | 'downloads'
  | 'backups'
  | 'support'
  | 'keyboard'
  | 'reset'

interface SectionInfo {
  id: SettingsSection
  label: string
  hint: string
}

const SECTIONS: SectionInfo[] = [
  { id: 'account', label: 'Cuenta', hint: 'Perfil y biblioteca' },
  { id: 'stats', label: 'Estadísticas', hint: 'Datos de uso' },
  { id: 'advanced', label: 'Avanzado', hint: 'Motor y preferencias' },
  { id: 'cloud', label: 'Nube', hint: 'Sincronización' },
  { id: 'downloads', label: 'Descargas', hint: 'Archivos descargados' },
  { id: 'backups', label: 'Copias', hint: 'Respaldos locales' },
  { id: 'support', label: 'Soporte', hint: 'Ayuda y contacto' },
  { id: 'keyboard', label: 'Teclado', hint: 'Atajos rápidos' },
  { id: 'reset', label: 'Reinicio', hint: 'Herramientas' }
]

interface SettingsState {
  name: string
  email: string
  subscription: string
  lastSync: string
  automaticUpdates: boolean
  confirmBeforeQuit: boolean
  enableLogs: boolean
  autoPlay: boolean
  gatePlaybackWhenPaused: boolean
  quantizeCues: boolean
  orderPlaylistsAlphanumerically: boolean
  showRecentlyAdded: string
  keyDisplayFormat: string
  fontSize: string
  contrast: string
  selectiveUpload: boolean
  skipUploadTracks: boolean
  simultaneousAnalysis: number
  keyAnalysis: string
  bpmDetectionRange: string
  autoMoveRename: boolean
  watchFolder: boolean
  excludeTracksUnder10s: boolean
  excludeSeratoCues: boolean
  excludeDuplicateSeratoMarkers: boolean
  excludeMikCues: boolean
  importFoldersAsPlaylists: boolean
  autoAddCueOnFirstBeat: boolean
  autoExport: boolean
  autoExportFormat: string
  mp3OffsetFix: boolean
  excludeAutoGridCues: boolean
  exportVdjLegacyPlaylists: boolean
  numberOfBackups: string
}

const DEFAULT_SETTINGS: SettingsState = {
  name: 'DJ SetForge',
  email: 'dj@setforge.app',
  subscription: 'Plan local',
  lastSync: 'Nunca',
  automaticUpdates: true,
  confirmBeforeQuit: true,
  enableLogs: false,
  autoPlay: true,
  gatePlaybackWhenPaused: true,
  quantizeCues: true,
  orderPlaylistsAlphanumerically: false,
  showRecentlyAdded: '1 week',
  keyDisplayFormat: 'Open',
  fontSize: 'Normal',
  contrast: 'Dark Mode',
  selectiveUpload: false,
  skipUploadTracks: false,
  simultaneousAnalysis: 3,
  keyAnalysis: 'Fastest',
  bpmDetectionRange: 'None',
  autoMoveRename: false,
  watchFolder: false,
  excludeTracksUnder10s: true,
  excludeSeratoCues: false,
  excludeDuplicateSeratoMarkers: false,
  excludeMikCues: false,
  importFoldersAsPlaylists: true,
  autoAddCueOnFirstBeat: false,
  autoExport: false,
  autoExportFormat: 'Playlist M3U',
  mp3OffsetFix: false,
  excludeAutoGridCues: false,
  exportVdjLegacyPlaylists: false,
  numberOfBackups: '10'
}

const STORAGE_KEY = 'setforge.settings.v1'

function loadSettings(): SettingsState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_SETTINGS
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<SettingsState>) }
  } catch {
    return DEFAULT_SETTINGS
  }
}

interface ToggleProps {
  title: string
  hint?: string
  checked: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}

function Toggle({ title, hint, checked, onChange, disabled }: ToggleProps): ReactNode {
  return (
    <div className={`settings-row${disabled ? ' is-disabled' : ''}`}>
      <div className="settings-row-text">
        <strong>{title}</strong>
        {hint ? <span>{hint}</span> : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        className={`switch${checked ? ' on' : ''}`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span />
      </button>
    </div>
  )
}

interface SelectRowProps {
  title: string
  hint?: string
  value: string
  options: string[]
  onChange: (value: string) => void
}

function SelectRow({ title, hint, value, options, onChange }: SelectRowProps): ReactNode {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <strong>{title}</strong>
        {hint ? <span>{hint}</span> : null}
      </div>
      <select className="settings-select" value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </div>
  )
}

interface FolderRowProps {
  title: string
  hint?: string
  value: string
  actionLabel?: string
  onAction: () => void
}

function FolderRow({ title, hint, value, actionLabel = 'Cambiar carpeta', onAction }: FolderRowProps): ReactNode {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <strong>{title}</strong>
        {hint ? <span>{hint}</span> : null}
        <code className="settings-path">{value}</code>
      </div>
      <button className="btn btn-ghost btn-small" type="button" onClick={onAction}>
        {actionLabel}
      </button>
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return (
    <section className="settings-group">
      <h4>{title}</h4>
      <div className="settings-group-body">{children}</div>
    </section>
  )
}

function EmptyPanel({ label }: { label: string }): ReactNode {
  return (
    <div className="stats-panel">
      <h5>{label}</h5>
      <p className="stats-empty">Sin datos todavía.</p>
    </div>
  )
}

const SHORTCUTS: Array<{ group: string; rows: Array<[string, string]> }> = [
  {
    group: 'Lista de pistas',
    rows: [
      ['Enfocar búsqueda', 'Ctrl + F'],
      ['Seleccionar todas las pistas', 'Ctrl + A'],
      ['Deseleccionar todo', 'Esc'],
      ['Eliminar pistas seleccionadas', 'Del'],
      ['Mostrar info de pistas seleccionadas', 'Ctrl + I'],
      ['Guardar info de pista', 'Ctrl + S'],
      ['Nueva playlist', 'Ctrl + N'],
      ['Añadir seleccionadas a playlist', 'Ctrl + P'],
      ['Añadir etiquetas a seleccionadas', 'Ctrl + T'],
      ['Pista anterior / siguiente', '↑ / ↓'],
      ['Reproducir pista seleccionada', 'Enter']
    ]
  },
  {
    group: 'Reproductor',
    rows: [
      ['Mostrar info de pista', 'Ctrl + I'],
      ['Reproducir / añadir cue 1 – 8', '1 – 8'],
      ['Eliminar cue 1 – 8', 'Ctrl + 1 – 8'],
      ['Reproducir / pausar', 'Espacio'],
      ['Pista siguiente / anterior', 'Botones'],
      ['Zoom waveform + / −', 'Ctrl + + / −'],
      ['Beat jump adelante / atrás', 'Botones'],
      ['Valorar pista (1 estrella)', 'R'],
      ['Añadir a playlist', 'Ctrl + P'],
      ['Añadir etiquetas', 'Ctrl + T']
    ]
  }
]

interface SettingsPageProps {
  onNotify: (kind: 'success' | 'error', message: string) => void
  libraryStats?: {
    tracks: number
    playlists: number
    analyzed: number
    duplicates: number
  }
  onCloudSyncNow?: () => void
  onCloudSignIn?: (email: string, password: string) => void
  onCloudSignOut?: () => void
}

export default function SettingsPage({
  onNotify,
  libraryStats,
  onCloudSyncNow,
  onCloudSignIn,
  onCloudSignOut
}: SettingsPageProps): ReactNode {
  const [section, setSection] = useState<SettingsSection>('account')
  const [settings, setSettings] = useState<SettingsState>(loadSettings)
  const [showMoreStats, setShowMoreStats] = useState(false)
  const [cloudPassword, setCloudPassword] = useState('')

  const patch = (values: Partial<SettingsState>): void => {
    setSettings((previous) => {
      const next = { ...previous, ...values }
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Storage may be unavailable; keep the in-memory value.
      }
      return next
    })
  }

  const stats = libraryStats ?? { tracks: 0, playlists: 0, analyzed: 0, duplicates: 0 }

  const account = (
    <div className="settings-section">
      <div className="settings-panel">
        <h3>Cuenta</h3>
        <p className="settings-lead">Información del usuario y estado de la biblioteca local.</p>

        <Group title="Información del usuario">
          <div className="settings-row">
            <div className="settings-row-text">
              <strong>Nombre</strong>
            </div>
            <input
              className="settings-input"
              value={settings.name}
              onChange={(event) => patch({ name: event.target.value })}
            />
          </div>
          <div className="settings-row">
            <div className="settings-row-text">
              <strong>Correo electrónico</strong>
            </div>
            <input
              className="settings-input"
              type="email"
              value={settings.email}
              onChange={(event) => patch({ email: event.target.value })}
            />
          </div>
          <div className="settings-row">
            <div className="settings-row-text">
              <strong>Suscripción</strong>
            </div>
            <span className="settings-badge">{settings.subscription}</span>
          </div>
          <div className="settings-row">
            <div className="settings-row-text">
              <strong>Última sincronización</strong>
            </div>
            <span className="settings-muted">{settings.lastSync}</span>
          </div>
        </Group>

        <Group title="Acciones de cuenta">
          <div className="settings-actions">
            <button className="btn btn-ghost" type="button" onClick={() => onNotify('success', 'Sesión cerrada (modo local).')}>
              Cerrar sesión
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => onNotify('success', 'Te enviamos un enlace para cambiar la contraseña.')}>
              Cambiar contraseña
            </button>
            <button className="btn btn-primary" type="button" onClick={() => onNotify('success', 'Los planes de pago llegan con la nube.')}>
              Actualizar plan
            </button>
          </div>
        </Group>

        <Group title="Biblioteca">
          <div className="settings-metrics">
            <div>
              <span>Pistas</span>
              <strong>{stats.tracks.toLocaleString('es-MX')}</strong>
            </div>
            <div>
              <span>Cues / Loops</span>
              <strong>—</strong>
            </div>
            <div>
              <span>Beatgrid Tempos</span>
              <strong>—</strong>
            </div>
            <div>
              <span>Playlists</span>
              <strong>{stats.playlists.toLocaleString('es-MX')}</strong>
            </div>
            <div>
              <span>Pistas en playlists</span>
              <strong>—</strong>
            </div>
            <div>
              <span>Pistas descargadas</span>
              <strong>0</strong>
            </div>
            <div>
              <span>Tamaño total</span>
              <strong>—</strong>
            </div>
            <div>
              <span>Espacio libre</span>
              <strong>—</strong>
            </div>
          </div>
        </Group>

        <Group title="Resumen de la biblioteca">
          <div className="settings-chart-filters">
            <span className="settings-chip is-disabled">Tonalidad</span>
            <span className="settings-chip is-active">BPM</span>
            <span className="settings-chip">Género</span>
          </div>
          <div className="settings-chart">
            {[38, 62, 48, 74, 55, 30].map((height, index) => (
              <div className="settings-chart-col" key={index}>
                <span style={{ height: `${height}%` }} />
              </div>
            ))}
          </div>
          <div className="settings-chart-axis">
            {['1M', '4M', '5D', '7D', '9D', '9M'].map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
        </Group>

        <Group title="Zona de peligro">
          <div className="settings-row">
            <div className="settings-row-text">
              <strong>Eliminar cuenta</strong>
              <span>Borra la cuenta y todos los datos asociados. Esta acción no se puede deshacer.</span>
            </div>
            <button
              className="btn btn-danger"
              type="button"
              onClick={() => {
                if (window.confirm('¿Eliminar la cuenta y todos los datos locales?')) {
                  onNotify('error', 'Eliminación de cuenta pendiente de la nube.')
                }
              }}
            >
              Eliminar cuenta
            </button>
          </div>
        </Group>
      </div>
    </div>
  )

  const statsView = (
    <div className="settings-section">
      <div className="settings-panel">
        <div className="settings-panel-head">
          <div>
            <h3>Estadísticas</h3>
            <p className="settings-lead">Tus géneros, artistas y pistas más escuchadas.</p>
          </div>
          <button className="btn btn-ghost btn-small" type="button" onClick={() => setShowMoreStats((value) => !value)}>
            {showMoreStats ? 'Mostrar menos' : 'Mostrar más'}
          </button>
        </div>
        <div className="stats-panel-grid">
          <EmptyPanel label="Mejores géneros" />
          <EmptyPanel label="Más reproducidas" />
          <EmptyPanel label="Mejores artistas" />
          <EmptyPanel label="Pistas más largas" />
          {showMoreStats ? (
            <>
              <EmptyPanel label="Mejores playlists" />
              <EmptyPanel label="Pistas más pesadas" />
            </>
          ) : null}
        </div>
      </div>
    </div>
  )

  const advanced = (
    <div className="settings-section">
      <div className="settings-panel">
        <h3>Avanzado</h3>
        <p className="settings-lead">Control fino del motor, importación y exportación.</p>

        <Group title="General">
          <Toggle title="Actualizaciones automáticas" checked={settings.automaticUpdates} onChange={(v) => patch({ automaticUpdates: v })} />
          <Toggle title="Confirmar antes de salir" checked={settings.confirmBeforeQuit} onChange={(v) => patch({ confirmBeforeQuit: v })} />
          <Toggle title="Habilitar registros" checked={settings.enableLogs} onChange={(v) => patch({ enableLogs: v })} />
          <Toggle title="Reproducción automática" checked={settings.autoPlay} onChange={(v) => patch({ autoPlay: v })} />
          <Toggle title="Bloquear reproducción en pausa" checked={settings.gatePlaybackWhenPaused} onChange={(v) => patch({ gatePlaybackWhenPaused: v })} />
          <Toggle title="Cuantizar cues (snap a la rejilla)" checked={settings.quantizeCues} onChange={(v) => patch({ quantizeCues: v })} />
          <SelectRow title="Mostrar añadidos recientemente" value={settings.showRecentlyAdded} options={['1 day', '1 week', '1 month', 'Never']} onChange={(v) => patch({ showRecentlyAdded: v })} />
          <FolderRow title="Música descargada" value="~/Music/SetForge" onAction={() => onNotify('success', 'Selector de carpeta pendiente de integración.')} />
          <SelectRow title="Formato de tonalidad" value={settings.keyDisplayFormat} options={['Open', 'Camelot', 'Classic']} onChange={(v) => patch({ keyDisplayFormat: v })} />
          <Toggle title="Ordenar playlists alfabéticamente" checked={settings.orderPlaylistsAlphanumerically} onChange={(v) => patch({ orderPlaylistsAlphanumerically: v })} />
          <SelectRow title="Tamaño de fuente (accesibilidad)" value={settings.fontSize} options={['Small', 'Normal', 'Large']} onChange={(v) => patch({ fontSize: v })} />
          <SelectRow title="Contraste" value={settings.contrast} options={['Dark Mode', 'High Contrast']} onChange={(v) => patch({ contrast: v })} />
        </Group>

        <Group title="Subida y sincronización">
          <Toggle title="Subida selectiva" checked={settings.selectiveUpload} onChange={(v) => patch({ selectiveUpload: v })} />
          <Toggle title="Omitir subida (usar disco externo)" checked={settings.skipUploadTracks} onChange={(v) => patch({ skipUploadTracks: v })} />
        </Group>

        <Group title="Importación">
          <div className="settings-row">
            <div className="settings-row-text">
              <strong>Análisis simultáneo de pistas</strong>
              <span>{settings.simultaneousAnalysis} pistas a la vez</span>
            </div>
            <input
              className="settings-range"
              type="range"
              min={1}
              max={8}
              value={settings.simultaneousAnalysis}
              onChange={(event) => patch({ simultaneousAnalysis: Number(event.target.value) })}
            />
          </div>
          <SelectRow title="Análisis de tonalidad" value={settings.keyAnalysis} options={['Fastest', 'Balanced', 'Accurate']} onChange={(v) => patch({ keyAnalysis: v })} />
          <SelectRow title="Rango de detección de BPM" value={settings.bpmDetectionRange} options={['None', '60–120', '90–150', '120–200', 'Full']} onChange={(v) => patch({ bpmDetectionRange: v })} />
          <Toggle title="Mover y renombrar archivos automáticamente" checked={settings.autoMoveRename} onChange={(v) => patch({ autoMoveRename: v })} />
          {settings.autoMoveRename ? (
            <FolderRow
              title="Reglas de mover y renombrar"
              hint="Patrón de destino"
              value="Artista / Año / Título"
              actionLabel="Configurar"
              onAction={() => onNotify('success', 'Editor de reglas pendiente de integración.')}
            />
          ) : null}
          <Toggle title="Vigilar carpeta" checked={settings.watchFolder} onChange={(v) => patch({ watchFolder: v })} />
          {settings.watchFolder ? (
            <FolderRow
              title="Carpeta vigilada"
              value="~/Music/SetForge Watch"
              onAction={() => onNotify('success', 'Selector de carpeta pendiente de integración.')}
            />
          ) : null}
          <Toggle title="Excluir pistas menores a 10 s" checked={settings.excludeTracksUnder10s} onChange={(v) => patch({ excludeTracksUnder10s: v })} />
          <Toggle title="Excluir cues de Serato en el análisis" checked={settings.excludeSeratoCues} onChange={(v) => patch({ excludeSeratoCues: v })} />
          <Toggle title="Excluir 'Serato Markers2' duplicados" checked={settings.excludeDuplicateSeratoMarkers} onChange={(v) => patch({ excludeDuplicateSeratoMarkers: v })} />
          <Toggle title="Excluir cues de MIK en el análisis" checked={settings.excludeMikCues} onChange={(v) => patch({ excludeMikCues: v })} />
          <Toggle title="Importar carpetas como playlists" checked={settings.importFoldersAsPlaylists} onChange={(v) => patch({ importFoldersAsPlaylists: v })} />
          <Toggle title="Añadir cue en el primer beat" checked={settings.autoAddCueOnFirstBeat} onChange={(v) => patch({ autoAddCueOnFirstBeat: v })} />
        </Group>

        <Group title="Exportación">
          <Toggle title="Auto-exportar" checked={settings.autoExport} onChange={(v) => patch({ autoExport: v })} />
          <FolderRow title="Carpeta de auto-exportación" value="~/Music/SetForge Export" onAction={() => onNotify('success', 'Selector de carpeta pendiente de integración.')} />
          <SelectRow title="Formato de auto-exportación" value={settings.autoExportFormat} options={['Playlist M3U', 'Rekordbox XML', 'Traktor NML']} onChange={(v) => patch({ autoExportFormat: v })} />
          <Toggle title="Corrección de offset MP3 (cues/waveform EngineDJ/VDJ)" checked={settings.mp3OffsetFix} onChange={(v) => patch({ mp3OffsetFix: v })} />
          <Toggle title="Excluir cues de AutoGrid" checked={settings.excludeAutoGridCues} onChange={(v) => patch({ excludeAutoGridCues: v })} />
          <Toggle title="Exportar playlists legacy de VDJ" checked={settings.exportVdjLegacyPlaylists} onChange={(v) => patch({ exportVdjLegacyPlaylists: v })} />
        </Group>
      </div>
    </div>
  )

  const cloud = (
    <div className="settings-section">
      <div className="settings-panel">
        <h3>Nube</h3>
        <p className="settings-lead">
          Sincroniza playlists y cues entre equipos con Firebase. Las credenciales se configuran en
          <code> apps/desktop/.env</code>.
        </p>
        <div className="settings-row">
          <div className="settings-row-text">
            <strong>Contraseña de la nube</strong>
          </div>
          <input
            className="settings-input"
            type="password"
            placeholder="Contraseña"
            value={cloudPassword}
            onChange={(event) => setCloudPassword(event.target.value)}
          />
        </div>
        <div className="settings-callout">
          <strong>Sesión en la nube</strong>
          <p>Usa el correo de la sección Cuenta y tu contraseña de Firebase.</p>
          <div className="settings-actions">
            <button
              className="btn btn-primary"
              type="button"
              disabled={!settings.email.trim() || !cloudPassword}
              onClick={() => onCloudSignIn?.(settings.email.trim(), cloudPassword)}
            >
              Iniciar sesión
            </button>
            <button className="btn btn-primary" type="button" onClick={() => onCloudSyncNow?.()}>
              Sincronizar ahora
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => onCloudSignOut?.()}>
              Cerrar sesión
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => onNotify('success', 'La lista de precios estará disponible pronto.')}>
              Precios
            </button>
          </div>
        </div>
        <div className="settings-pending">
          <span className="settings-chip">Sincronización</span>
          <p>
            Playlists y cue points se sincronizan por usuario. Los archivos de audio permanecen
            locales en cada equipo.
          </p>
        </div>
      </div>
    </div>
  )

  const downloads = (
    <div className="settings-section">
      <div className="settings-panel">
        <h3>Descargas</h3>
        <p className="settings-lead">Gestión de pistas descargadas desde la nube.</p>
        <div className="settings-metrics">
          <div>
            <span>Pistas descargadas</span>
            <strong>0</strong>
          </div>
        </div>
        <div className="settings-actions">
          <button className="btn btn-ghost" type="button" onClick={() => onNotify('success', 'Carpeta de descargas: ~/Downloads/SetForge')}>
            Abrir carpeta de descargas
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => onNotify('success', 'No hay descargas pendientes.')}>
            Verificar descargas
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => onNotify('success', 'No se encontraron descargas huérfanas.')}>
            Eliminar descargas huérfanas
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => onNotify('success', 'Carpetas de descarga ya están planas.')}>
            Aplanar carpetas de descarga
          </button>
        </div>
        <p className="settings-status">
          <span className="status-dot" /> No hay descargas en curso
        </p>
      </div>
    </div>
  )

  const backups = (
    <div className="settings-section">
      <div className="settings-panel">
        <h3>Copias de seguridad</h3>
        <p className="settings-lead">Respaldos locales de la biblioteca y la configuración.</p>
        <Group title="Configuración">
          <SelectRow
            title="Número de copias (por aplicación)"
            value={settings.numberOfBackups}
            options={['3', '5', '10', '20', 'Unlimited']}
            onChange={(v) => patch({ numberOfBackups: v })}
          />
          <div className="settings-row">
            <div className="settings-row-text">
              <strong>Tamaño total de la carpeta de copias</strong>
            </div>
            <span className="settings-muted">0.00 GB</span>
          </div>
          <div className="settings-row">
            <div className="settings-row-text">
              <strong>Abrir carpeta de copias</strong>
            </div>
            <button className="btn btn-ghost btn-small" type="button" onClick={() => onNotify('success', 'Carpeta: ~/SetForge/backups')}>
              Abrir
            </button>
          </div>
        </Group>
        <Group title="SetForge — Copia y restauración">
          <div className="settings-actions">
            <button className="btn btn-primary" type="button" onClick={() => onNotify('success', 'Copia de seguridad creada (simulada).')}>
              Crear nueva copia
            </button>
          </div>
          <p className="settings-status">No se encontraron copias.</p>
        </Group>
      </div>
    </div>
  )

  const support = (
    <div className="settings-section">
      <div className="settings-panel">
        <h3>Soporte</h3>
        <p className="settings-lead">¿Necesitas ayuda? Estamos a un clic.</p>
        <div className="settings-link-list">
          <a href="mailto:support@setforge.app">Envíanos un correo</a>
          <a href="https://setforge.app/faq" target="_blank" rel="noreferrer">Preguntas frecuentes</a>
          <a href="https://github.com/setforge/setforge/issues" target="_blank" rel="noreferrer">Reportar un error</a>
          <a href="https://instagram.com" target="_blank" rel="noreferrer">Instagram</a>
          <a href="https://facebook.com" target="_blank" rel="noreferrer">Facebook</a>
          <a href="https://reddit.com" target="_blank" rel="noreferrer">Reddit</a>
        </div>
      </div>
    </div>
  )

  const keyboard = (
    <div className="settings-section">
      <div className="settings-panel">
        <h3>Atajos de teclado</h3>
        <p className="settings-lead">Domina la app sin levantar las manos del controlador.</p>
        <div className="settings-shortcut-groups">
          {SHORTCUTS.map((group) => (
            <div key={group.group} className="settings-shortcuts">
              <h4>{group.group}</h4>
              {group.rows.map(([action, keys]) => (
                <div className="settings-shortcut" key={action}>
                  <span>{action}</span>
                  <kbd>{keys}</kbd>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )

  const reset = (
    <div className="settings-section">
      <div className="settings-panel">
        <h3>Herramientas de reinicio</h3>
        <p className="settings-lead">Operaciones destructivas. Úsalas con precaución.</p>

        <div className="settings-danger-grid">
          <button className="settings-danger" type="button" onClick={() => window.confirm('¿Restablecer todo?') && onNotify('error', 'Restablecimiento total pendiente de integración.')}>
            <strong>Restablecer todo</strong>
            <span>Borra toda la configuración y los datos.</span>
          </button>
          <button className="settings-danger" type="button" onClick={() => window.confirm('¿Borrar la biblioteca local?') && onNotify('error', 'Biblioteca local marcada para reinicio.')}>
            <strong>Restablecer biblioteca local</strong>
            <span>Borra solo la base de datos de la biblioteca.</span>
          </button>
          <button className="settings-danger" type="button" onClick={() => onNotify('success', 'Caché limpiada (simulado).')}>
            <strong>Limpiar caché</strong>
            <span>Elimina archivos temporales.</span>
          </button>
        </div>

        <div className="settings-actions">
          <button className="btn btn-ghost" type="button" onClick={() => onNotify('success', 'Cola de subida eliminada.')}>
            Eliminar cola de subida
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => onNotify('success', 'Carátulas antiguas eliminadas.')}>
            Eliminar carátulas antiguas
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => onNotify('success', 'Waveforms antiguos eliminados.')}>
            Eliminar waveforms antiguos
          </button>
        </div>

        <Group title="Solución de problemas (AppData)">
          <p className="settings-note">
            Si algo falla tras una actualización, puedes restablecer SetForge borrando el
            contenido de la carpeta AppData.
          </p>
          <div className="settings-actions">
            <button className="btn btn-ghost btn-small" type="button" onClick={() => onNotify('success', 'Guía de AppData próximamente.')}>
              Guía para eliminar AppData
            </button>
            <button className="btn btn-ghost btn-small" type="button" onClick={() => onNotify('success', 'Carpeta AppData: ~/.config/SetForge')}>
              Abrir carpeta AppData
            </button>
            <button className="btn btn-ghost btn-small" type="button" onClick={() => onNotify('success', 'Carpeta de logs: ~/.config/SetForge/logs')}>
              Abrir carpeta de registros
            </button>
            <button className="btn btn-ghost btn-small" type="button" disabled>
              Re-sincronizar esta biblioteca
            </button>
          </div>
        </Group>
      </div>
    </div>
  )

  const content: Record<SettingsSection, ReactNode> = {
    account,
    stats: statsView,
    advanced,
    cloud,
    downloads,
    backups,
    support,
    keyboard,
    reset
  }

  return (
    <section className="settings-page">
      <aside className="settings-nav" aria-label="Secciones de ajustes">
        {SECTIONS.map((item) => (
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
      </aside>
      <div className="settings-content">{content[section]}</div>
    </section>
  )
}
