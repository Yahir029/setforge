import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { AccessStatus, CloudStatus } from '../../shared/ipc'
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY, loadSettings, type AppSettings as SettingsState } from './settings'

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
  disabled?: boolean
}

function SelectRow({ title, hint, value, options, onChange, disabled }: SelectRowProps): ReactNode {
  return (
    <div className={`settings-row${disabled ? ' is-disabled' : ''}`}>
      <div className="settings-row-text">
        <strong>{title}</strong>
        {hint ? <span>{hint}</span> : null}
      </div>
      <select className="settings-select" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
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
  disabled?: boolean
}

function FolderRow({ title, hint, value, actionLabel = 'Cambiar carpeta', onAction, disabled }: FolderRowProps): ReactNode {
  return (
    <div className={`settings-row${disabled ? ' is-disabled' : ''}`}>
      <div className="settings-row-text">
        <strong>{title}</strong>
        {hint ? <span>{hint}</span> : null}
        <code className="settings-path">{value}</code>
      </div>
      <button className="btn btn-ghost btn-small" type="button" disabled={disabled} onClick={onAction}>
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

function readableError(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback
  return (
    error.message
      .replace(/^Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^Error:\s*/i, '')
      .trim() || fallback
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
  accessStatus?: AccessStatus | null
  cloudStatus?: CloudStatus | null
  onAccessSignOut?: () => Promise<void>
  onAccessDeleteAccount?: () => Promise<void>
  onCloudSyncNow?: () => void
  onCloudConnect?: () => void
  onCloudSignInWithGoogle?: () => void
  onCloudSignOut?: () => void
  onOpenDownloadFolder?: () => void
  onDownloadAllCloudTracks?: () => void
  onRemoveCloudDownloads?: () => void | Promise<void>
  initialSection?: SettingsSection
}

export default function SettingsPage({
  onNotify,
  libraryStats,
  accessStatus = null,
  cloudStatus = null,
  onAccessSignOut,
  onAccessDeleteAccount,
  onCloudSyncNow,
  onCloudConnect,
  onCloudSignInWithGoogle,
  onCloudSignOut,
  onOpenDownloadFolder,
  onDownloadAllCloudTracks,
  onRemoveCloudDownloads,
  initialSection = 'account'
}: SettingsPageProps): ReactNode {
  const [section, setSection] = useState<SettingsSection>(initialSection)
  const [settings, setSettings] = useState<SettingsState>(loadSettings)
  const [showMoreStats, setShowMoreStats] = useState(false)
  const [insights, setInsights] = useState<{ topGenres: Array<{label:string;value:number}>; mostPlayed: Array<{label:string;value:number}>; topArtists: Array<{label:string;value:number}>; longestTracks: Array<{label:string;value:number;trackId?:string;artworkPath?:string|null;title?:string}>; topPlaylists: Array<{label:string;value:number}>; heaviestTracks: Array<{label:string;value:number;trackId?:string;artworkPath?:string|null;title?:string}> } | null>(null)
  const [cloudDownloadDialog, setCloudDownloadDialog] = useState<'on' | 'off' | null>(null)
  const [downloadDir, setDownloadDir] = useState('')
  const [backups, setBackups] = useState<{ items: Array<{ name: string; path: string; size: number; createdAt: string | null }>; totalBytes: number; dir: string } | null>(null)
  const [backupBusy, setBackupBusy] = useState<string | null>(null)
  const [passwordModal, setPasswordModal] = useState(false)
  const [chartMode, setChartMode] = useState<'bpm' | 'key' | 'genre'>('bpm')
  const [dist, setDist] = useState<{ bpm: Array<{label:string;value:number}>; key: Array<{label:string;value:number}>; genre: Array<{label:string;value:number}> }>({ bpm: [], key: [], genre: [] })
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [freeSpace, setFreeSpace] = useState('—')
  const downloadAllCloud = settings.downloadAllCloudTracks
  const signedIn = Boolean(accessStatus?.signedIn)

  const submitPasswordChange = async (): Promise<void> => {
    setPasswordError(null)
    if (!accessStatus?.hasPassword) {
      setPasswordError(
        'Esta cuenta entra con Google. Cambia la contraseña desde tu cuenta de Google.'
      )
      return
    }
    if (!currentPassword) {
      setPasswordError('Escribe tu contraseña actual.')
      return
    }
    if (newPassword.length < 6) {
      setPasswordError('La contraseña debe tener al menos 6 caracteres.')
      return
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Las contraseñas no coinciden.')
      return
    }
    setPasswordBusy(true)
    try {
      await window.api.access.changePassword(currentPassword, newPassword)
      setPasswordModal(false)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      onNotify('success', 'Contraseña actualizada.')
    } catch (error) {
      setPasswordError(readableError(error, 'No se pudo actualizar la contraseña.'))
    } finally {
      setPasswordBusy(false)
    }
  }

  const loadBackups = async (): Promise<void> => {
    try { setBackups(await window.api.backups.list()) } catch { /* ignore */ }
  }

  useEffect(() => {
    if (section !== 'backups') return
    void loadBackups()
  }, [section])

  useEffect(() => {
    if (section !== 'stats') return
    void window.api.library.getInsights().then(setInsights).catch(() => {})
  }, [section])

  useEffect(() => {
    if (section !== 'account') return
    void (async () => {
      try {
        if (cloudStatus?.driveConnected) {
          const q = await window.api.cloud.driveQuota()
          if (q.connected && q.freeBytes != null) {
            setFreeSpace(`${(q.freeBytes / 1024 ** 3).toFixed(2)} GB (Drive)`)
            return
          }
        }
      } catch {
        // fall back to local disk
      }
      try {
        const info = await window.api.system.getDiskFree()
        if (info?.freeBytes != null) {
          setFreeSpace(`${(info.freeBytes / 1024 ** 3).toFixed(2)} GB (disco)`)
        }
      } catch {}
    })()
  }, [section, cloudStatus?.driveConnected])

  useEffect(() => {
    void window.api.cloud.setOptions({
      selectiveUpload: settings.selectiveUpload,
      skipUploadTracks: settings.skipUploadTracks
    }).catch(() => {})
  }, [settings.selectiveUpload, settings.skipUploadTracks])

  useEffect(() => {
    void window.api.system.setConfirmQuit(settings.confirmBeforeQuit).catch(() => {})
  }, [settings.confirmBeforeQuit])

  useEffect(() => {
    void window.api.library.getDistributions().then(setDist).catch(() => {})
  }, [libraryStats?.tracks, libraryStats?.analyzed])

  useEffect(() => {
    void window.api.cloud
      .downloadStatus()
      .then((status) => setDownloadDir(status.downloadDir))
      .catch(() => {})
  }, [])

  const patch = (values: Partial<SettingsState>): void => {
    setSettings((previous) => {
      const next = { ...previous, ...values }
      try {
        window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Storage may be unavailable; keep the in-memory value.
      }
      return next
    })
  }

  const stats = libraryStats ?? { tracks: 0, playlists: 0, analyzed: 0, duplicates: 0 }

  const syncReady = Boolean(cloudStatus?.userId)
  const cloudConnected = Boolean(cloudStatus?.driveConnected)
  const cloudUser =
    cloudStatus?.cloudEmail ??
    cloudStatus?.cloudDisplayName ??
    cloudStatus?.displayName ??
    accessStatus?.email ??
    null
  const lastSyncLabel = cloudStatus?.lastSyncAt
    ? new Date(cloudStatus.lastSyncAt).toLocaleString('es-MX')
    : 'Sin sincronizar'

  const account = (
    <div className="settings-section">
      <div className="account-head">
        <div>
          <h3>Cuenta</h3>
          <p className="settings-lead">Tu perfil, la nube y el estado de tu biblioteca.</p>
        </div>
        <button
          className="btn btn-ghost account-logout"
          type="button"
          onClick={() => void onAccessSignOut?.()}
        >
          Cerrar sesión
          <span aria-hidden="true">↪</span>
        </button>
      </div>

      <div className="account-columns">
        <div className="account-column">
          <section className="settings-panel account-card">
            <header className="account-card-head">
              <span className="account-card-icon" aria-hidden="true">◉</span>
              <h4>USUARIO</h4>
            </header>
            <div className="account-info-list">
              <div className="account-info-row">
                <span>Nombre:</span>
                <strong>
                  {accessStatus?.displayName ?? 'DJ SetForge'}
                  <em aria-hidden="true">›</em>
                </strong>
              </div>
              <div className="account-info-row">
                <span>Correo:</span>
                <strong>
                  {accessStatus?.email ?? '—'}
                  <em aria-hidden="true">›</em>
                </strong>
              </div>
              <div className="account-info-row">
                <span>Suscripción:</span>
                <strong className="account-accent">{settings.subscription}</strong>
              </div>
              <div className="account-info-row">
                <span>Última sincronización:</span>
                <strong>{lastSyncLabel}</strong>
              </div>
            </div>
          </section>

          <section className="settings-panel account-card">
            <header className="account-card-head">
              <span className="account-card-icon" aria-hidden="true">☁</span>
              <h4>NUBE</h4>
            </header>
            <div className="account-info-list">
              <div className="account-info-row">
                <span>Google Drive:</span>
                <strong className={cloudConnected ? 'account-online' : undefined}>
                  {cloudConnected ? (cloudStatus?.cloudEmail ?? 'Conectado') : 'Sin conectar'}
                  <em aria-hidden="true">›</em>
                </strong>
              </div>
              <div className="account-info-row">
                <span>Sincronización:</span>
                <strong className={syncReady ? 'account-online' : undefined}>
                  {syncReady ? 'Activa' : 'Sin conectar'}
                </strong>
              </div>
              <div className="account-info-row">
                <span>Pistas subidas:</span>
                <strong>{syncReady ? stats.tracks.toLocaleString('es-MX') : '—'}</strong>
              </div>
              <div className="account-info-row">
                <span>Espacio libre:</span>
                <strong>{freeSpace}</strong>
              </div>
              <div className="account-info-row">
                <span>Descarga automática:</span>
                <strong>{settings.downloadAllCloudTracks ? 'Activada' : 'Desactivada'}</strong>
              </div>
            </div>
            <div className="settings-actions">
              {syncReady ? (
                <>
                  <button className="btn btn-ghost btn-small" type="button" onClick={() => onCloudSyncNow?.()}>
                    Sincronizar ahora
                  </button>
                  {!cloudConnected ? (
                    <button className="btn btn-primary btn-small" type="button" onClick={() => onCloudSignInWithGoogle?.()}>
                      Conectar Google Drive
                    </button>
                  ) : null}
                  <button className="btn btn-ghost btn-small" type="button" onClick={() => onCloudSignOut?.()}>
                    Desconectar
                  </button>
                </>
              ) : (
                <button className="btn btn-primary btn-small" type="button" onClick={() => onCloudSignInWithGoogle?.()}>
                  Conectar Google Drive
                </button>
              )}
            </div>
          </section>
        </div>

        <aside className="account-column account-column-side">
          <section className="settings-panel account-card">
            <header className="account-card-head">
              <span className="account-card-icon" aria-hidden="true">♫</span>
              <h4>BIBLIOTECA</h4>
            </header>
            <div className="account-info-list account-library-list">
              <div className="account-info-row">
                <span>Pistas:</span>
                <strong>{stats.tracks.toLocaleString('es-MX')}</strong>
              </div>
              <div className="account-info-row">
                <span>Cues / Loops:</span>
                <strong>—</strong>
              </div>
              <div className="account-info-row">
                <span>Beatgrid Tempos:</span>
                <strong>—</strong>
              </div>
              <div className="account-info-row">
                <span>Playlists:</span>
                <strong>{stats.playlists.toLocaleString('es-MX')}</strong>
              </div>
              <div className="account-info-row">
                <span>Pistas en playlists:</span>
                <strong>—</strong>
              </div>
              <div className="account-info-row">
                <span>Pistas descargadas:</span>
                <strong>0</strong>
              </div>
              <div className="account-info-row">
                <span>Tamaño total:</span>
                <strong>—</strong>
              </div>
              <div className="account-info-row">
                <span>Espacio libre:</span>
                <strong>{freeSpace}</strong>
              </div>
            </div>
          </section>

          <button
            className="account-action"
            type="button"
            onClick={() => {
              if (!accessStatus?.hasPassword) {
                onNotify(
                  'success',
                  'Esta cuenta entra con Google. Cambia la contraseña desde tu cuenta de Google.'
                )
                return
              }
              setCurrentPassword('')
              setNewPassword('')
              setConfirmPassword('')
              setPasswordError(null)
              setPasswordModal(true)
            }}
          >
            <span className="account-action-icon" aria-hidden="true">⊘</span>
            <span>Cambiar contraseña</span>
            <em aria-hidden="true">›</em>
          </button>
          <button
            className="account-action"
            type="button"
            onClick={() => onNotify('success', 'Los planes de pago llegan con la nube.')}
          >
            <span className="account-action-icon" aria-hidden="true">▤</span>
            <span>Actualizar plan</span>
            <em aria-hidden="true">›</em>
          </button>
        </aside>
      </div>

      <section className="settings-panel account-overview">
        <header className="account-overview-head">
          <h4>
            <span aria-hidden="true">▥</span> RESUMEN DE LA BIBLIOTECA
          </h4>
          <div className="account-chart-filters">
            <button type="button" className={chartMode === 'key' ? 'is-active' : ''} onClick={() => setChartMode('key')}>Tonalidad</button>
            <button type="button" className={chartMode === 'bpm' ? 'is-active' : ''} onClick={() => setChartMode('bpm')}>BPM</button>
            <button type="button" className={chartMode === 'genre' ? 'is-active' : ''} onClick={() => setChartMode('genre')}>Género</button>
          </div>
        </header>
        {(() => {
          const rows = dist[chartMode] ?? []
          const max = Math.max(1, ...rows.map((r) => r.value))
          const colors = ['#a855f7', '#06b6d4', '#10b981', '#84cc16', '#ef4444', '#f59e0b', '#3b82f6', '#ec4899', '#14b8a6', '#f97316', '#8b5cf6', '#22c55e']
          return (
            <>
              <div className="account-chart">
                <span className="account-chart-max">{max}</span>
                <div className="account-chart-bars" key={chartMode}>
                  {rows.length === 0 ? (
                    <div className="settings-note" style={{ padding: '16px 0' }}>Sin datos todavía.</div>
                  ) : rows.map((row, index) => (
                    <span key={`${row.label}-${index}`} className="account-chart-bar" title={`${row.label}: ${row.value}`}>
                      <i className="account-chart-bar-fill" style={{ height: `${Math.max(4, (row.value / max) * 100)}%`, background: colors[index % colors.length], animationDelay: `${index * 35}ms` }} />
                    </span>
                  ))}
                </div>
              </div>
              <div className="account-chart-axis">
                {(rows.length === 0 ? ['—'] : rows).map((row, i) => (
                  <span key={`${typeof row === 'string' ? row : row.label}-${i}`}>{typeof row === 'string' ? row : row.label}</span>
                ))}
              </div>
            </>
          )
        })()}
      </section>

      <button
        className="account-delete"
        type="button"
        onClick={() => {
          if (window.confirm('¿Eliminar la cuenta de acceso de este equipo?')) {
            void onAccessDeleteAccount?.()
          }
        }}
      >
        <span aria-hidden="true">⚠</span>
        Eliminar cuenta
      </button>

      {passwordModal ? (
        <div className="modal-backdrop" onClick={() => { if (!passwordBusy) setPasswordModal(false) }}>
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <h3>Cambiar contraseña</h3>
            <p className="modal-copy">
              Define una contraseña nueva para {accessStatus?.email ?? 'tu cuenta de acceso'}.
            </p>
            <div className="account-auth-field">
              <span>Contraseña actual</span>
              <input
                type="password"
                value={currentPassword}
                autoFocus
                autoComplete="current-password"
                placeholder="Tu contraseña actual"
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            </div>
            <div className="account-auth-field">
              <span>Nueva contraseña</span>
              <input
                type="password"
                value={newPassword}
                autoFocus
                autoComplete="new-password"
                placeholder="Mínimo 6 caracteres"
                onChange={(event) => setNewPassword(event.target.value)}
              />
            </div>
            <div className="account-auth-field">
              <span>Confirmar contraseña</span>
              <input
                type="password"
                value={confirmPassword}
                autoComplete="new-password"
                placeholder="Repite la contraseña"
                onChange={(event) => setConfirmPassword(event.target.value)}
              />
            </div>
            {passwordError ? <p className="account-auth-error">{passwordError}</p> : null}
            <div className="modal-actions">
              <button className="btn btn-ghost" type="button" disabled={passwordBusy} onClick={() => setPasswordModal(false)}>
                CANCELAR
              </button>
              <button className="btn btn-primary" type="button" disabled={passwordBusy} onClick={() => void submitPasswordChange()}>
                {passwordBusy ? 'GUARDANDO…' : 'GUARDAR'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )

  const fmtDur = (seconds: number): string => {
    const s = Math.max(0, Math.round(seconds))
    const m = Math.floor(s / 60)
    const r = s % 60
    return `${m}:${String(r).padStart(2, '0')}`
  }

  type InsightItem = { label: string; value: number; trackId?: string; artworkPath?: string | null; title?: string }

  const ArtThumb = ({ item }: { item: InsightItem }) => {
    const [failed, setFailed] = useState(false)
    const url = item.artworkPath ? `setforge-media://artwork/${encodeURIComponent(item.artworkPath)}` : null
    if (url && !failed) return <img className="stats-art" src={url} alt="" loading="lazy" onError={() => setFailed(true)} />
    return <span className="stats-art stats-art-fallback">♪</span>
  }

  const StatList = ({ label, items, suffix, formatter, showArt }: { label: string; items: InsightItem[]; suffix?: string; formatter?: (v:number)=>string; showArt?: boolean }) => (
    <div className="stats-panel">
      <h5>{label}</h5>
      {items.length === 0 ? <p className="stats-empty">Sin datos todavía.</p> : (
        <ol className="stats-list">
          {items.map((item, idx) => (
            <li key={`${label}-${item.trackId ?? item.label}-${idx}`} className="stats-list-row">
              <span className="stats-list-main">
                {showArt ? <ArtThumb item={item} /> : null}
                <span className="stats-list-label" title={item.title ?? item.label}>{showArt ? (item.title ?? item.label) : item.label}</span>
              </span>
              <strong className="stats-list-value">{formatter ? formatter(item.value) : item.value}{suffix ?? ''}</strong>
            </li>
          ))}
        </ol>
      )}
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
          <StatList label="Mejores géneros" items={insights?.topGenres ?? []} suffix=" tracks" />
          <StatList label="Más reproducidas" items={insights?.mostPlayed ?? []} suffix=" plays" />
          <StatList label="Mejores artistas" items={insights?.topArtists ?? []} suffix=" tracks" />
          <StatList label="Pistas más largas" items={insights?.longestTracks ?? []} formatter={fmtDur} showArt />
          {showMoreStats ? (
            <>
              <StatList label="Mejores playlists" items={insights?.topPlaylists ?? []} suffix=" tracks" />
              <StatList label="Pistas más pesadas" items={insights?.heaviestTracks ?? []} suffix=" MB" showArt />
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
          <Toggle title="Actualizaciones automáticas" hint="Requiere un canal de actualizaciones; no disponible en esta versión." checked={settings.automaticUpdates} onChange={(v) => patch({ automaticUpdates: v })} disabled />
          <Toggle title="Confirmar antes de salir" checked={settings.confirmBeforeQuit} onChange={(v) => patch({ confirmBeforeQuit: v })} />
          <Toggle title="Habilitar registros" hint="Guarda registros de la app en SETFORGE/Logs para diagnóstico." checked={settings.enableLogs} onChange={(v) => {
            patch({ enableLogs: v })
            void window.api.library.setEnableLogs(v).catch(() => {})
          }} />
          <Toggle title="Reproducción automática" hint="Inicia la reproducción al abrir un track." checked={settings.autoPlay} onChange={(v) => patch({ autoPlay: v })} />
          <Toggle title="Bloquear reproducción en pausa" hint="No disponible en esta versión." checked={settings.gatePlaybackWhenPaused} onChange={(v) => patch({ gatePlaybackWhenPaused: v })} disabled />
          <Toggle title="Cuantizar cues (snap a la rejilla)" checked={settings.quantizeCues} onChange={(v) => patch({ quantizeCues: v })} />
          <Toggle title="Subir versión ligera a Google Drive" hint="Convierte tus canciones a MP3 192kbps y las sube a Drive para acceder desde cualquier dispositivo" checked={settings.uploadAudioToDrive} onChange={(v) => patch({ uploadAudioToDrive: v })} />
          <SelectRow title="Mostrar añadidos recientemente" value={settings.showRecentlyAdded} options={['1 day', '1 week', '1 month', 'Never']} onChange={(v) => patch({ showRecentlyAdded: v })} />
          <FolderRow
            title="Música descargada"
            value={downloadDir || 'Carpeta de descargas de SetForge'}
            actionLabel="Abrir carpeta"
            onAction={() => {
              if (onOpenDownloadFolder) {
                onOpenDownloadFolder()
              } else {
                void window.api.cloud.openDownloadFolder()
              }
            }}
          />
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
          <Toggle title="Vigilar carpeta" checked={settings.watchFolder} onChange={(v) => patch({ watchFolder: v })} />
          {settings.watchFolder ? (
            <FolderRow
              title="Carpeta vigilada"
              value={settings.watchFolderPath || 'Sin carpeta seleccionada'}
              actionLabel="Seleccionar"
              onAction={() => {
                void window.api.library.pickFolder().then((folder) => {
                  if (folder) {
                    patch({ watchFolderPath: folder })
                    onNotify('success', `Carpeta vigilada: ${folder}`)
                  }
                })
              }}
            />
          ) : null}
          <Toggle title="Excluir pistas menores a 10 s" checked={settings.excludeTracksUnder10s} onChange={(v) => patch({ excludeTracksUnder10s: v })} />
          <Toggle title="Excluir cues de Serato en el análisis (pendiente)" hint="Pendiente: la importación/lectura de cues Serato no está integrada en este flujo." checked={settings.excludeSeratoCues} onChange={(v) => patch({ excludeSeratoCues: v })} disabled />
          <Toggle title="Excluir 'Serato Markers2' duplicados (pendiente)" hint="Pendiente: la importación/lectura de cues Serato no está integrada en este flujo." checked={settings.excludeDuplicateSeratoMarkers} onChange={(v) => patch({ excludeDuplicateSeratoMarkers: v })} disabled />
          <Toggle title="Excluir cues de MIK en el análisis (pendiente)" hint="Pendiente: la importación/lectura de cues MIK no está integrada en este flujo." checked={settings.excludeMikCues} onChange={(v) => patch({ excludeMikCues: v })} disabled />
          <Toggle title="Importar carpetas como playlists" checked={settings.importFoldersAsPlaylists} onChange={(v) => patch({ importFoldersAsPlaylists: v })} />
          <Toggle title="Añadir cue en el primer beat" checked={settings.autoAddCueOnFirstBeat} onChange={(v) => patch({ autoAddCueOnFirstBeat: v })} />
          <Toggle
            title="Completar metadatos y carátulas en línea"
            hint="Al analizar, rellena género, año, sello, rating y comentarios con Deezer/iTunes y añade la carátula cuando falte."
            checked={settings.fetchOnlineMetadata}
            onChange={(v) => patch({ fetchOnlineMetadata: v })}
          />
        </Group>

        <Group title="Exportación">
          <Toggle title="Auto-exportar" hint="Exporta automáticamente tus playlists a la carpeta indicada." checked={settings.autoExport} onChange={(v) => patch({ autoExport: v })} />
          <FolderRow
            title="Carpeta de auto-exportación"
            value={settings.autoExportFolder || '~/Music/SetForge Export'}
            actionLabel="Seleccionar"
            disabled={!settings.autoExport}
            onAction={() => {
              if (!settings.autoExport) return
              void window.api.library.pickFolder().then((folder) => {
                if (folder) {
                  patch({ autoExportFolder: folder })
                  onNotify('success', `Carpeta de exportación: ${folder}`)
                }
              })
            }}
          />
          <SelectRow title="Formato de auto-exportación" value={settings.autoExportFormat} options={['Playlist M3U', 'Rekordbox XML', 'Traktor NML']} disabled={!settings.autoExport} onChange={(v) => patch({ autoExportFormat: v })} />
          <Toggle title="Corrección de offset MP3 (cues/waveform EngineDJ/VDJ)" hint="Se aplicará cuando esté disponible el motor de exportación correspondiente." checked={settings.mp3OffsetFix} onChange={(v) => patch({ mp3OffsetFix: v })} disabled />
          <Toggle title="Excluir cues de AutoGrid" hint="Disponible cuando se integre la lectura de cues externos." checked={settings.excludeAutoGridCues} onChange={(v) => patch({ excludeAutoGridCues: v })} disabled />
          <Toggle title="Exportar playlists legacy de VDJ" hint="Disponible cuando se integre la escritura de VirtualDJ." checked={settings.exportVdjLegacyPlaylists} onChange={(v) => patch({ exportVdjLegacyPlaylists: v })} disabled />
        </Group>
      </div>
    </div>
  )

  const cloud = (
    <div className="settings-section">
      <div className="settings-panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h3 style={{ margin: 0 }}>Sincronización en la nube</h3>
            <span className={`settings-chip ${syncReady ? '' : 'muted'}`}>
              {syncReady ? 'SYNC ONLINE' : 'SYNC OFFLINE'}
            </span>
          </div>
          <a className="btn btn-ghost" href="https://setforge.app/guides/cloud" target="_blank" rel="noreferrer">
            Cloud Setup Guide
          </a>
        </div>

        {!cloudConnected ? (
          <div className="settings-cloud-layout">
            <div className="settings-cloud-copy">
              <p className="settings-cloud-intro">
                Cuando está activo, SetForge sincroniza tu biblioteca en la nube y sube tus pistas a tu
                almacenamiento en la nube, donde tienes el control total.
              </p>
              <ul className="settings-bullets">
                <li>Sincroniza tu biblioteca en tu ordenador de escritorio, portátil y teléfono.</li>
                <li>Organiza listas de reproducción y haz ediciones en cualquier dispositivo.</li>
                <li>Transmite en otros dispositivos, o descarga y escucha sin conexión (offline).</li>
              </ul>
              <div className="settings-cloud-cta">
                {signedIn ? (
                  <>
                    <p className="settings-cloud-cta-label">Conecta tu almacenamiento en la nube para habilitar la sincronización:</p>
                    <button className="btn btn-primary settings-cloud-connect" type="button" onClick={() => onCloudSignInWithGoogle?.()}>
                      Conectar Google Drive
                    </button>
                  </>
                ) : (
                  <>
                    <p className="settings-cloud-cta-label">Primero activa tu cuenta de acceso a SetForge:</p>
                    <button className="btn btn-primary settings-cloud-connect" type="button" onClick={() => setSection('account')}>
                      Ir a Cuenta
                    </button>
                  </>
                )}
              </div>
            </div>
            <div className="settings-cloud-visual" aria-hidden="true">
              <div className="cloud-visual-card">
                <div className="cloud-visual-icon">☁</div>
                <div className="cloud-visual-devices">
                  <span>Escritorio</span>
                  <span>Portátil</span>
                  <span>Teléfono</span>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="settings-cloud-connected">
            <div className="settings-callout" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div>
                <strong style={{ color: '#22c55e' }}>Google Drive Connected</strong>
                <p style={{ margin: '4px 0 0' }}>
                  {cloudStatus?.cloudEmail ?? cloudStatus?.cloudDisplayName ?? cloudStatus?.displayName ?? cloudStatus?.userId ?? 'Cuenta conectada'}
                </p>
              </div>
              <button className="btn btn-ghost" type="button" onClick={() => onCloudSignOut?.()}>
                Disconnect
              </button>
            </div>

            <div className="settings-actions">
              <button className="btn btn-primary" type="button" onClick={() => onCloudSyncNow?.()}>
                Force Sync-Check
              </button>
            </div>

            <div className="settings-row">
              <div className="settings-row-text">
                <strong>Download All Tracks From Cloud</strong>
                <span className="settings-muted">
                  Descarga automáticamente toda tu música subida a este dispositivo. Una vez descargadas,
                  las pistas cargan más rápido y se pueden exportar.
                </span>
              </div>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={downloadAllCloud}
                  onChange={(e) => {
                    const next = e.target.checked
                    // Revert visual toggle until the user confirms.
                    e.target.checked = downloadAllCloud
                    setCloudDownloadDialog(next ? 'on' : 'off')
                  }}
                />
                <span />
              </label>
            </div>

            {cloudDownloadDialog ? (
              <div className="modal-backdrop" onClick={() => setCloudDownloadDialog(null)}>
                <div className="modal-card" onClick={(event) => event.stopPropagation()}>
                  <h3>
                    {cloudDownloadDialog === 'on'
                      ? 'Descargar todas las pistas desde la nube'
                      : 'Detener y eliminar descargas'}
                  </h3>
                  <p className="modal-copy">
                    {cloudDownloadDialog === 'on'
                      ? 'Esta acción puede tardar un tiempo en completarse y puede fallar si no hay suficiente espacio en tu disco. Una vez descargadas, tu música estará en la carpeta de descargas de SetForge (Ajustes > Nube > Open Download Folder).'
                      : 'Las pistas en tu almacenamiento en la nube ya no se descargarán en esta computadora y las descargas existentes se eliminarán.'}
                  </p>
                  <div className="modal-actions">
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => setCloudDownloadDialog(null)}
                    >
                      CANCELAR
                    </button>
                    <button
                      className={`btn ${cloudDownloadDialog === 'on' ? 'btn-primary' : 'btn-danger'}`}
                      type="button"
                      onClick={() => {
                        const turningOn = cloudDownloadDialog === 'on'
                        setCloudDownloadDialog(null)
                        patch({ downloadAllCloudTracks: turningOn })
                        if (turningOn) {
                          onDownloadAllCloudTracks?.()
                        } else {
                          void onRemoveCloudDownloads?.()
                        }
                      }}
                    >
                      {cloudDownloadDialog === 'on' ? 'DESCARGAR TODO' : 'APAGAR'}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="settings-actions">
              <button className="btn btn-ghost" type="button" onClick={() => onOpenDownloadFolder?.()}>
                Open Download Folder
              </button>
            </div>

            <p className="settings-status">
              {cloudStatus?.lastSyncAt ? `Última sincronización: ${cloudStatus.lastSyncAt}` : 'Aún no se ha sincronizado.'}
              {cloudStatus?.lastError ? ` · Error: ${cloudStatus.lastError}` : ''}
            </p>
          </div>
        )}
      </div>
    </div>
  )

  const [downloadStatus, setDownloadStatus] = useState<{ downloaded: number; pending: number; downloadDir: string } | null>(null)
  const [downloadBusy, setDownloadBusy] = useState<string | null>(null)

  useEffect(() => {
    if (section !== 'downloads') return
    void window.api.cloud.downloadStatus().then(setDownloadStatus).catch(() => {})
  }, [section])

  const refreshDownloadStatus = async (): Promise<void> => {
    try { setDownloadStatus(await window.api.cloud.downloadStatus()) } catch { /* ignore */ }
  }

  const downloads = (
    <div className="settings-section">
      <div className="settings-panel">
        <h3>Descargas</h3>
        <p className="settings-lead">Gestión de pistas descargadas desde la nube.</p>
        <div className="settings-metrics">
          <div>
            <span>Pistas descargadas</span>
            <strong>{downloadStatus?.downloaded ?? 0}</strong>
          </div>
          <div>
            <span>Pendientes por descargar</span>
            <strong>{downloadStatus?.pending ?? 0}</strong>
          </div>
        </div>
        <div className="settings-actions">
          <button className="btn btn-ghost" type="button" onClick={() => void window.api.cloud.openDownloadFolder()}>
            Abrir carpeta de descargas
          </button>
          <button className="btn btn-ghost" type="button" disabled={downloadBusy !== null} onClick={() => void (async () => {
            setDownloadBusy('verify')
            try {
              const r = await window.api.cloud.verifyDownloads()
              setDownloadStatus(r)
              onNotify('success', r.pending > 0 ? `${r.pending} pista(s) pendientes de descarga.` : 'No hay descargas pendientes.')
            } catch (e) { onNotify('error', e instanceof Error ? e.message : 'No se pudo verificar.') }
            finally { setDownloadBusy(null) }
          })()}>
            {downloadBusy === 'verify' ? 'Verificando...' : 'Verificar descargas'}
          </button>
          <button className="btn btn-ghost" type="button" disabled={downloadBusy !== null} onClick={() => void (async () => {
            setDownloadBusy('cleanup')
            try {
              const r = await window.api.cloud.cleanupOrphanDownloads()
              await refreshDownloadStatus()
              onNotify('success', r.removed > 0 ? `${r.removed} archivo(s) huérfano(s) eliminado(s).` : 'No se encontraron descargas huérfanas.')
            } catch (e) { onNotify('error', e instanceof Error ? e.message : 'No se pudo limpiar.') }
            finally { setDownloadBusy(null) }
          })()}>
            {downloadBusy === 'cleanup' ? 'Limpiando...' : 'Eliminar descargas huérfanas'}
          </button>
          <button className="btn btn-ghost" type="button" disabled={downloadBusy !== null} onClick={() => void (async () => {
            setDownloadBusy('flatten')
            try {
              const r = await window.api.cloud.flattenDownloads()
              await refreshDownloadStatus()
              onNotify('success', r.moved > 0 ? `${r.moved} archivo(s) movido(s) a la carpeta principal.` : 'Carpetas de descarga ya están planas.')
            } catch (e) { onNotify('error', e instanceof Error ? e.message : 'No se pudo aplanar.') }
            finally { setDownloadBusy(null) }
          })()}>
            {downloadBusy === 'flatten' ? 'Aplanando...' : 'Aplanar carpetas de descarga'}
          </button>
        </div>
        <p className="settings-status">
          <span className="status-dot" /> {downloadStatus ? `Carpeta: ${downloadStatus.downloadDir}` : 'Sin información de descargas'}
        </p>
      </div>
    </div>
  )

  const fmtBytes = (bytes: number): string => {
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${bytes} B`
  }
  const fmtDate = (iso: string | null): string => {
    if (!iso) return '—'
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return '—'
    return d.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })
  }

  const backupsView = (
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
            <span className="settings-muted">{fmtBytes(backups?.totalBytes ?? 0)}</span>
          </div>
          <div className="settings-row">
            <div className="settings-row-text">
              <strong>Abrir carpeta de copias</strong>
              {backups?.dir ? <span>{backups.dir}</span> : null}
            </div>
            <button className="btn btn-ghost btn-small" type="button" onClick={() => void window.api.backups.openFolder().catch((e) => onNotify('error', e instanceof Error ? e.message : 'No se pudo abrir la carpeta.'))}>
              Abrir
            </button>
          </div>
        </Group>
        <Group title="SetForge — Copia y restauración">
          <div className="settings-actions">
            <button className="btn btn-primary" type="button" disabled={backupBusy !== null} onClick={() => void (async () => {
              setBackupBusy('create')
              try {
                await window.api.backups.create({ maxBackups: settings.numberOfBackups })
                await loadBackups()
                onNotify('success', 'Copia de seguridad creada.')
              } catch (e) { onNotify('error', e instanceof Error ? e.message : 'No se pudo crear la copia.') }
              finally { setBackupBusy(null) }
            })()}>
              {backupBusy === 'create' ? 'Creando...' : 'Crear nueva copia'}
            </button>
          </div>
          {!backups || backups.items.length === 0 ? (
            <p className="settings-status">No se encontraron copias.</p>
          ) : (
            <div className="backup-list">
              {backups.items.map((item) => (
                <div className="backup-row" key={item.name}>
                  <div className="backup-meta">
                    <strong>{item.name}</strong>
                    <span>{fmtDate(item.createdAt)} · {fmtBytes(item.size)}</span>
                  </div>
                  <div className="backup-actions">
                    <button className="btn btn-ghost btn-small" type="button" disabled={backupBusy !== null} onClick={() => void (async () => {
                      if (!window.confirm(`¿Restaurar "${item.name}"? La app recargará la base de datos.`)) return
                      setBackupBusy(item.name)
                      try {
                        await window.api.backups.restore(item.name)
                        await loadBackups()
                        onNotify('success', 'Copia restaurada. Reinicia la app para ver todos los cambios.')
                      } catch (e) { onNotify('error', e instanceof Error ? e.message : 'No se pudo restaurar la copia.') }
                      finally { setBackupBusy(null) }
                    })()}>Restaurar</button>
                    <button className="btn btn-ghost btn-small danger" type="button" disabled={backupBusy !== null} onClick={() => void (async () => {
                      if (!window.confirm(`¿Eliminar la copia "${item.name}"?`)) return
                      setBackupBusy(item.name)
                      try { await window.api.backups.remove(item.name); await loadBackups(); onNotify('success', 'Copia eliminada.') }
                      catch (e) { onNotify('error', e instanceof Error ? e.message : 'No se pudo eliminar la copia.') }
                      finally { setBackupBusy(null) }
                    })()}>Eliminar</button>
                  </div>
                </div>
              ))}
            </div>
          )}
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
            <button className="btn btn-ghost btn-small" type="button" onClick={() => { void window.api.library.openLogs().catch((e) => onNotify('error', e instanceof Error ? e.message : 'No se pudo abrir la carpeta de registros.')) }}>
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
    backups: backupsView,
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
