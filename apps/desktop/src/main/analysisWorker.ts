import { parentPort, workerData } from 'node:worker_threads'
import { analyzeSamples, decodeAudio } from '@setforge/audio'

interface WorkerConfig {
  ffmpegPath: string
  sampleRate: number
}

interface AnalyzeRequest {
  id: number
  filePath: string
}

const config = workerData as WorkerConfig

if (!parentPort) {
  throw new Error('The analysis worker needs a parent port')
}

parentPort.on('message', (request: AnalyzeRequest) => {
  void (async () => {
    try {
      const samples = await decodeAudio(request.filePath, config.ffmpegPath, config.sampleRate)
      if (samples.length === 0) {
        throw new Error('No se pudo decodificar el audio')
      }

      const result = analyzeSamples(samples, config.sampleRate)
      parentPort?.postMessage({ id: request.id, ok: true, result })
    } catch (error) {
      parentPort?.postMessage({
        id: request.id,
        ok: false,
        error: error instanceof Error ? error.message : 'Error de análisis desconocido'
      })
    }
  })()
})
