import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { formatBpm, formatDuration } from '@setforge/core'
import type { CuePoint, Track } from '@setforge/core'
import type { TrackDetail as TrackDetailPayload, TrackMetaPatch } from '../../shared/ipc'
import { loadSettings } from './settings'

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

const WAVE_HEIGHT = 92
const OVERVIEW_HEIGHT = 26
const WINDOW_SECONDS = 32
const SCRATCH_MAX_BYTES = 100 * 1024 * 1024
const SCRATCH_MAX_SECONDS = 10 * 60

function formatTrackKey(track: Track): string {
  const format = loadSettings().keyDisplayFormat
  if (format === 'Classic') return track.musicalKey ?? track.camelotKey ?? '—'
  return track.camelotKey ?? track.musicalKey ?? '—'
}

type PlayerTab = 'cues' | 'memory' | 'loops'
type PlayerLayout = 'default' | 'player1' | 'player2' | 'simple'

const TAB_LABELS: Record<PlayerTab, string> = {
  cues: 'Cues',
  memory: 'Memory',
  loops: 'Loops'
}

interface TrackDetailProps {
  trackId: string
  refreshKey: number
  autoPlayNonce?: number
  onClose: () => void
  onChanged: () => void | Promise<void>
  onError: (message: string) => void
  queue?: string[]
  onSelectTrack?: (id: string) => void
}

type RepeatMode = 'off' | 'all' | 'one'

function shuffleIds(ids: string[]): string[] {
  const copy = [...ids]
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1))
    const current = copy[index]
    copy[index] = copy[swap] ?? current
    copy[swap] = current ?? copy[swap]
  }
  return copy
}

function buildShuffleOrder(
  ids: string[],
  currentId?: string | null,
  avoidFirst?: string | null
): { order: string[]; index: number } {
  const unique = ids.filter((id, index) => ids.indexOf(id) === index)
  if (unique.length === 0) return { order: [], index: -1 }
  if (currentId && unique.includes(currentId)) {
    const rest = shuffleIds(unique.filter((id) => id !== currentId))
    return { order: [currentId, ...rest], index: 0 }
  }
  const order = shuffleIds(unique)
  if (avoidFirst && order.length > 1 && order[0] === avoidFirst) {
    const swap = 1 + Math.floor(Math.random() * (order.length - 1))
    const first = order[0]
    order[0] = order[swap] ?? first
    order[swap] = first ?? order[swap]
  }
  return { order, index: -1 }
}

interface InfoDraft {
  title: string
  artist: string
  album: string
  genre: string
  composer: string
  remixer: string
  grouping: string
  tags: string
  label: string
  comment: string
  year: string
  trackNumber: string
  bpm: string
  musicalKey: string
  energy: string
  rating: number
  isFavourite: boolean
}

function numberText(value?: number | null): string {
  return value == null || !Number.isFinite(value) ? '' : String(value)
}

function draftForTrack(track: Track): InfoDraft {
  return {
    title: track.title,
    artist: track.artist,
    album: track.album ?? '',
    genre: track.genre ?? '',
    composer: track.composer ?? '',
    remixer: track.remixer ?? '',
    grouping: track.grouping ?? '',
    tags: track.tags ?? '',
    label: track.label ?? '',
    comment: track.comment ?? '',
    year: numberText(track.year),
    trackNumber: numberText(track.trackNumber),
    bpm: numberText(track.bpm),
    musicalKey: track.musicalKey ?? '',
    energy: numberText(track.energy),
    rating: track.rating ?? 0,
    isFavourite: Boolean(track.isFavourite)
  }
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

function reverseAudioBuffer(context: AudioContext, buffer: AudioBuffer): AudioBuffer {
  const reversed = context.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate)
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const source = buffer.getChannelData(channel)
    const target = reversed.getChannelData(channel)
    for (let index = 0, mirror = source.length - 1; index < source.length; index += 1, mirror -= 1) {
      target[index] = source[mirror] ?? 0
    }
  }
  return reversed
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
  | 'repeat'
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
    repeat: (
      <>
        <path d="m17 2 4 4-4 4" />
        <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
        <path d="m7 22-4-4 4-4" />
        <path d="M21 13v1a4 4 0 0 1-4 4H3" />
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

function Artwork({ track, cacheKey }: { track: Track; cacheKey?: string }): ReactNode {
  const [failed, setFailed] = useState(false)
  const url = track.artworkPath
    ? `setforge-media://artwork/${encodeURIComponent(track.artworkPath)}${cacheKey ? `?v=${encodeURIComponent(cacheKey)}` : ''}`
    : null

  // Reset the error state whenever the cover (or its freshness key) changes,
  // otherwise a track that previously had no cover keeps showing the
  // placeholder after analysis downloads one.
  const prevPathRef = useRef<string | undefined>(track.artworkPath)
  const prevCacheRef = useRef<string | undefined>(cacheKey)
  if (prevPathRef.current !== track.artworkPath || prevCacheRef.current !== cacheKey) {
    prevPathRef.current = track.artworkPath
    prevCacheRef.current = cacheKey
    if (failed) setFailed(false)
  }

  if (url && !failed) {
    return <img className="player-art" src={url} alt="" onError={() => setFailed(true)} />
  }

  return (
    <span className="player-art player-art-fallback">
      <Icon name="spark" size={26} />
    </span>
  )
}

export default function TrackDetail({
  trackId,
  refreshKey,
  autoPlayNonce = 0,
  onClose,
  onChanged,
  onError,
  queue,
  onSelectTrack
}: TrackDetailProps): ReactNode {
  const [detail, setDetail] = useState<TrackDetailPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [analyzing, setAnalyzing] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [mediaDuration, setMediaDuration] = useState(0)
  const [canvasWidth, setCanvasWidth] = useState(0)
  const [overviewWidth, setOverviewWidth] = useState(0)
  const [addingCue, setAddingCue] = useState(false)
  const [volume, setVolume] = useState(0.8)
  const [shuffle, setShuffle] = useState(
    () => window.localStorage.getItem('setforge.playerShuffle') === '1'
  )
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(() => {
    const saved = window.localStorage.getItem('setforge.playerRepeat')
    return saved === 'all' || saved === 'one' ? saved : 'off'
  })
  const [showGrid, setShowGrid] = useState(true)
  const [showGridControls, setShowGridControls] = useState(false)
  const [jumpSize, setJumpSize] = useState(4)
  const [memoryPoints, setMemoryPoints] = useState<number[]>([])
  const [loops, setLoops] = useState<Array<{ id: string; start: number; end: number; name: string }>>([])
  const [loopDraftStart, setLoopDraftStart] = useState<number | null>(null)
  const [activeLoopIndex, setActiveLoopIndex] = useState<number | null>(null)
  const [showInfo, setShowInfo] = useState(false)
  const [infoDraft, setInfoDraft] = useState<InfoDraft | null>(null)
  const [savingInfo, setSavingInfo] = useState(false)
  const [layout, setLayout] = useState<PlayerLayout>(() => {
    const saved = window.localStorage.getItem('setforge.playerLayout')
    return saved === 'player1' || saved === 'player2' || saved === 'simple' ? saved : 'default'
  })
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false)
  const [cuesMenuOpen, setCuesMenuOpen] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [dragging, setDragging] = useState(false)
  const [tab, setTab] = useState<PlayerTab>('cues')
  const [cueBank, setCueBank] = useState<0 | 8>(0)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const overviewCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const overviewRef = useRef<HTMLDivElement | null>(null)
  const overviewPlayheadRef = useRef<HTMLDivElement | null>(null)
  const waveViewportRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{
    startX: number
    startTime: number
    moved: boolean
    lastX: number
    lastAt: number
  } | null>(null)
  const scratchRef = useRef<{ active: boolean; wasPlaying: boolean }>({
    active: false,
    wasPlaying: false
  })
  const audioContextRef = useRef<AudioContext | null>(null)
  const scrubDataRef = useRef<{
    trackId: string
    buffer: AudioBuffer
    reversed: AudioBuffer | null
  } | null>(null)
  const scrubSpeedRef = useRef(0)
  const scrubTargetRef = useRef(0)
  const lastGrainAtRef = useRef(0)
  const grainSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set())
  const volumeRef = useRef(volume)
  const playCountedRef = useRef<string | null>(null)
  const autoplayRef = useRef(false)
  const pendingAutoplayRef = useRef(false)
  const shuffleOrderRef = useRef<string[]>([])
  const shuffleIndexRef = useRef(-1)
  const trackIdRef = useRef(trackId)
  trackIdRef.current = trackId

  const load = useCallback(
    async (reset: boolean): Promise<TrackDetailPayload | null> => {
      setLoading(true)
      try {
        const payload = await window.api.library.getTrackDetail(trackId)
        setDetail(payload)
        if (reset) {
          setTime(0)
          setMediaDuration(0)
          setPlaying(false)
        }
        return payload
      } catch (error) {
        onError(
          error instanceof Error ? error.message : 'No se pudo cargar el track.'
        )
        return null
      } finally {
        setLoading(false)
      }
    },
    [onError, trackId]
  )

  useEffect(() => {
    playCountedRef.current = null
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
    if (showInfo && detail) setInfoDraft(draftForTrack(detail.track))
    // Reset the form only when opening the panel or switching tracks, never
    // while the user is typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showInfo, detail?.track.id])

  useEffect(() => {
    const element = waveViewportRef.current
    if (!element) return

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) setCanvasWidth(entry.contentRect.width)
    })

    observer.observe(element)
    setCanvasWidth(element.clientWidth)
    return () => observer.disconnect()
  }, [detail, layout])

  useEffect(() => {
    const element = overviewRef.current
    if (!element) return

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) setOverviewWidth(entry.contentRect.width)
    })

    observer.observe(element)
    setOverviewWidth(element.clientWidth)
    return () => observer.disconnect()
  }, [detail, layout])

  const duration = mediaDuration || detail?.track.duration || 0

  useEffect(() => {
    const ratio = duration > 0 ? clamp(time / duration, 0, 1) : 0
    if (overviewPlayheadRef.current) overviewPlayheadRef.current.style.left = `${ratio * 100}%`
  }, [time, duration])

  const drawMainWave = useCallback(
    (currentTime: number): void => {
      const canvas = canvasRef.current
      if (!canvas || canvasWidth <= 0) return

      const context = canvas.getContext('2d')
      if (!context) return

      const dpr = window.devicePixelRatio || 1
      const pixelWidth = Math.round(canvasWidth * dpr)
      const pixelHeight = Math.round(WAVE_HEIGHT * dpr)
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth
        canvas.height = pixelHeight
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      context.clearRect(0, 0, canvasWidth, WAVE_HEIGHT)

      const peaks = detail?.track.waveform ?? []
      const track = detail?.track
      const total = mediaDuration || track?.duration || 0
      const windowSeconds = WINDOW_SECONDS / zoom
      const start = currentTime - windowSeconds / 2
      const end = currentTime + windowSeconds / 2

      if (!track || peaks.length === 0 || total <= 0) {
        context.fillStyle = 'rgba(255, 255, 255, 0.08)'
        context.fillRect(0, WAVE_HEIGHT / 2 - 1, canvasWidth, 2)
        return
      }

      if (track.bpm && track.bpm > 0) {
        const beat = 60 / track.bpm
        const rawOffset = track.beatOffset ?? 0
        // Anchor grid to waveform start (never before 0).
        const offset = ((rawOffset % beat) + beat) % beat
        const firstBeat = Math.floor((Math.max(0, start) - offset) / beat)
        const lastBeat = Math.ceil((Math.min(total, end) - offset) / beat)
        for (let index = firstBeat; index <= lastBeat; index += 1) {
          const position = offset + index * beat
          if (position < 0 || position > total) continue
          const x = ((position - start) / windowSeconds) * canvasWidth
          if (x < -2 || x > canvasWidth + 2) continue
          const isBar = ((index % 4) + 4) % 4 === 0
          context.fillStyle = isBar ? 'rgba(255, 255, 255, 0.42)' : 'rgba(255, 255, 255, 0.16)'
          context.fillRect(Math.round(x), 0, isBar ? 2 : 1, WAVE_HEIGHT)
        }
      }

      const bars = Math.max(80, Math.min(460, Math.floor(canvasWidth / 2.4)))
      const middle = WAVE_HEIGHT / 2
      const gradient = context.createLinearGradient(0, 0, canvasWidth, 0)
      gradient.addColorStop(0, '#ff9a4d')
      gradient.addColorStop(0.55, '#ff6a2b')
      gradient.addColorStop(1, '#ff3d3d')
      const barWidth = Math.max(1, canvasWidth / bars - 0.6)

      for (let bar = 0; bar < bars; bar += 1) {
        const fromTime = start + (bar / bars) * windowSeconds
        const toTime = start + ((bar + 1) / bars) * windowSeconds
        if (toTime < 0 || fromTime > total) continue

        const from = clamp(
          Math.floor((Math.max(0, fromTime) / total) * peaks.length),
          0,
          peaks.length - 1
        )
        const to = clamp(
          Math.ceil((Math.min(total, toTime) / total) * peaks.length),
          from + 1,
          peaks.length
        )
        let value = 0
        for (let index = from; index < to; index += 1) {
          const peak = peaks[index] ?? 0
          if (peak > value) value = peak
        }

        const height = Math.max(1, (value / 255) * (WAVE_HEIGHT * 0.94))
        const x = (bar / bars) * canvasWidth

        // Blue halo behind, orange core on top (MIXO-style two-tone wave).
        context.globalAlpha = 0.5 + 0.5 * (value / 255)
        context.fillStyle = '#2f66ff'
        context.fillRect(x, middle - height / 2, barWidth, height)

        const core = height * 0.74
        context.globalAlpha = 0.85 + 0.15 * (value / 255)
        context.fillStyle = gradient
        context.fillRect(x, middle - core / 2, barWidth, core)
      }

      context.globalAlpha = 1

      // Phrase markers every 2 bars, numbered inside the visible window.
      if (track.bpm && track.bpm > 0) {
        const beat = 60 / track.bpm
        const markerSeconds = beat * 8
        const firstMarker = Math.ceil(Math.max(0, start) / markerSeconds)
        const lastMarker = Math.floor(Math.min(total, end) / markerSeconds)
        let label = 1
        for (let marker = firstMarker; marker <= lastMarker; marker += 1) {
          const position = marker * markerSeconds
          const x = ((position - start) / windowSeconds) * canvasWidth
          if (x < 0 || x > canvasWidth) continue
          context.fillStyle = 'rgba(255, 255, 255, 0.35)'
          context.fillRect(Math.round(x), 0, 1, WAVE_HEIGHT)
          context.font = '600 10px ui-sans-serif, system-ui, sans-serif'
          context.fillStyle = 'rgba(255, 255, 255, 0.8)'
          context.fillText(String(label), Math.min(x + 4, canvasWidth - 12), 13)
          label += 1
        }
      }

      // Cue markers inside the visible window.
      detail.cuePoints.forEach((cue, index) => {
        const x = ((cue.position - start) / windowSeconds) * canvasWidth
        if (x < 0 || x > canvasWidth) return
        context.fillStyle = cue.color ?? CUE_COLORS[0] ?? '#ff7a3d'
        context.fillRect(Math.round(x), 0, 2, WAVE_HEIGHT)
        context.beginPath()
        context.moveTo(x - 5, 0)
        context.lineTo(x + 5, 0)
        context.lineTo(x, 7)
        context.closePath()
        context.fill()
        context.font = '600 11px ui-sans-serif, system-ui, sans-serif'
        context.fillStyle = '#ffffff'
        context.fillText(String(index + 1), Math.min(x + 5, canvasWidth - 12), 13)
      })
    },
    [canvasWidth, detail, mediaDuration, showGrid, zoom]
  )

  useEffect(() => {
    drawMainWave(time)
  }, [drawMainWave, time])

  useEffect(() => {
    if (!playing) return

    let frame = 0
    const tick = (): void => {
      const audio = audioRef.current
      if (audio) {
        const total = audio.duration
        // While the waveform is being dragged the media element is paused, so
        // audio.currentTime stays frozen. Follow the scrub target instead of
        // redrawing the old position every frame (which made the wave freeze).
        const shownTime =
          scratchRef.current.active || dragRef.current
            ? scrubTargetRef.current
            : audio.currentTime
        if (Number.isFinite(total) && total > 0) {
          drawMainWave(shownTime)
          if (overviewPlayheadRef.current) {
            overviewPlayheadRef.current.style.left = `${clamp(shownTime / total, 0, 1) * 100}%`
          }
        }
      }
      frame = requestAnimationFrame(tick)
    }

    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, drawMainWave])

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume
  }, [volume, detail, trackId])

  useEffect(() => {
    window.localStorage.setItem('setforge.playerLayout', layout)
  }, [layout])

  useEffect(() => {
    const canvas = overviewCanvasRef.current
    if (!canvas || overviewWidth <= 0) return

    const context = canvas.getContext('2d')
    if (!context) return

    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(overviewWidth * dpr)
    canvas.height = Math.round(OVERVIEW_HEIGHT * dpr)
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    context.clearRect(0, 0, overviewWidth, OVERVIEW_HEIGHT)

    const peaks = detail?.track.waveform ?? []
    if (peaks.length === 0) {
      context.fillStyle = 'rgba(255, 255, 255, 0.08)'
      context.fillRect(0, OVERVIEW_HEIGHT / 2 - 1, overviewWidth, 2)
      return
    }

    const bars = Math.max(80, Math.min(600, Math.floor(overviewWidth / 2)))
    const middle = OVERVIEW_HEIGHT / 2
    const barWidth = Math.max(1, overviewWidth / bars - 0.5)

    for (let bar = 0; bar < bars; bar += 1) {
      const from = Math.floor((bar * peaks.length) / bars)
      const to = Math.max(from + 1, Math.floor(((bar + 1) * peaks.length) / bars))
      let value = 0
      for (let index = from; index < to; index += 1) {
        const peak = peaks[index] ?? 0
        if (peak > value) value = peak
      }

      const height = Math.max(1, (value / 255) * (OVERVIEW_HEIGHT * 0.96))
      const x = (bar / bars) * overviewWidth
      context.globalAlpha = 0.65 + 0.35 * (value / 255)
      context.fillStyle = '#2f66ff'
      context.fillRect(x, middle - height / 2, barWidth, height)
      const core = height * 0.6
      context.fillStyle = '#ff6a2b'
      context.fillRect(x, middle - core / 2, barWidth, core)
    }

    context.globalAlpha = 1
  }, [overviewWidth, detail])

  const seekTo = useCallback((seconds: number): void => {
    const audio = audioRef.current
    if (!audio) return
    const total = audio.duration
    const target = Number.isFinite(total) && total > 0 ? clamp(seconds, 0, total) : seconds
    audio.currentTime = target
    setTime(target)
  }, [])

  const waveSeconds = WINDOW_SECONDS / zoom

  useEffect(() => {
    volumeRef.current = volume
  }, [volume])

  // Decode the track once so scratching can play smooth varispeed audio.
  useEffect(() => {
    if (!detail || detail.track.id !== trackId) return
    let cancelled = false
    scrubDataRef.current = null
    const AudioCtor = window.AudioContext
    if (!AudioCtor) return
    if ((detail.track.fileSize ?? 0) > SCRATCH_MAX_BYTES) return

    const context = audioContextRef.current ?? new AudioCtor()
    audioContextRef.current = context
    if (context.state === 'suspended') {
      void context.resume().catch(() => undefined)
    }

    const load = async (): Promise<void> => {
      try {
        // The media URL streams local files and Drive audio alike. Decoding
        // keeps the buffer in memory only (never writes to disk), so cloud
        // tracks also get the turntable scratch effect while streaming.
        const response = await fetch(`setforge-media://audio/${trackId}`)
        if (!response.ok) return
        const bytes = await response.arrayBuffer()
        // Avoid decoding huge files (long mixes) just for scratching.
        if (bytes.byteLength > SCRATCH_MAX_BYTES) return
        const buffer = await context.decodeAudioData(bytes)
        if (buffer.duration > SCRATCH_MAX_SECONDS) return
        if (!cancelled) scrubDataRef.current = { trackId, buffer, reversed: null }
      } catch {
        // If decoding fails the scratch stays silent; normal playback still works.
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [trackId, detail?.track.id, detail?.track.fileSize])

  // Release audio memory when the player closes or the track changes.
  useEffect(() => {
    return () => {
      grainSourcesRef.current.forEach((source) => {
        try {
          source.stop()
        } catch {
          // Already stopped.
        }
      })
      grainSourcesRef.current.clear()
      scrubDataRef.current = null
      const context = audioContextRef.current
      audioContextRef.current = null
      if (context && context.state !== 'closed') void context.close()
    }
  }, [])

  // Granular varispeed: overlapping grains follow the pointer like a turntable.
  const playScratchGrain = useCallback((position: number, speed: number): void => {
    const context = audioContextRef.current
    const data = scrubDataRef.current
    if (!context || !data || data.trackId !== trackIdRef.current || context.state === 'closed') {
      return
    }
    if (context.state === 'suspended') {
      void context.resume().catch(() => undefined)
      return
    }
    if (context.state !== 'running') return

    const now = performance.now()
    if (now - lastGrainAtRef.current < 32) return
    lastGrainAtRef.current = now

    const totalSeconds = data.buffer.duration
    // At the very start/end there is no audio left in the drag direction.
    if (speed >= 0 && position >= totalSeconds - 0.01) return
    if (speed < 0 && position <= 0.01) return

    const backward = speed < 0
    if (backward && !data.reversed) {
      data.reversed = reverseAudioBuffer(context, data.buffer)
    }
    const buffer = backward ? data.reversed : data.buffer
    if (!buffer) return

    // Pitch follows drag speed, so slow moves sound slow and flicks sound fast.
    const rate = clamp(0.42 + Math.sqrt(Math.abs(speed)) * 0.34, 0.42, 2.2)
    const grainSeconds = 0.18
    const offset = clamp(
      backward ? totalSeconds - position : position,
      0,
      Math.max(0, totalSeconds - 0.02)
    )

    const source = context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate

    const gain = context.createGain()
    const start = context.currentTime + 0.008
    const fade = 0.025
    // ~5 grains overlap; keep the level close to normal playback so the
    // scratch is clearly audible over the previous position.
    const level = clamp(volumeRef.current, 0, 1) * 0.65
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(level, start + fade)
    gain.gain.setValueAtTime(level, start + grainSeconds - fade)
    gain.gain.linearRampToValueAtTime(0, start + grainSeconds)

    source.connect(gain)
    gain.connect(context.destination)
    grainSourcesRef.current.add(source)
    source.onended = () => {
      grainSourcesRef.current.delete(source)
      try {
        gain.disconnect()
      } catch {
        // Already disconnected.
      }
    }
    source.start(start, offset, grainSeconds * rate + 0.02)
  }, [])

  const seekFromPointer = useCallback(
    (clientX: number): void => {
      const element = waveViewportRef.current
      if (!element) return
      const rect = element.getBoundingClientRect()
      if (rect.width <= 0) return
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1)
      seekTo(time + (ratio - 0.5) * waveSeconds)
    },
    [seekTo, time, waveSeconds]
  )

  const handleWavePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      if (event.button !== 0) return
      const element = waveViewportRef.current
      if (!element) return
      event.preventDefault()
      element.setPointerCapture(event.pointerId)
      const audio = audioRef.current
      const scratch = scratchRef.current
      scratch.active = true
      scratch.wasPlaying = Boolean(audio && !audio.paused)
      scrubSpeedRef.current = 0
      scrubTargetRef.current = time
      lastGrainAtRef.current = 0
      // Pause real playback while scratching so only the scrub sound is heard.
      if (audio && !audio.paused) audio.pause()
      const context = audioContextRef.current
      if (context && context.state === 'suspended') {
        void context
          .resume()
          .then(() => {
            if (scratchRef.current.active && dragRef.current?.moved) {
              playScratchGrain(scrubTargetRef.current, scrubSpeedRef.current || 0.6)
            }
          })
          .catch(() => undefined)
      }
      dragRef.current = {
        startX: event.clientX,
        startTime: time,
        moved: false,
        lastX: event.clientX,
        lastAt: performance.now()
      }
      setDragging(true)
    },
    [playScratchGrain, time]
  )

  const handleWavePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      const drag = dragRef.current
      const element = waveViewportRef.current
      if (!drag || !element) return
      const rect = element.getBoundingClientRect()
      if (rect.width <= 0) return
      const delta = event.clientX - drag.startX
      if (Math.abs(delta) > 2) drag.moved = true

      const now = performance.now()
      const stepX = event.clientX - drag.lastX
      const stepMs = Math.max(1, now - drag.lastAt)
      drag.lastX = event.clientX
      drag.lastAt = now

      // Pointer right → earlier in the track; pointer left → later.
      const target = drag.startTime - (delta / rect.width) * waveSeconds
      const total = mediaDuration || detail?.track.duration || 0
      const position = total > 0 ? clamp(target, 0, total) : target
      // Only move the UI during the scratch; seek the media element on release.
      scrubTargetRef.current = position
      setTime(position)

      if (!drag.moved || Math.abs(stepX) < 0.3) return
      // Record speed in track-seconds per real second, smoothed for stable pitch.
      const secondsPerPixel = waveSeconds / rect.width
      const recordSpeed = (-stepX / stepMs) * secondsPerPixel * 1000
      scrubSpeedRef.current = scrubSpeedRef.current * 0.55 + recordSpeed * 0.45
      playScratchGrain(position, scrubSpeedRef.current)
    },
    [detail, mediaDuration, playScratchGrain, waveSeconds]
  )

  const handleWavePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      const drag = dragRef.current
      const element = waveViewportRef.current
      const scratch = scratchRef.current
      dragRef.current = null
      setDragging(false)
      scratch.active = false
      scrubSpeedRef.current = 0

      const audio = audioRef.current
      const wasPlaying = scratch.wasPlaying
      scratch.wasPlaying = false

      if (element) {
        if (element.hasPointerCapture(event.pointerId)) {
          element.releasePointerCapture(event.pointerId)
        }
      }
      if (drag && !drag.moved) {
        seekFromPointer(event.clientX)
      } else if (audio && drag) {
        audio.currentTime = scrubTargetRef.current
      }

      if (audio) {
        audio.pause()
        audio.playbackRate = 1
        if (wasPlaying) void audio.play().catch(() => undefined)
      }
    },
    [seekFromPointer]
  )

  const handleOverviewClick = useCallback(
    (event: MouseEvent<HTMLDivElement>): void => {
      const element = overviewRef.current
      if (!element) return
      const rect = element.getBoundingClientRect()
      if (rect.width <= 0) return
      const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1)
      seekTo(ratio * duration)
    },
    [duration, seekTo]
  )

  const restartCurrent = useCallback((): void => {
    const audio = audioRef.current
    if (!audio) return
    audio.currentTime = 0
    setTime(0)
    void audio.play().catch(() => undefined)
  }, [])

  const queueIds = queue ?? []
  const queueKey = queueIds.join('\u0000')

  // Build a fresh shuffle permutation whenever shuffle is enabled or the queue
  // changes. The current track goes first, so every other track plays exactly
  // once in random order before the cycle repeats.
  useEffect(() => {
    if (!shuffle) {
      shuffleOrderRef.current = []
      shuffleIndexRef.current = -1
      return
    }
    const built = buildShuffleOrder(queueIds, trackIdRef.current)
    shuffleOrderRef.current = built.order
    shuffleIndexRef.current = built.index
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shuffle, queueKey])

  const playTrackById = useCallback(
    (id: string): void => {
      if (!id || id === trackId) return
      autoplayRef.current = true
      pendingAutoplayRef.current = true
      onSelectTrack?.(id)
    },
    [onSelectTrack, trackId]
  )

  const playNext = useCallback(
    (auto = false): void => {
      const ids = queueIds.filter((id, index) => queueIds.indexOf(id) === index)
      if (ids.length === 0) {
        seekTo(duration)
        return
      }
      if (shuffle) {
        let order = shuffleOrderRef.current.filter((id) => ids.includes(id))
        if (order.length === 0) {
          const built = buildShuffleOrder(ids, trackId)
          order = built.order
          shuffleOrderRef.current = order
          shuffleIndexRef.current = built.index
        }
        let index = order.indexOf(trackId)
        if (index < 0) {
          const rest = order.filter((id) => id !== trackId)
          order = [trackId, ...rest]
          shuffleOrderRef.current = order
          shuffleIndexRef.current = 0
          index = 0
        }
        let nextIndex = index + 1
        if (nextIndex >= order.length) {
          // End of the shuffled cycle: repeat off stops on auto-advance;
          // repeat all (or a manual Next) starts a new shuffled cycle.
          if (auto && repeatMode === 'off') return
          if (ids.length <= 1) {
            if (repeatMode === 'all') restartCurrent()
            return
          }
          const rebuilt = buildShuffleOrder(ids, null, trackId)
          order = rebuilt.order
          shuffleOrderRef.current = order
          nextIndex = order[0] === trackId ? 1 : 0
          if (nextIndex >= order.length) return
        }
        const next = order[nextIndex]
        if (next) {
          shuffleIndexRef.current = nextIndex
          playTrackById(next)
        }
        return
      }
      const currentIdx = ids.indexOf(trackId)
      let nextIndex = currentIdx >= 0 ? currentIdx + 1 : 0
      if (nextIndex >= ids.length) {
        if (auto && repeatMode === 'off') return
        nextIndex = 0
      }
      const next = ids[nextIndex]
      if (!next) return
      if (next === trackId) {
        if (auto) restartCurrent()
        return
      }
      playTrackById(next)
    },
    [duration, playTrackById, queueIds, repeatMode, restartCurrent, seekTo, shuffle, trackId]
  )

  const playPrev = useCallback((): void => {
    if (time > 3) {
      seekTo(0)
      return
    }
    const ids = queueIds.filter((id, index) => queueIds.indexOf(id) === index)
    if (ids.length === 0) {
      seekTo(0)
      return
    }
    if (shuffle) {
      const order = shuffleOrderRef.current.filter((id) => ids.includes(id))
      const index = order.indexOf(trackId)
      if (index > 0) {
        const prev = order[index - 1]
        if (prev) {
          shuffleIndexRef.current = index - 1
          playTrackById(prev)
          return
        }
      }
      const choices = ids.filter((id) => id !== trackId)
      if (choices.length === 0) {
        seekTo(0)
        return
      }
      const pick = choices[Math.floor(Math.random() * choices.length)]
      if (pick) playTrackById(pick)
      return
    }
    const currentIdx = ids.indexOf(trackId)
    const prevIndex = currentIdx > 0 ? currentIdx - 1 : ids.length - 1
    const prev = ids[prevIndex]
    if (prev && prev !== trackId) playTrackById(prev)
    else seekTo(0)
  }, [playTrackById, queueIds, seekTo, shuffle, time, trackId])

  useEffect(() => {
    window.localStorage.setItem('setforge.playerShuffle', shuffle ? '1' : '0')
  }, [shuffle])

  useEffect(() => {
    window.localStorage.setItem('setforge.playerRepeat', repeatMode)
  }, [repeatMode])

  const cycleRepeatMode = useCallback((): void => {
    setRepeatMode((mode) => (mode === 'off' ? 'all' : mode === 'all' ? 'one' : 'off'))
  }, [])

  const tryAutoplay = useCallback((): void => {
    if (!pendingAutoplayRef.current) return
    const audio = audioRef.current
    if (!audio) return
    // Wait until the browser has enough data.
    if (audio.readyState < 2) return
    // Never start the previous track: right after `ended` the element can
    // still report the old source (and a full readyState) for a moment
    // before React swaps `src` for the next track.
    let sourcePath = ''
    try {
      sourcePath = new URL(audio.currentSrc || audio.src).pathname
    } catch {
      sourcePath = ''
    }
    if (sourcePath !== `/${trackId}`) return
    pendingAutoplayRef.current = false
    void audio.play().catch(() => {
      // Autoplay can be blocked; user can press play.
      pendingAutoplayRef.current = false
    })
  }, [trackId])

  useEffect(() => {
    if (autoPlayNonce > 0) {
      autoplayRef.current = true
      pendingAutoplayRef.current = true
    }
  }, [autoPlayNonce, trackId])

  useEffect(() => {
    if (!detail || !autoplayRef.current) return
    autoplayRef.current = false
    // Try now; if not ready yet, onCanPlay/onLoadedMetadata will retry.
    tryAutoplay()
  }, [detail, trackId, autoPlayNonce, tryAutoplay])

  const togglePlayback = useCallback(async (): Promise<void> => {
    const audio = audioRef.current
    if (!audio) return

    if (audio.paused) {
      const context = audioContextRef.current
      if (context && context.state === 'suspended') {
        void context.resume().catch(() => undefined)
      }
      try {
        await audio.play()
      } catch {
        const current = detail?.track
        if (current && !current.filePath && current.driveFileId) {
          onError('No se pudo reproducir este track de la nube. Vuelve a iniciar sesión con Google para reconectar Drive.')
        } else {
          onError('No se pudo reproducir este archivo.')
        }
      }
    } else {
      audio.pause()
    }
  }, [detail, onError])

  const applyBeatgrid = useCallback((patch: { bpm?: number | null; beatOffset?: number | null }) => {
    setDetail((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        track: {
          ...prev.track,
          ...(patch.bpm !== undefined ? { bpm: patch.bpm ?? undefined } : {}),
          ...(patch.beatOffset !== undefined ? { beatOffset: patch.beatOffset ?? undefined } : {})
        }
      }
    })
    void window.api.library.updateTrackBeatgrid(trackId, patch).then(() => {
      onChanged()
    }).catch((error) => {
      onError(error instanceof Error ? error.message : 'No se pudo actualizar la rejilla.')
    })
  }, [onChanged, onError, trackId])

  const nudgeGrid = useCallback((deltaSeconds: number) => {
    const bpm = detail?.track.bpm
    if (!bpm || bpm <= 0) return
    const beat = 60 / bpm
    const current = detail?.track.beatOffset ?? 0
    // keep offset in a sane range around 0..beat
    let next = current + deltaSeconds
    while (next > beat) next -= beat
    while (next < -beat) next += beat
    applyBeatgrid({ beatOffset: next })
  }, [applyBeatgrid, detail?.track.beatOffset, detail?.track.bpm])

  const stretchGrid = useCallback((factor: number) => {
    const bpm = detail?.track.bpm
    if (!bpm || bpm <= 0) return
    const next = clamp(bpm * factor, 20, 400)
    applyBeatgrid({ bpm: Number(next.toFixed(3)) })
  }, [applyBeatgrid, detail?.track.bpm])

  const setGridToCurrent = useCallback(() => {
    const bpm = detail?.track.bpm
    if (!bpm || bpm <= 0) {
      onError('Analiza el track o define un BPM antes de ajustar la rejilla.')
      return
    }
    const beat = 60 / bpm
    const current = audioRef.current?.currentTime ?? time
    // set offset so that a beat lands on current time
    const offset = ((current % beat) + beat) % beat
    applyBeatgrid({ beatOffset: offset })
  }, [applyBeatgrid, detail?.track.bpm, onError, time])

  const addCue = useCallback(async (): Promise<void> => {
    if (!detail || addingCue) return

    setAddingCue(true)
    try {
      let position = audioRef.current?.currentTime ?? 0
      const settings = loadSettings()
      if (settings.quantizeCues && detail.track.bpm && detail.track.bpm > 0) {
        const beat = 60 / detail.track.bpm
        const offset = detail.track.beatOffset ?? 0
        if (position >= offset) {
          position = offset + Math.round((position - offset) / beat) * beat
        }
        position = Math.max(0, position)
      }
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

  const updateInfoDraft = useCallback((patch: Partial<InfoDraft>): void => {
    setInfoDraft((current) => (current ? { ...current, ...patch } : current))
  }, [])

  const saveInfo = useCallback(async (): Promise<void> => {
    if (!detail || !infoDraft || savingInfo) return
    const original = detail.track
    const parseNumber = (raw: string): number | null => {
      const trimmed = raw.trim().replace(',', '.')
      if (trimmed === '') return null
      const value = Number(trimmed)
      return Number.isFinite(value) ? value : null
    }

    const bpmValue = parseNumber(infoDraft.bpm)
    const energyValue = parseNumber(infoDraft.energy)
    const musicalKey = infoDraft.musicalKey.trim()

    const patch: TrackMetaPatch = {
      title: infoDraft.title,
      artist: infoDraft.artist,
      album: infoDraft.album,
      genre: infoDraft.genre,
      composer: infoDraft.composer,
      remixer: infoDraft.remixer,
      grouping: infoDraft.grouping,
      tags: infoDraft.tags,
      label: infoDraft.label,
      comment: infoDraft.comment,
      year: parseNumber(infoDraft.year),
      trackNumber: parseNumber(infoDraft.trackNumber),
      bpm: bpmValue,
      musicalKey,
      energy: energyValue,
      rating: infoDraft.rating,
      isFavourite: infoDraft.isFavourite
    }

    // Values edited by hand must win over the detector output after the
    // re-analysis pass.
    const manual: TrackMetaPatch = {}
    if (infoDraft.bpm.trim() !== numberText(original.bpm)) manual.bpm = bpmValue
    if (musicalKey !== (original.musicalKey ?? '').trim()) manual.musicalKey = musicalKey
    if (infoDraft.energy.trim() !== numberText(original.energy)) manual.energy = energyValue

    // Only send fields that actually changed. `metadata_at` is stamped when a
    // text/number field is present, and the analysis pass must neither lose
    // manual edits nor treat unchanged values as a fresh online lookup.
    const changed: TrackMetaPatch = {}
    const textField = (key: 'title' | 'artist' | 'album' | 'genre' | 'composer' | 'remixer' | 'grouping' | 'tags' | 'label' | 'comment' | 'musicalKey'): void => {
      const next = String(infoDraft[key] ?? (key === 'musicalKey' ? '' : '')).trim()
      const prevKey =
        key === 'album' ? original.album
        : key === 'genre' ? original.genre
        : key === 'title' ? original.title
        : key === 'artist' ? original.artist
        : key === 'composer' ? original.composer
        : key === 'remixer' ? original.remixer
        : key === 'grouping' ? original.grouping
        : key === 'tags' ? original.tags
        : key === 'label' ? original.label
        : key === 'comment' ? original.comment
        : original.musicalKey
      if (next !== (prevKey ?? '').trim()) {
        if (key === 'musicalKey') changed.musicalKey = next
        else changed[key] = next
      }
    }
    textField('title'); textField('artist'); textField('album'); textField('genre')
    textField('composer'); textField('remixer'); textField('grouping'); textField('tags')
    textField('label'); textField('comment'); textField('musicalKey')
    if (parseNumber(infoDraft.year) !== (original.year ?? null)) changed.year = parseNumber(infoDraft.year)
    if (parseNumber(infoDraft.trackNumber) !== (original.trackNumber ?? null)) changed.trackNumber = parseNumber(infoDraft.trackNumber)
    if (bpmValue !== (original.bpm ?? null)) changed.bpm = bpmValue
    if (energyValue !== (original.energy ?? null)) changed.energy = energyValue
    if (infoDraft.rating !== (original.rating ?? 0)) changed.rating = infoDraft.rating
    if (infoDraft.isFavourite !== Boolean(original.isFavourite)) changed.isFavourite = infoDraft.isFavourite

    // If the user corrected the title or artist, the artwork/genre/album/…
    // currently stored may come from a different song (fetched online for the
    // wrong identity). Clear those derived fields in the same save so the
    // re-analysis re-fetches them for the corrected track. Values typed in
    // this same panel stay untouched (see the guards in updateTrackMeta).
    const identityChanged =
      infoDraft.title.trim() !== (original.title ?? '').trim() ||
      infoDraft.artist.trim() !== (original.artist ?? '').trim()
    if (identityChanged) changed.resetDerived = true

    setSavingInfo(true)
    try {
      if (Object.keys(changed).length > 0) {
        await window.api.library.updateTrackMeta(original.id, changed)
      }
      const afterPatch = await load(false)
      if (afterPatch) setInfoDraft(draftForTrack(afterPatch.track))
      await onChanged()

      const summary = await window.api.library.analyzeTracks([original.id], true, {
        resetWrongMetadata: identityChanged
      })
      if (summary.failed > 0) {
        onError(summary.errors[0] ?? 'No se pudo reanalizar el track.')
      }
      if (Object.keys(manual).length > 0) {
        await window.api.library.updateTrackMeta(original.id, manual)
      }
      const afterAnalysis = await load(false)
      if (afterAnalysis) setInfoDraft(draftForTrack(afterAnalysis.track))
      await onChanged()
    } catch (error) {
      onError(error instanceof Error ? error.message : 'No se pudieron guardar los cambios.')
    } finally {
      setSavingInfo(false)
    }
  }, [detail, infoDraft, load, onChanged, onError, savingInfo])

  useEffect(() => {
    setMemoryPoints([])
    setLoops([])
    setLoopDraftStart(null)
    setActiveLoopIndex(null)
  }, [trackId])

  useEffect(() => {
    if (activeLoopIndex == null) return
    const loop = loops[activeLoopIndex]
    if (!loop) return
    const audio = audioRef.current
    if (!audio) return
    if (audio.currentTime >= loop.end) {
      audio.currentTime = loop.start
      setTime(loop.start)
    }
  }, [time, activeLoopIndex, loops])

  const track = detail?.track
  const beatSeconds = track?.bpm && track.bpm > 0 ? 60 / track.bpm : 0.5

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return

      if (event.metaKey || event.ctrlKey) {
        const key = event.key.toLowerCase()
        if (key >= '1' && key <= '8') {
          event.preventDefault()
          const index = Number(key) - 1 + cueBank
          const cue = detail?.cuePoints[index]
          if (cue) void removeCue(cue)
          return
        }
        if (key === '+' || key === '=' || key === 'add') {
          event.preventDefault()
          setZoom((value) => Math.min(6, value + 1))
          return
        }
        if (key === '-' || key === 'subtract' || key === '_') {
          event.preventDefault()
          setZoom((value) => Math.max(1, value - 1))
          return
        }
        return
      }

      if (event.code === 'Space') {
        if (tag === 'button' || tag === 'a' || tag === 'input' || tag === 'textarea' || tag === 'select') return
        event.preventDefault()
        void togglePlayback()
        return
      }

      if (event.key >= '1' && event.key <= '8') {
        event.preventDefault()
        const index = Number(event.key) - 1 + cueBank
        const cue = detail?.cuePoints[index]
        if (cue) {
          seekTo(cue.position)
        } else {
          void addCue()
        }
        return
      }

      if (event.key.toLowerCase() === 'r') {
        event.preventDefault()
        if (!detail) return
        const next = (detail.track.rating ?? 0) === 1 ? 0 : 1
        void window.api.library
          .updateTrackMeta(detail.track.id, { rating: next })
          .then(() => {
            setDetail((current) =>
              current ? { ...current, track: { ...current.track, rating: next } } : current
            )
            onChanged()
          })
          .catch((error) => {
            onError(error instanceof Error ? error.message : 'No se pudo actualizar el rating.')
          })
        return
      }

      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        seekTo(Math.max(0, (audioRef.current?.currentTime ?? time) - beatSeconds))
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        seekTo(Math.min(duration, (audioRef.current?.currentTime ?? time) + beatSeconds))
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [addCue, beatSeconds, cueBank, detail, duration, onChanged, onError, removeCue, seekTo, time, togglePlayback])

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

  const renderCueSlots = (mode: 'horizontal' | 'grid' | 'vertical'): ReactNode => (
    <div className={`player-cue-slots ${mode}`}>
      {Array.from({ length: 8 }, (_, i) => {
        const index = cueBank + i
        const cue = detail?.cuePoints[index]
        const color = cue?.color ?? CUE_COLORS[index % CUE_COLORS.length]
        return cue ? (
          <button
            key={cue.id}
            type="button"
            className="cue-slot filled"
            style={{ borderColor: color }}
            onClick={() => seekTo(cue.position)}
            onContextMenu={(e) => { e.preventDefault(); void removeCue(cue) }}
            title={`${cue.label ?? `Cue ${index + 1}`} - ${formatDuration(cue.position)} (clic derecho para borrar)`}
          >
            <span className="cue-slot-num" style={{ color }}>{index + 1}</span>
            <span className="cue-slot-label">{cue.label ?? formatDuration(cue.position)}</span>
          </button>
        ) : (
          <button
            key={`empty-${index}`}
            type="button"
            className="cue-slot empty"
            disabled={addingCue}
            onClick={() => void addCue()}
            title={`Añadir cue ${index + 1}`}
          >
            <span className="cue-slot-plus">+</span>
          </button>
        )
      })}
    </div>
  )

  const renderBankSwitch = (stacked: boolean): ReactNode => (
    <div className={`cue-bank-switch${stacked ? ' stacked' : ''}`}>
      <button type="button" className={cueBank === 0 ? 'active' : undefined} onClick={() => setCueBank(0)}>1-8</button>
      <button type="button" className={cueBank === 8 ? 'active' : undefined} onClick={() => setCueBank(8)}>9-16</button>
    </div>
  )

  const renderTabs = (): ReactNode => (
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
          {item.toUpperCase()}
        </button>
      ))}
    </div>
  )

  const addMemoryPoint = (): void => {
    const t = audioRef.current?.currentTime ?? time
    setMemoryPoints((prev) => [...prev, t].sort((a, b) => a - b))
  }

  const setLoopIn = (): void => {
    const t = audioRef.current?.currentTime ?? time
    setLoopDraftStart(t)
  }

  const setLoopOut = (): void => {
    const t = audioRef.current?.currentTime ?? time
    const start = loopDraftStart ?? t
    const end = t
    const a = Math.min(start, end)
    const b = Math.max(start, end)
    if (b - a < 0.05) return
    const name = `Loop ${loops.length + 1}`
    setLoops((prev) => [...prev, { id: `${Date.now()}-${Math.random()}`, start: a, end: b, name }])
    setActiveLoopIndex(loops.length)
    setLoopDraftStart(null)
  }

  const cuesPanel = (
    <aside className="player-cues-panel" aria-label="Cues, memory y loops">
      {renderTabs()}
      {tab === 'cues' ? (
        <>
          <div className="cue-bank-inline">{renderBankSwitch(false)}</div>
          {renderCueSlots(layout === 'player1' ? 'grid' : 'vertical')}
        </>
      ) : tab === 'memory' ? (
        <div className="player-cue-list">
          <div className="player-memory-actions">
            <button type="button" className="btn btn-ghost btn-small" onClick={addMemoryPoint}>+ Memory</button>
          </div>
          {memoryPoints.length === 0 ? (
            <p className="player-cue-empty">Aún no hay memory points en este track.</p>
          ) : memoryPoints.map((p, i) => (
            <div key={`${p}-${i}`} className="player-memory-row">
              <button type="button" className="cue-slot filled" style={{ borderColor: '#7c6bff' }} onClick={() => seekTo(p)}>
                <span className="cue-slot-num" style={{ color: '#7c6bff' }}>{i + 1}</span>
                <span className="cue-slot-label">{formatDuration(p)}</span>
              </button>
              <button type="button" className="player-grid-action" onClick={() => setMemoryPoints((prev) => prev.filter((_, idx) => idx !== i))}>✕</button>
            </div>
          ))}
        </div>
      ) : (
        <div className="player-cue-list">
          <div className="player-memory-actions">
            <button type="button" className="btn btn-ghost btn-small" onClick={setLoopIn}>IN</button>
            <button type="button" className="btn btn-ghost btn-small" onClick={setLoopOut}>OUT</button>
            <button type="button" className={`btn btn-ghost btn-small ${activeLoopIndex != null ? 'active' : ''}`} onClick={() => setActiveLoopIndex((v) => (v == null ? (loops.length ? 0 : null) : null))}>{activeLoopIndex != null ? 'LOOP ON' : 'LOOP OFF'}</button>
          </div>
          {loopDraftStart != null && <p className="player-cue-empty">Loop IN: {formatDuration(loopDraftStart)} (marca OUT para guardar)</p>}
          {loops.length === 0 ? (
            <p className="player-cue-empty">Aún no hay loops guardados en este track.</p>
          ) : loops.map((loop, i) => (
            <div key={loop.id} className="player-memory-row">
              <button type="button" className={`cue-slot filled ${activeLoopIndex === i ? 'active' : ''}`} style={{ borderColor: activeLoopIndex === i ? '#2ee6a8' : '#38bdf8' }} onClick={() => { setActiveLoopIndex(i); seekTo(loop.start) }}>
                <span className="cue-slot-num" style={{ color: activeLoopIndex === i ? '#2ee6a8' : '#38bdf8' }}>{i + 1}</span>
                <span className="cue-slot-label">{loop.name} · {formatDuration(loop.start)} - {formatDuration(loop.end)}</span>
              </button>
              <button type="button" className="player-grid-action" onClick={() => {
                setLoops((prev) => prev.filter((_, idx) => idx !== i))
                setActiveLoopIndex((prev) => prev === i ? null : prev != null && prev > i ? prev - 1 : prev)
              }}>✕</button>
            </div>
          ))}
        </div>
      )}
    </aside>
  )

  const waveZone = (
    <div className="player-wave-zone">
      <div className="player-overview-row">
        <div className="player-grid-controls">
          <button
            className={`player-grid${showGridControls ? ' active' : ''}`}
            type="button"
            onClick={() => setShowGridControls((value) => !value)}
            title={showGridControls ? 'Ocultar controles de rejilla' : 'Mostrar controles de rejilla'}
          >
            {showGridControls ? 'HIDE' : 'GRID'}
          </button>
          {showGridControls && (
            <div className="player-grid-actions">
              <button type="button" className="player-grid-action" title="Estirar rejilla (más ancha)" onClick={() => stretchGrid(0.995)}>{'< || >'}</button>
              <button type="button" className="player-grid-action" title="Comprimir rejilla (más estrecha)" onClick={() => stretchGrid(1.005)}>{'>||<'}</button>
              <button type="button" className="player-grid-action" title="Mover rejilla hacia atrás" onClick={() => nudgeGrid(-0.005)}>{'<||'}</button>
              <button type="button" className="player-grid-action" title="Mover rejilla hacia adelante" onClick={() => nudgeGrid(0.005)}>{'||>'}</button>
              <button type="button" className="player-grid-action player-grid-action-set" title="Establecer inicio de rejilla en la posición actual" onClick={setGridToCurrent}>SET</button>
              <button type="button" className="player-grid-action" title="Duplicar rejilla (x2)" onClick={() => stretchGrid(2)}>X2</button>
              <button type="button" className="player-grid-action" title="Reducir rejilla a la mitad (1/2)" onClick={() => stretchGrid(0.5)}>1/2</button>
            </div>
          )}
        </div>

        <div
          className="player-overview"
          ref={overviewRef}
          role="slider"
          tabIndex={0}
          aria-label="Vista general del track"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(time)}
          onClick={handleOverviewClick}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') seekTo(time - 5)
            if (event.key === 'ArrowRight') seekTo(time + 5)
          }}
        >
          <canvas ref={overviewCanvasRef} className="player-overview-canvas" />
          <div className="player-overview-playhead" ref={overviewPlayheadRef} />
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

        <div
          className={`wave player-wave${dragging ? ' dragging' : ''}`}
          ref={waveViewportRef}
          role="slider"
          tabIndex={0}
          aria-label="Posición del track"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(time)}
          onPointerDown={handleWavePointerDown}
          onPointerMove={handleWavePointerMove}
          onPointerUp={handleWavePointerUp}
          onPointerCancel={handleWavePointerUp}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') seekTo(time - 5)
            if (event.key === 'ArrowRight') seekTo(time + 5)
          }}
        >
          <canvas ref={canvasRef} className="wave-canvas" />
          <div className="wave-playhead" />
          {!track.waveform?.length ? (
            <span className="wave-empty">Analiza el track para generar la waveform</span>
          ) : null}
        </div>

      <div className="player-time">
        <span>{formatDuration(time)}</span>
        <span>{formatDuration(duration)}</span>
      </div>
    </div>
  )

  const topBlock = (
    <div className="player-top">
      <header className="player-head">
        <div className="player-identity">
          <Artwork track={track} />
          <div className="player-copy">
            <h3 title={track.title}>{track.title}</h3>
            <p>{track.artist}</p>
          </div>
        </div>

        <div className="player-meta">
          <div className="player-stars" aria-label={`Rating ${track.rating ?? 0} de 5`}>
            {[1, 2, 3, 4, 5].map((star) => (
              <span key={star} className={star <= (track.rating ?? 0) ? 'on' : undefined}>
                ★
              </span>
            ))}
          </div>
          <div className="player-meta-box">
            <strong>{formatBpm(track.bpm)}</strong>
            <span>BPM</span>
          </div>
          <div className="player-meta-box key">
            <strong>{formatTrackKey(track)}</strong>
            <span>KEY</span>
          </div>
          <div className="player-layout-wrap" onClick={(e) => e.stopPropagation()}>
            <button
              className="player-layout"
              type="button"
              onClick={() => setLayoutMenuOpen((v) => !v)}
            >
              <span className="player-layout-caret">▾</span> Layout
            </button>
            {layoutMenuOpen ? (
              <div className="player-layout-menu">
                {([
                  ['default', 'Default'],
                  ['player1', 'Player 1'],
                  ['player2', 'Player 2'],
                  ['simple', 'Simple']
                ] as Array<[PlayerLayout, string]>).map(([id, label]) => (
                  <button key={id} type="button" className={layout === id ? 'active' : undefined}
                    onClick={() => { setLayout(id); setLayoutMenuOpen(false) }}>
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className="player-transport">
        <button
          className="transport-play"
          type="button"
          onClick={() => void togglePlayback()}
          aria-label={playing ? 'Pausar' : 'Reproducir'}
        >
          <Icon name={playing ? 'pause' : 'play'} size={17} />
        </button>
        <button
          className="transport-btn"
          type="button"
          title="Anterior"
          onClick={playPrev}
        >
          <Icon name="prev" />
        </button>
        <button
          className="transport-btn"
          type="button"
          title="Siguiente"
          onClick={() => playNext()}
        >
          <Icon name="next" />
        </button>
        <button
          className={`transport-btn${shuffle ? ' active' : ''}`}
          type="button"
          title="Shuffle"
          aria-label="Shuffle"
          aria-pressed={shuffle}
          onClick={() => setShuffle((value) => !value)}
        >
          <Icon name="shuffle" />
        </button>
        <button
          className={`transport-btn repeat-btn${repeatMode !== 'off' ? ' active' : ''}`}
          type="button"
          title={
            repeatMode === 'off'
              ? 'Repetir: desactivado (clic: repetir todo)'
              : repeatMode === 'all'
                ? 'Repetir: toda la lista (clic: repetir una)'
                : 'Repetir: una pista (clic: desactivar)'
          }
          aria-label={
            repeatMode === 'off'
              ? 'Repetir desactivado'
              : repeatMode === 'all'
                ? 'Repetir todo'
                : 'Repetir una pista'
          }
          aria-pressed={repeatMode !== 'off'}
          onClick={cycleRepeatMode}
        >
          <Icon name="repeat" />
          {repeatMode === 'one' ? <span className="transport-badge">1</span> : null}
        </button>

        <span className="transport-sep" />

        <button
          className="transport-btn"
          type="button"
          title={`Retroceder ${jumpSize} beats`}
          onClick={() => seekTo(time - beatSeconds * jumpSize)}
        >
          <Icon name="back" />
        </button>
        <button
          className="transport-beat transport-beat-btn"
          type="button"
          title="Cambiar tamaño de salto (4/8/16/32/64)"
          onClick={() => setJumpSize((v) => {
            const steps = [4, 8, 16, 32, 64]
            const i = steps.indexOf(v)
            return steps[(i + 1) % steps.length]
          })}
        >
          {jumpSize}
        </button>
        <button
          className="transport-btn"
          type="button"
          title={`Avanzar ${jumpSize} beats`}
          onClick={() => seekTo(time + beatSeconds * jumpSize)}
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
          <Icon name="volume" size={15} />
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

        <button
          className="player-close"
          type="button"
          onClick={onClose}
          aria-label="Cerrar reproductor"
          title="Cerrar reproductor"
        >
          <Icon name="close" size={15} />
        </button>
      </div>

    </div>
  )

  const simpleProgress = (
    <div className="player-simple">
      <div className="player-simple-time">
        <span>{formatDuration(time)}</span>
        <span>{formatDuration(duration)}</span>
      </div>
      <div
        className="player-simple-progress"
        role="slider"
        tabIndex={0}
        aria-label="Posición del track"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(time)}
        onClick={(e) => {
          const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect()
          const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1)
          seekTo(ratio * duration)
        }}
      >
        <div
          className="player-simple-progress-fill"
          style={{ width: `${duration > 0 ? (time / duration) * 100 : 0}%` }}
        />
      </div>
    </div>
  )

  const cueBar = (
    <div className="player-cue-bar">
      <div className="player-cues-menu-wrap" onClick={(e) => e.stopPropagation()}>
        <button
          className="player-cues-btn"
          type="button"
          onClick={() => setCuesMenuOpen((value) => !value)}
        >
          {TAB_LABELS[tab]} <span>▾</span>
        </button>
        {cuesMenuOpen ? (
          <div className="player-cues-menu">
            {(['cues', 'memory', 'loops'] as PlayerTab[]).map((item) => (
              <button
                key={item}
                type="button"
                className={tab === item ? 'active' : undefined}
                onClick={() => { setTab(item); setCuesMenuOpen(false) }}
              >
                {TAB_LABELS[item]}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {tab === 'cues' ? (
        <>
          {renderBankSwitch(true)}
          {renderCueSlots('horizontal')}
        </>
      ) : (
        <span className="player-cue-empty">
          {tab === 'memory' ? 'Memory points en la vista completa.' : 'Loops en la vista completa.'}
        </span>
      )}
    </div>
  )

  const artworkCacheKey = track.artworkPath
    ? `${track.artworkPath}:${track.updatedAt ?? ''}:${track.analyzedAt ?? ''}`
    : undefined

  const infoPanel =
    showInfo && infoDraft ? (
      <div className="player-info-panel" onClick={(event) => event.stopPropagation()}>
        <div className="pip-side">
          <Artwork track={track} cacheKey={artworkCacheKey} />
          <div className="pip-stars" aria-label={`Rating ${infoDraft.rating} de 5`}>
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                className={star <= infoDraft.rating ? 'on' : undefined}
                aria-label={`${star} estrellas`}
                onClick={() =>
                  updateInfoDraft({ rating: infoDraft.rating === star ? 0 : star })
                }
              >
                ★
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`pip-fav${infoDraft.isFavourite ? ' on' : ''}`}
            aria-pressed={infoDraft.isFavourite}
            onClick={() => updateInfoDraft({ isFavourite: !infoDraft.isFavourite })}
          >
            <span aria-hidden="true">♥</span> Favorito
          </button>
          <dl className="pip-facts">
            <div>
              <dt>Duración</dt>
              <dd>{formatDuration(track.duration)}</dd>
            </div>
            <div>
              <dt>Bitrate</dt>
              <dd>{track.bitrate ? `${Math.round(track.bitrate)} kbps` : '—'}</dd>
            </div>
            <div>
              <dt>Tamaño</dt>
              <dd>
                {track.fileSize ? `${(track.fileSize / (1024 * 1024)).toFixed(1)} MB` : '—'}
              </dd>
            </div>
            <div>
              <dt>Reproducciones</dt>
              <dd>{track.playCount ?? 0}</dd>
            </div>
            <div>
              <dt>Analizado</dt>
              <dd>{track.analyzedAt ? new Date(track.analyzedAt).toLocaleDateString() : 'No'}</dd>
            </div>
          </dl>
        </div>

        <div className="pip-main">
          <div className="pip-actions" role="toolbar" aria-label="Acciones de información">
            <button
              type="button"
              className="pip-cancel"
              disabled={savingInfo}
              onClick={() => setShowInfo(false)}
            >
              Descartar
            </button>
            <button
              type="button"
              className="pip-save"
              disabled={savingInfo}
              onClick={() => void saveInfo()}
            >
              {savingInfo ? 'Guardando y analizando…' : 'Guardar y analizar'}
            </button>
          </div>

          <div className="pip-heading">
            <div>
              <h3>Editar información</h3>
              <p>Guarda los cambios y la pista se analizará de nuevo para actualizar BPM, clave y energía.</p>
            </div>
            <button
              type="button"
              className="pip-close"
              title="Cerrar información"
              onClick={() => setShowInfo(false)}
            >
              <Icon name="close" size={15} />
            </button>
          </div>

          <div className="pip-grid">
            <label className="span-2">
              <span>Nombre</span>
              <input
                value={infoDraft.title}
                onChange={(event) => updateInfoDraft({ title: event.target.value })}
              />
            </label>
            <label>
              <span>Artista</span>
              <input
                value={infoDraft.artist}
                onChange={(event) => updateInfoDraft({ artist: event.target.value })}
              />
            </label>
            <label>
              <span>Álbum</span>
              <input
                value={infoDraft.album}
                onChange={(event) => updateInfoDraft({ album: event.target.value })}
              />
            </label>
            <label>
              <span>Compositor</span>
              <input
                value={infoDraft.composer}
                onChange={(event) => updateInfoDraft({ composer: event.target.value })}
              />
            </label>
            <label>
              <span>Remixer</span>
              <input
                value={infoDraft.remixer}
                onChange={(event) => updateInfoDraft({ remixer: event.target.value })}
              />
            </label>
            <label>
              <span>Género</span>
              <input
                value={infoDraft.genre}
                onChange={(event) => updateInfoDraft({ genre: event.target.value })}
              />
            </label>
            <label>
              <span>Sello</span>
              <input
                value={infoDraft.label}
                onChange={(event) => updateInfoDraft({ label: event.target.value })}
              />
            </label>
            <label>
              <span>Agrupación</span>
              <input
                value={infoDraft.grouping}
                onChange={(event) => updateInfoDraft({ grouping: event.target.value })}
              />
            </label>
            <label>
              <span>Tags (separados por coma)</span>
              <input
                value={infoDraft.tags}
                onChange={(event) => updateInfoDraft({ tags: event.target.value })}
              />
            </label>
            <label>
              <span>BPM</span>
              <input
                inputMode="decimal"
                value={infoDraft.bpm}
                onChange={(event) => updateInfoDraft({ bpm: event.target.value })}
              />
            </label>
            <label>
              <span>Clave</span>
              <input
                placeholder="8A / Am"
                value={infoDraft.musicalKey}
                onChange={(event) => updateInfoDraft({ musicalKey: event.target.value })}
              />
            </label>
            <label>
              <span>Energía (0–10)</span>
              <input
                inputMode="decimal"
                value={infoDraft.energy}
                onChange={(event) => updateInfoDraft({ energy: event.target.value })}
              />
            </label>
            <label>
              <span>Año</span>
              <input
                inputMode="numeric"
                value={infoDraft.year}
                onChange={(event) => updateInfoDraft({ year: event.target.value })}
              />
            </label>
            <label>
              <span>Track #</span>
              <input
                inputMode="numeric"
                value={infoDraft.trackNumber}
                onChange={(event) => updateInfoDraft({ trackNumber: event.target.value })}
              />
            </label>
            <label className="span-2">
              <span>Comentarios</span>
              <textarea
                rows={2}
                value={infoDraft.comment}
                onChange={(event) => updateInfoDraft({ comment: event.target.value })}
              />
            </label>
          </div>

          <div className="pip-path" title={track.filePath ?? undefined}>
            <span>Archivo</span>
            <code>{track.filePath ?? 'En la nube'}</code>
          </div>
        </div>
      </div>
    ) : null

  return (
    <section
      className={`player layout-${layout}`}
      aria-label="Reproductor"
      onClick={() => {
        if (layoutMenuOpen) setLayoutMenuOpen(false)
        if (cuesMenuOpen) setCuesMenuOpen(false)
      }}
    >
      {layout === 'player2' ? (
        <div className="player-split">
          <div className="player-split-main">
            {topBlock}
            <div className="player-stage stage-player2">{waveZone}</div>
          </div>
          {cuesPanel}
        </div>
      ) : (
        <>
          {topBlock}
          {layout === 'simple' ? (
            simpleProgress
          ) : (
            <div className={`player-stage stage-${layout}`}>
              {layout === 'player1' ? cuesPanel : null}
              {waveZone}
            </div>
          )}
          {layout === 'default' ? cueBar : null}
        </>
      )}

      {infoPanel}

      <audio
        key={track.id}
        ref={audioRef}
        src={`setforge-media://audio/${track.id}`}
        preload="metadata"
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          setMediaDuration(event.currentTarget.duration)
          tryAutoplay()
        }}
        onCanPlay={() => tryAutoplay()}
        onPlay={() => {
          if (scratchRef.current.active) return
          setPlaying(true)
          if (playCountedRef.current !== trackId) {
            playCountedRef.current = trackId
            void window.api.library.incrementPlayCount(trackId).catch(() => undefined)
          }
        }}
        onPause={() => {
          if (!scratchRef.current.active) setPlaying(false)
        }}
        onEnded={() => {
          setPlaying(false)
          if (repeatMode === 'one') {
            restartCurrent()
            return
          }
          playNext(true)
        }}
        onError={() => {
          if (!track.filePath && track.driveFileId) {
            onError('No se pudo reproducir este track de la nube. Vuelve a iniciar sesión con Google para reconectar Drive.')
          } else {
            onError('No se pudo reproducir este archivo.')
          }
          setPlaying(false)
          pendingAutoplayRef.current = false
        }}
      />
    </section>
  )
}
