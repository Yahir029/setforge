import type { Track } from '@setforge/core'

export const AUDIO_ENGINE = 'ffmpeg + essentia.js'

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

export interface WaveformData {
  /** Normalized peak values (0..1) per bucket. */
  peaks: number[]
  /** Seconds represented by each bucket. */
  bucketDuration: number
}

export interface AnalysisResult {
  bpm: number
  musicalKey: string
  /** Normalized energy estimate (0..1). */
  energy: number
  waveform: WaveformData
  /** Beat positions in seconds. */
  beatgrid: number[]
}

export interface AudioAnalyzer {
  analyze(track: Track, options?: Partial<AnalysisOptions>): Promise<AnalysisResult>
}

/**
 * Phase 2: decode with FFmpeg, then run BPM/key/energy detection with
 * Essentia.js inside a worker thread.
 */
export interface AnalyzerOptions {
  ffmpegPath?: string
  workerCount?: number
}
