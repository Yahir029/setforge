import { spawn } from 'node:child_process'

export const DEFAULT_ANALYSIS_SAMPLE_RATE = 11025

/**
 * Decode any FFmpeg-supported file to mono 32-bit float PCM.
 * FFmpeg writes to stdout so no temporary files are needed.
 */
export function decodeAudio(
  filePath: string,
  ffmpegPath: string,
  sampleRate = DEFAULT_ANALYSIS_SAMPLE_RATE
): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostdin',
      '-i',
      filePath,
      '-map',
      'a:0',
      '-ac',
      '1',
      '-ar',
      String(sampleRate),
      '-f',
      'f32le',
      'pipe:1'
    ]

    const child = spawn(ffmpegPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })

    const chunks: Buffer[] = []
    let totalBytes = 0
    let stderr = ''

    child.stdout.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
      totalBytes += chunk.length
    })

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 4000) stderr += chunk.toString('utf8')
    })

    child.once('error', (error) => {
      reject(new Error(`No se pudo ejecutar FFmpeg: ${error.message}`))
    })

    child.once('close', (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `FFmpeg terminó con código ${code ?? 'desconocido'}${stderr ? `: ${stderr.trim()}` : ''}`
          )
        )
        return
      }

      const buffer = Buffer.concat(chunks, totalBytes)
      const usableBytes = buffer.length - (buffer.length % 4)
      if (usableBytes === 0) {
        reject(new Error('FFmpeg no devolvió muestras de audio.'))
        return
      }

      const samples = new Float32Array(usableBytes / 4)
      const view = new DataView(buffer.buffer, buffer.byteOffset, usableBytes)
      for (let i = 0; i < samples.length; i += 1) {
        samples[i] = view.getFloat32(i * 4, true)
      }

      resolve(samples)
    })
  })
}
