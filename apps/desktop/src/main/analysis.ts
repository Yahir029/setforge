import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { AnalysisResult } from '@setforge/audio'
import type { AnalysisProgress, AnalysisSummary } from '../shared/ipc'
import { getTracksForAnalysis, saveAnalysis } from './db'
import { resolveFfmpegPath, unpackedPath } from './ffmpeg'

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

export async function analyzeTracks(
  ids: string[] | null,
  force: boolean,
  onProgress: (progress: AnalysisProgress) => void
): Promise<AnalysisSummary> {
  const targets = getTracksForAnalysis(ids, force)
  const summary: AnalysisSummary = {
    total: targets.length,
    analyzed: 0,
    failed: 0,
    errors: []
  }

  if (targets.length === 0) {
    onProgress({ phase: 'done', index: 0, total: 0 })
    return summary
  }

  onProgress({ phase: 'starting', index: 0, total: targets.length })

  const worker = new Worker(unpackedPath(join(__dirname, 'analysisWorker.js')), {
    workerData: {
      ffmpegPath: resolveFfmpegPath(),
      sampleRate: ANALYSIS_SAMPLE_RATE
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

    if (message.ok && message.result) {
      request.resolve(message.result)
    } else {
      request.reject(new Error(message.error ?? 'El análisis falló'))
    }
  })

  worker.on('error', (error) => {
    failAll(error instanceof Error ? error : new Error('El worker de análisis falló'))
  })

  worker.on('exit', (code) => {
    if (pending.size > 0) {
      failAll(new Error(`El worker de análisis terminó con código ${code}`))
    }
  })

  const analyzeOne = (filePath: string): Promise<AnalysisResult> => {
    if (workerFailure) return Promise.reject(workerFailure)

    const id = nextId
    nextId += 1

    return new Promise<AnalysisResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error('El análisis tardó demasiado'))
      }, ANALYSIS_TIMEOUT_MS)

      pending.set(id, { resolve, reject, timer })
      worker.postMessage({ id, filePath })
    })
  }

  for (let index = 0; index < targets.length; index += 1) {
    const target = targets[index]
    if (!target) continue

    onProgress({
      phase: 'analyzing',
      index: index + 1,
      total: targets.length,
      trackId: target.id,
      title: target.title
    })

    try {
      const result = await analyzeOne(target.filePath)
      saveAnalysis(target.id, result)
      summary.analyzed += 1
    } catch (error) {
      summary.failed += 1
      if (summary.errors.length < 20) {
        const message = error instanceof Error ? error.message : 'error desconocido'
        summary.errors.push(`${target.title}: ${message}`)
      }
    }
  }

  onProgress({ phase: 'done', index: targets.length, total: targets.length })
  await worker.terminate()

  return summary
}
