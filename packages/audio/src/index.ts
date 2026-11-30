export {
  analyzeSamples,
  type AnalysisResult,
  type BpmEstimate,
  type KeyEstimate,
  type WaveformData
} from './analyze'
export { DEFAULT_ANALYSIS_SAMPLE_RATE, decodeAudio } from './decode'
export { FFT } from './fft'

export const AUDIO_ENGINE = 'ffmpeg + setforge-dsp'

export type AnalysisQuality = 'fast' | 'balanced' | 'precise'

export interface AnalysisOptions {
  detectBpm: boolean
  detectKey: boolean
  detectEnergy: boolean
  quality: AnalysisQuality
}

export const DEFAULT_ANALYSIS_OPTIONS: AnalysisOptions = {
  detectBpm: true,
  detectKey: true,
  detectEnergy: true,
  quality: 'balanced'
}
