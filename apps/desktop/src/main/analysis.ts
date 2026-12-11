import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { AnalysisResult } from '@setforge/audio'
import type { AnalysisProgress, AnalysisSummary } from '../shared/ipc'
import { getTracksForAnalysis, getTracksForMetadataRefresh, getTracksMissingMetadata, saveAnalysis } from './db'
import { resolveFfmpegPath, unpackedPath } from './ffmpeg'
import { logInfo, logWarn } from './logger'
import { enrichTracksMetadata } from './metadata'

const ANALYSIS_TIMEOUT_MS = 180_000
const ANALYSIS_SAMPLE_RATE = 11025

interface WorkerMessage {
  id: number
  ok: boolean
  result?: AnalysisResult
  error?: string
}

interface PendingRequest {
  resolve: (result: AnalysisResult) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

export interface AnalysisOptions {
  simultaneousAnalysis?: number
  bpmDetectionRange?: string
  keyAnalysis?: string
  autoAddCueOnFirstBeat?: boolean
  fetchOnlineMetadata?: boolean
  // The user corrected the title/artist in the info panel: the metadata
  // fetched online for the old identity is suspect, so the enricher must let
  // the catalogues win over the (also stale) local file tags.
  resetWrongMetadata?: boolean
  excludeSeratoCues?: boolean
  excludeDuplicateSeratoMarkers?: boolean
  excludeMikCues?: boolean
}

function bpmRangeBounds(range?: string): { min: number; max: number } | null {
  const normalized = (range ?? 'None').replace(/[–—]/g, '-').trim().toLowerCase()
  switch (normalized) {
    case '60-120': return { min: 60, max: 120 }
    case '90-150': return { min: 90, max: 150 }
    case '120-200': return { min: 120, max: 200 }
    case '80-160': return { min: 80, max: 160 }
    case '100-140': return { min: 100, max: 140 }
    case '70-150': return { min: 70, max: 150 }
    case 'full': return { min: 60, max: 200 }
    default: return null
  }
}

function normalizeBpmToRange(bpm: number | undefined, range?: string): number | undefined {
  if (!bpm || !Number.isFinite(bpm)) return bpm
  const bounds = bpmRangeBounds(range)
  if (!bounds) return bpm
  let v = bpm
  while (v < bounds.min) v *= 2
  while (v > bounds.max) v /= 2
  // if still out, clamp nearest
  if (v < bounds.min || v > bounds.max) {
    const dMin = Math.abs(v * 2 - (bounds.min + bounds.max) / 2)
    const dMax = Math.abs(v / 2 - (bounds.min + bounds.max) / 2)
    v = dMin < dMax ? v * 2 : v / 2
  }
  return Math.round(v * 10) / 10
}

export async function analyzeTracks(
  ids: string[] | null,
  force: boolean,
  onProgress: (progress: AnalysisProgress) => void,
  options: AnalysisOptions = {}
): Promise<AnalysisSummary> {
  const targets = getTracksForAnalysis(ids, force)
  // An explicit force re-analysis of specific tracks (info panel save) also
  // completes any still-empty fields — artwork included — without ever
  // overwriting values the user just typed. A bulk/library pass keeps the
  // cheaper missing-only behaviour.
  const metadataTargets =
    options.fetchOnlineMetadata === false
      ? []
      : ids && ids.length > 0 && force
        ? getTracksForMetadataRefresh(ids)
        : getTracksMissingMetadata(ids)
  const summary: AnalysisSummary = {
    total: targets.length,
    analyzed: 0,
    failed: 0,
    errors: [],
    metadata: 0,
    artwork: 0
  }

  if (targets.length === 0 && metadataTargets.length === 0) {
    onProgress({ phase: 'done', index: 0, total: 0 })
    return summary
  }

  onProgress({
    phase: 'starting',
    index: 0,
    total: targets.length > 0 ? targets.length : metadataTargets.length
  })

  const concurrency = Math.max(1, Math.min(8, Number(options.simultaneousAnalysis ?? 1) || 1))
  const analysisSampleRate =
    options.keyAnalysis === 'Accurate' || options.keyAnalysis === 'Best'
      ? 22050
      : options.keyAnalysis === 'Balanced'
        ? 16000
        : ANALYSIS_SAMPLE_RATE
  const makeWorker = () => {
    const worker = new Worker(unpackedPath(join(__dirname, 'analysisWorker.js')), {
      workerData: {
        ffmpegPath: resolveFfmpegPath(),
        sampleRate: analysisSampleRate
      }
    })
    let nextId = 1
    let workerFailure: Error | null = null
    const pending = new Map<number, PendingRequest>()
    const failAll = (error: Error): void => {
      workerFailure = error
      for (const request of pending.values()) {
        clearTimeout(request.timer)
        request.reject(error)
      }
      pending.clear()
    }
    worker.on('message', (message: WorkerMessage) => {
      const request = pending.get(message.id)
      if (!request) return
      clearTimeout(request.timer)
      pending.delete(message.id)
      if (message.ok && message.result) request.resolve(message.result)
      else request.reject(new Error(message.error ?? 'El análisis falló'))
    })
    worker.on('error', (error) => { failAll(error instanceof Error ? error : new Error('El worker de análisis falló')) })
    worker.on('exit', (code) => { if (pending.size > 0) failAll(new Error(`El worker de análisis terminó con código ${code}`)) })
    const analyzeOne = (filePath: string): Promise<AnalysisResult> => {
      if (workerFailure) return Promise.reject(workerFailure)
      const id = nextId++
      return new Promise<AnalysisResult>((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('El análisis tardó demasiado')) }, ANALYSIS_TIMEOUT_MS)
        pending.set(id, { resolve, reject, timer })
        worker.postMessage({ id, filePath })
      })
    }
    return { worker, analyzeOne }
  }

  const workers = Array.from({ length: Math.min(concurrency, targets.length) }, () => makeWorker())
  let cursor = 0
  let completed = 0

  const run = async (slot: { worker: Worker; analyzeOne: (filePath: string) => Promise<AnalysisResult> }): Promise<void> => {
    while (cursor < targets.length) {
      const index = cursor++
      const target = targets[index]
      if (!target) continue
      onProgress({ phase: 'analyzing', index: index + 1, total: targets.length, trackId: target.id, title: target.title })
      try {
        const result = await slot.analyzeOne(target.filePath)
        const normalizedBpm = normalizeBpmToRange(result.bpm ?? undefined, options.bpmDetectionRange)
        const normalized = { ...result, bpm: normalizedBpm ?? result.bpm }
        saveAnalysis(target.id, normalized)
        if (options.autoAddCueOnFirstBeat && normalized.beatOffset > 0) {
          try {
            const { addCuePoint, getCuePoints } = await import('./db')
            const existing = getCuePoints(target.id)
            if (existing.length === 0) addCuePoint(target.id, normalized.beatOffset, 'First Beat', '#22c55e', 'memory')
          } catch { /* ignore */ }
        }
        summary.analyzed += 1
      } catch (error) {
        summary.failed += 1
        const message = error instanceof Error ? error.message : 'error desconocido'
        logWarn('[analysis] Pista con error', { title: target.title, filePath: target.filePath, message })
        if (summary.errors.length < 20) {
          summary.errors.push(`${target.title}: ${message}`)
        }
      } finally {
        completed++
      }
    }
  }

  await Promise.all(workers.map(run))
  await Promise.all(workers.map(w => w.worker.terminate()))

  if (metadataTargets.length > 0) {
    const enriched = await enrichTracksMetadata(
      metadataTargets,
      (index, total, track) => {
        onProgress({
          phase: 'metadata',
          index,
          total,
          trackId: track.id,
          title: track.title
        })
      },
      { forceOnline: options.resetWrongMetadata === true }
    )
    summary.metadata = enriched.metadata
    summary.artwork = enriched.artwork
  }

  logInfo('[analysis] Pasada completada', {
    analyzed: summary.analyzed,
    failed: summary.failed,
    metadata: summary.metadata,
    artwork: summary.artwork
  })

  onProgress({
    phase: 'done',
    index: targets.length > 0 ? targets.length : metadataTargets.length,
    total: targets.length > 0 ? targets.length : metadataTargets.length
  })

  return summary
}
