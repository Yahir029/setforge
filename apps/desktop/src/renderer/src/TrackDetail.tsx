import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { formatBpm, formatDuration, formatEnergy } from '@setforge/core'
import type { CuePoint, Track } from '@setforge/core'
import type { TrackDetail as TrackDetailPayload } from '../../shared/ipc'

const CUE_COLORS = [
  '#ff7a3d',
  '#ff3d6e',
  '#7c6bff',
  '#2ee6a8',
  '#ffd166',
  '#38bdf8',
  '#f472b6',
  '#a3e635'
]

const WAVE_HEIGHT = 80

type PlayerTab = 'cues' | 'memory' | 'loops'

interface TrackDetailProps {
  trackId: string
  refreshKey: number
  onClose: () => void
  onChanged: () => void
  onError: (message: string) => void
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

type IconName =
  | 'play'
  | 'pause'
  | 'close'
  | 'trash'
  | 'folder'
  | 'spark'
  | 'prev'
  | 'next'
  | 'shuffle'
  | 'back'
  | 'forward'
  | 'info'
  | 'volume'

function Icon({ name, size = 16 }: { name: IconName; size?: number }): ReactNode {
  const paths: Record<IconName, ReactNode> = {
    play: <path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none" />,
    pause: (
      <>
        <rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" />
        <rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" />
      </>
    ),
    close: <path d="M6 6l12 12M18 6L6 18" />,
    trash: (
      <>
        <path d="M4 7h16M9 7V5h6v2M7 7l1 13h8l1-13" />
      </>
    ),
    folder: (
      <>
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <path d="M3 10h18" />
      </>
    ),
    spark: <path d="M12 3l2.1 5.4L19.5 10l-5.4 2.1L12 17.5l-2.1-5.4L4.5 10l5.4-1.6z" />,
    prev: (
      <>
        <path d="M19 5v14L8 12z" fill="currentColor" stroke="none" />
        <rect x="4" y="5" width="2.5" height="14" rx="0.6" fill="currentColor" stroke="none" />
      </>
    ),
    next: (
      <>
        <path d="M5 5v14l11-7z" fill="currentColor" stroke="none" />
        <rect x="17.5" y="5" width="2.5" height="14" rx="0.6" fill="currentColor" stroke="none" />
      </>
    ),
    shuffle: (
      <>
        <path d="M16 3h5v5" />
        <path d="M4 20 21 3" />
        <path d="M21 16v5h-5" />
        <path d="M15 15l6 6" />
        <path d="M4 4l5 5" />
      </>
    ),
    back: (
      <>
        <path d="M11 5 4 12l7 7" />
        <path d="M20 5v14" />
      </>
    ),
    forward: (
      <>
        <path d="m13 5 7 7-7 7" />
        <path d="M4 5v14" />
      </>
    ),
    info: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v6" />
        <circle cx="12" cy="7.6" r="0.9" fill="currentColor" stroke="none" />
      </>
    ),
    volume: (
      <>
        <path d="M4 9h4l5-4v14l-5-4H4z" />
        <path d="M17 9a4 4 0 0 1 0 6" />
      </>
    )
  }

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
      {paths[name]}
    </svg>
  )
}

function Artwork({ track }: { track: Track }): ReactNode {
  const [failed, setFailed] = useState(false)
  const url = track.artworkPath
    ? `setforge-media://artwork/${encodeURIComponent(track.artworkPath)}`
    : null

  if (url && !failed) {
    return <img className="player-art" src={url} alt="" onError={() => setFailed(true)} />
  }

  return (
    <span className="player-art player-art-fallback">
      <Icon name="spark" size={24} />
    </span>
  )
}

export default function TrackDetail({
  trackId,
  refreshKey,
  onClose,
  onChanged,
  onError
}: TrackDetailProps): ReactNode {
  const [detail, setDetail] = useState<TrackDetailPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [analyzing, setAnalyzing] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [mediaDuration, setMediaDuration] = useState(0)
  const [canvasWidth, setCanvasWidth] = useState(0)
  const [addingCue, setAddingCue] = useState(false)
  const [volume, setVolume] = useState(0.8)
  const [shuffle, setShuffle] = useState(false)
  const [showGrid, setShowGrid] = useState(true)
  const [showInfo, setShowInfo] = useState(false)
  const [showCues, setShowCues] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [tab, setTab] = useState<PlayerTab>('cues')

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const waveRef = useRef<HTMLDivElement | null>(null)
  const waveInnerRef = useRef<HTMLDivElement | null>(null)
  const playheadRef = useRef<HTMLDivElement | null>(null)

  const load = useCallback(
    async (reset: boolean): Promise<void> => {
      setLoading(true)
      try {
        const payload = await window.api.library.getTrackDetail(trackId)
        setDetail(payload)
        if (reset) {
          setTime(0)
          setMediaDuration(0)
          setPlaying(false)
        }
      } catch (error) {
        onError(
          error instanceof Error ? error.message : 'No se pudo cargar el track.'
        )
      } finally {
        setLoading(false)
      }
    },
    [onError, trackId]
  )

  useEffect(() => {
    setDetail(null)
    setTime(0)
    setMediaDuration(0)
    setPlaying(false)
    setZoom(1)
    void load(true)
  }, [load])

  useEffect(() => {
    if (refreshKey > 0) void load(false)
    // Only refresh when the parent finishes an analysis run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey])

  useEffect(() => {
    const element = waveInnerRef.current
    if (!element) return

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) setCanvasWidth(entry.contentRect.width)
    })

    observer.observe(element)
    setCanvasWidth(element.clientWidth)
    return () => observer.disconnect()
  }, [detail, zoom])

  const duration = mediaDuration || detail?.track.duration || 0

  useEffect(() => {
    const ratio = duration > 0 ? clamp(time / duration, 0, 1) : 0
    if (playheadRef.current) playheadRef.current.style.left = `${ratio * 100}%`
  }, [time, duration])

  useEffect(() => {
    if (!playing) return

    let frame = 0
    const tick = (): void => {
      const audio = audioRef.current
      if (audio) {
        const total = audio.duration
        if (Number.isFinite(total) && total > 0) {
          const ratio = clamp(audio.currentTime / total, 0, 1)
          if (playheadRef.current) playheadRef.current.style.left = `${ratio * 100}%`
        }
      }
      frame = requestAnimationFrame(tick)
    }

    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing])

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume
  }, [volume, detail])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || canvasWidth <= 0) return

    const context = canvas.getContext('2d')
    if (!context) return

    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(canvasWidth * dpr)
    canvas.height = Math.round(WAVE_HEIGHT * dpr)
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    context.clearRect(0, 0, canvasWidth, WAVE_HEIGHT)

    const peaks = detail?.track.waveform ?? []
    const track = detail?.track
    const total = mediaDuration || track?.duration || 0

    if (!track || peaks.length === 0) {
      context.fillStyle = 'rgba(255, 255, 255, 0.08)'
      context.fillRect(0, WAVE_HEIGHT / 2 - 1, canvasWidth, 2)
      return
    }

    if (showGrid && track.bpm && track.bpm > 0 && total > 0) {
      const beat = 60 / track.bpm
      const offset = track.beatOffset ?? 0
      const limit = Math.min(4000, Math.ceil(total / beat) + 2)
      for (let index = 0; index < limit; index += 1) {
        const position = offset + index * beat
        if (position > total) break
        const x = (position / total) * canvasWidth
        context.fillStyle =
          index % 4 === 0 ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.05)'
        context.fillRect(Math.round(x), 0, 1, WAVE_HEIGHT)
      }
    }

    const bars = Math.max(80, Math.min(380, Math.floor(canvasWidth / 3)))
    const middle = WAVE_HEIGHT / 2
    const gradient = context.createLinearGradient(0, 0, canvasWidth, 0)
    gradient.addColorStop(0, '#ff9a4d')
    gradient.addColorStop(0.55, '#ff7a3d')
    gradient.addColorStop(1, '#ff3d6e')
    const barWidth = Math.max(1, canvasWidth / bars - 1)

    for (let bar = 0; bar < bars; bar += 1) {
      const from = Math.floor((bar * peaks.length) / bars)
      const to = Math.max(from + 1, Math.floor(((bar + 1) * peaks.length) / bars))
      let value = 0
      for (let index = from; index < to; index += 1) {
        const peak = peaks[index] ?? 0
        if (peak > value) value = peak
      }

      const height = Math.max(1, (value / 255) * (WAVE_HEIGHT * 0.92))
      context.globalAlpha = 0.45 + 0.55 * (value / 255)
      context.fillStyle = gradient
      context.fillRect((bar / bars) * canvasWidth, middle - height / 2, barWidth, height)
    }

    context.globalAlpha = 1

    for (const cue of detail.cuePoints) {
      if (total <= 0) continue
      const x = clamp(cue.position / total, 0, 1) * canvasWidth
      context.fillStyle = cue.color ?? CUE_COLORS[0] ?? '#ff7a3d'
      context.fillRect(Math.round(x), 0, 2, WAVE_HEIGHT)
      context.beginPath()
      context.moveTo(x - 4, 0)
      context.lineTo(x + 4, 0)
      context.lineTo(x, 6)
      context.closePath()
      context.fill()
    }
  }, [canvasWidth, detail, mediaDuration, showGrid])

  const seekTo = useCallback((seconds: number): void => {
    const audio = audioRef.current
    if (!audio) return
    const total = audio.duration
    const target = Number.isFinite(total) && total > 0 ? clamp(seconds, 0, total) : seconds
    audio.currentTime = target
    setTime(target)
  }, [])

  const handleWaveClick = useCallback(
    (event: MouseEvent<HTMLDivElement>): void => {
      const inner = waveInnerRef.current
      if (!inner) return
      const rect = inner.getBoundingClientRect()
      if (rect.width <= 0) return
      const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1)
      seekTo(ratio * duration)
    },
    [duration, seekTo]
  )

  const togglePlayback = useCallback(async (): Promise<void> => {
    const audio = audioRef.current
    if (!audio) return

    if (audio.paused) {
      try {
        await audio.play()
        setPlaying(true)
      } catch {
        onError('No se pudo reproducir este archivo.')
      }
    } else {
      audio.pause()
      setPlaying(false)
    }
  }, [onError])

  const addCue = useCallback(async (): Promise<void> => {
    if (!detail || addingCue) return

    setAddingCue(true)
    try {
      const position = audioRef.current?.currentTime ?? 0
      const color = CUE_COLORS[detail.cuePoints.length % CUE_COLORS.length] ?? '#ff7a3d'
      const cue = await window.api.library.addCuePoint(
        detail.track.id,
        Math.round(position * 100) / 100,
        `Cue ${detail.cuePoints.length + 1}`,
        color
      )
      setDetail((current) =>
        current ? { ...current, cuePoints: [...current.cuePoints, cue].sort((a, b) => a.position - b.position) } : current
      )
    } catch (error) {
      onError(error instanceof Error ? error.message : 'No se pudo añadir el cue.')
    } finally {
      setAddingCue(false)
    }
  }, [addingCue, detail, onError])

  const removeCue = useCallback(
    async (cue: CuePoint): Promise<void> => {
      try {
        await window.api.library.deleteCuePoint(cue.id)
        setDetail((current) =>
          current
            ? { ...current, cuePoints: current.cuePoints.filter((item) => item.id !== cue.id) }
            : current
        )
      } catch (error) {
        onError(error instanceof Error ? error.message : 'No se pudo borrar el cue.')
      }
    },
    [onError]
  )

  const analyze = useCallback(async (): Promise<void> => {
    if (!detail || analyzing) return

    setAnalyzing(true)
    try {
      const summary = await window.api.library.analyzeTracks([detail.track.id], true)
      if (summary.failed > 0) {
        onError(summary.errors[0] ?? 'No se pudo analizar el track.')
      } else {
        await load(false)
        onChanged()
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : 'No se pudo analizar el track.')
    } finally {
      setAnalyzing(false)
    }
  }, [analyzing, detail, load, onChanged, onError])

  const track = detail?.track
  const beatSeconds = track?.bpm && track.bpm > 0 ? 60 / track.bpm : 0.5

  if (loading && !track) {
    return (
      <section className="player player-loading" aria-label="Reproductor">
        <span className="spinner" />
        Cargando reproductor…
      </section>
    )
  }

  if (!track) {
    return (
      <section className="player player-loading" aria-label="Reproductor">
        No se pudo cargar el track.
      </section>
    )
  }

  return (
    <section
      className={`player${showCues ? '' : ' no-cues'}`}
      aria-label="Reproductor"
    >
      <div className="player-main">
        <header className="player-head">
          <div className="player-identity">
            <Artwork track={track} />
            <div className="player-copy">
              <h3 title={track.title}>{track.title}</h3>
              <p>{track.artist}</p>
              <span>{[track.album, track.year].filter(Boolean).join(' · ') || 'Sin álbum'}</span>
              <div className="player-stars" aria-label={`Rating ${track.rating ?? 0} de 5`}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <span key={star} className={star <= (track.rating ?? 0) ? 'on' : undefined}>
                    ★
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="player-meta">
            <div className="player-meta-box">
              <strong>{formatBpm(track.bpm)}</strong>
              <span>BPM</span>
            </div>
            <div className="player-meta-box key">
              <strong>{track.camelotKey ?? track.musicalKey ?? '—'}</strong>
              <span>KEY</span>
            </div>
            <button
              className="player-layout"
              type="button"
              onClick={() => setShowCues((value) => !value)}
            >
              Layout <span>▾</span>
            </button>
          </div>

          <button
            className="player-close"
            type="button"
            onClick={onClose}
            aria-label="Cerrar reproductor"
          >
            <Icon name="close" size={15} />
          </button>
        </header>

        <div className="player-transport">
          <button
            className="transport-play"
            type="button"
            onClick={() => void togglePlayback()}
            aria-label={playing ? 'Pausar' : 'Reproducir'}
          >
            <Icon name={playing ? 'pause' : 'play'} size={15} />
          </button>
          <button
            className="transport-btn"
            type="button"
            title="Reiniciar"
            onClick={() => seekTo(0)}
          >
            <Icon name="prev" />
          </button>
          <button
            className="transport-btn"
            type="button"
            title="Ir al final"
            onClick={() => seekTo(duration)}
          >
            <Icon name="next" />
          </button>
          <button
            className={`transport-btn${shuffle ? ' active' : ''}`}
            type="button"
            title="Shuffle"
            aria-pressed={shuffle}
            onClick={() => setShuffle((value) => !value)}
          >
            <Icon name="shuffle" />
          </button>

          <span className="transport-sep" />

          <button
            className="transport-btn"
            type="button"
            title="Retroceder 4 beats"
            onClick={() => seekTo(time - beatSeconds * 4)}
          >
            <Icon name="back" />
          </button>
          <span className="transport-beat">4</span>
          <button
            className="transport-btn"
            type="button"
            title="Avanzar 4 beats"
            onClick={() => seekTo(time + beatSeconds * 4)}
          >
            <Icon name="forward" />
          </button>

          <span className="transport-sep" />

          <button
            className={`transport-btn${showInfo ? ' active' : ''}`}
            type="button"
            title="Información del track"
            onClick={() => setShowInfo((value) => !value)}
          >
            <Icon name="info" />
          </button>
          <button
            className="transport-btn"
            type="button"
            title="Mostrar en la carpeta"
            onClick={() => void window.api.library.revealTrack(track.id)}
          >
            <Icon name="folder" />
          </button>
          <button
            className="transport-btn"
            type="button"
            title={track.analyzedAt ? 'Reanalizar' : 'Analizar'}
            onClick={() => void analyze()}
            disabled={analyzing}
          >
            <Icon name="spark" />
          </button>

          <label className="player-volume" title="Volumen">
            <Icon name="volume" size={14} />
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(event) => setVolume(Number(event.target.value))}
              aria-label="Volumen"
            />
          </label>
        </div>

        {showInfo ? (
          <div className="player-info">
            <span>
              <em>Género</em> {track.genre ?? '—'}
            </span>
            <span>
              <em>Energía</em> {formatEnergy(track.energy)}
            </span>
            <span>
              <em>Duración</em> {formatDuration(track.duration)}
            </span>
            <span className="player-info-file" title={track.filePath}>
              {track.filePath.split('/').pop()}
            </span>
          </div>
        ) : null}

        <div className="player-wave-row">
          <button
            className={`player-grid${showGrid ? ' active' : ''}`}
            type="button"
            onClick={() => setShowGrid((value) => !value)}
            title="Mostrar u ocultar la rejilla"
          >
            GRID
          </button>

          <div
            className="wave player-wave"
            ref={waveRef}
            role="slider"
            tabIndex={0}
            aria-label="Posición del track"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(time)}
            onClick={handleWaveClick}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft') seekTo(time - 5)
              if (event.key === 'ArrowRight') seekTo(time + 5)
            }}
          >
            <div className="wave-inner" ref={waveInnerRef} style={{ width: `${zoom * 100}%` }}>
              <canvas ref={canvasRef} className="wave-canvas" />
              <div className="wave-playhead" ref={playheadRef} />
            </div>
            {!track.waveform?.length ? (
              <span className="wave-empty">Analiza el track para generar la waveform</span>
            ) : null}
          </div>

          <div className="player-zoom">
            <button
              type="button"
              aria-label="Alejar"
              onClick={() => setZoom((value) => Math.max(1, value - 1))}
            >
              −
            </button>
            <button
              type="button"
              aria-label="Acercar"
              onClick={() => setZoom((value) => Math.min(6, value + 1))}
            >
              +
            </button>
          </div>
        </div>

        <div className="player-time">
          <span>{formatDuration(time)}</span>
          <span>{formatDuration(duration)}</span>
        </div>
      </div>

      {showCues ? (
        <aside className="player-cues" aria-label="Cues y loops">
          <div className="player-tabs" role="tablist">
            {(['cues', 'memory', 'loops'] as PlayerTab[]).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={tab === item}
                className={tab === item ? 'active' : undefined}
                onClick={() => setTab(item)}
              >
                {item === 'cues' ? 'CUES' : item === 'memory' ? 'MEMORY' : 'LOOPS'}
              </button>
            ))}
          </div>

          <div className="player-cue-list">
            {tab === 'cues' ? (
              <>
                {detail?.cuePoints.length === 0 ? (
                  <p className="player-cue-empty">
                    Reproduce el track y pulsa + para marcar una entrada.
                  </p>
                ) : (
                  detail?.cuePoints.map((cue, index) => (
                    <div className="player-cue-row" key={cue.id}>
                      <button
                        className="player-cue-jump"
                        type="button"
                        onClick={() => seekTo(cue.position)}
                      >
                        <span
                          className="cue-dot"
                          style={{ background: cue.color ?? CUE_COLORS[index % CUE_COLORS.length] }}
                        />
                        <span className="cue-label">{cue.label ?? `Cue ${index + 1}`}</span>
                        <em>{formatDuration(cue.position)}</em>
                      </button>
                      <button
                        className="player-cue-delete"
                        type="button"
                        onClick={() => void removeCue(cue)}
                        aria-label={`Borrar ${cue.label ?? `cue ${index + 1}`}`}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    </div>
                  ))
                )}
                <button
                  className="player-cue-add"
                  type="button"
                  onClick={() => void addCue()}
                  disabled={addingCue}
                  title="Añadir cue en la posición actual"
                >
                  +
                </button>
              </>
            ) : (
              <>
                <p className="player-cue-empty">
                  {tab === 'memory'
                    ? 'Aún no hay memory points en este track.'
                    : 'Aún no hay loops guardados en este track.'}
                </p>
                <button className="player-cue-add" type="button" disabled>
                  +
                </button>
              </>
            )}
          </div>
        </aside>
      ) : null}

      <audio
        ref={audioRef}
        src={`setforge-media://audio/${track.id}`}
        preload="metadata"
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setMediaDuration(event.currentTarget.duration)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
    </section>
  )
}
