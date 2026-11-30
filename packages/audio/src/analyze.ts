/**
 * SetForge analysis engine.
 *
 * Everything here is implemented from scratch on top of raw PCM samples:
 * - spectral-flux onset envelope
 * - autocorrelation + harmonic comb tempo estimation
 * - Krumhansl-Schmuckler key detection from a chromagram
 * - loudness/onset-density energy estimate
 * - peak waveform buckets and beatgrid offset
 *
 * The caller is responsible for decoding audio to mono float samples.
 */

const FRAME_SIZE = 1024
const HOP_SIZE = 256
const MIN_BPM = 60
const MAX_BPM = 200
const MAX_WAVEFORM_BUCKETS = 1400
const MIN_WAVEFORM_BUCKETS = 96

import { FFT } from './fft'

const MAJOR_PROFILE = [
  6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88
]
const MINOR_PROFILE = [
  6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17
]

const MAJOR_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const MINOR_NAMES = [
  'Cm',
  'C#m',
  'Dm',
  'Ebm',
  'Em',
  'Fm',
  'F#m',
  'Gm',
  'Abm',
  'Am',
  'Bbm',
  'Bm'
]

const CAMELOT_MAJOR: Record<string, string> = {
  B: '1B',
  'F#': '2B',
  Db: '3B',
  Ab: '4B',
  Eb: '5B',
  Bb: '6B',
  F: '7B',
  C: '8B',
  G: '9B',
  D: '10B',
  A: '11B',
  E: '12B'
}

const CAMELOT_MINOR: Record<string, string> = {
  Abm: '1A',
  Ebm: '2A',
  Bbm: '3A',
  Fm: '4A',
  Cm: '5A',
  Gm: '6A',
  Dm: '7A',
  Am: '8A',
  Em: '9A',
  Bm: '10A',
  'F#m': '11A',
  'C#m': '12A'
}

export interface BpmEstimate {
  bpm: number
  confidence: number
}

export interface KeyEstimate {
  key: string
  camelot: string
  confidence: number
  /** True when the estimate is minor. */
  minor: boolean
}

export interface WaveformData {
  /** Normalized peak values (0..255) per bucket. */
  peaks: number[]
  /** Seconds represented by each bucket. */
  bucketDuration: number
}

export interface AnalysisResult {
  bpm: number | null
  musicalKey: string | null
  camelot: string | null
  /** Energy estimate on a 1..10 scale. */
  energy: number | null
  /** Estimated position of the first downbeat, in seconds. */
  beatOffset: number
  waveform: WaveformData
  duration: number
  bpmConfidence: number
  keyConfidence: number
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

function tempoPrior(bpm: number): number {
  const octaves = Math.log2(bpm / 124)
  return Math.exp(-0.5 * (octaves / 0.62) ** 2)
}

/**
 * Linear interpolation of an autocorrelation array at a fractional lag.
 */
function sampleAc(ac: Float64Array, lag: number): number {
  const lower = Math.floor(lag)
  const upper = lower + 1
  if (upper >= ac.length) return ac[lower] ?? 0
  const fraction = lag - lower
  return (ac[lower] ?? 0) * (1 - fraction) + (ac[upper] ?? 0) * fraction
}

function harmonicScore(ac: Float64Array, lag: number): number {
  let score = sampleAc(ac, lag)
  for (let harmonic = 2; harmonic <= 4; harmonic += 1) {
    const target = lag * harmonic
    if (target >= ac.length - 1) break
    score += sampleAc(ac, target) / harmonic
  }
  return score
}

/**
 * Score how well a pulse train at `bpm` lines up with the onset envelope.
 * Because the phase is fixed, an incorrect BPM drifts away from the beats
 * over the whole track, which makes this far more precise than picking a
 * single autocorrelation lag.
 */
function beatAlignment(
  onset: Float32Array,
  framesPerSecond: number,
  bpm: number
): { score: number; phase: number } {
  const period = (60 * framesPerSecond) / bpm
  const length = onset.length
  if (period < 2 || length < period * 4) return { score: 0, phase: 0 }

  const phases = 48
  let bestScore = -Infinity
  let bestPhase = 0

  for (let phaseIndex = 0; phaseIndex < phases; phaseIndex += 1) {
    const phase = (phaseIndex / phases) * period
    let sum = 0
    let count = 0

    for (let position = phase; position < length - 1; position += period) {
      const lower = Math.floor(position)
      const fraction = position - lower
      const value =
        (onset[lower] ?? 0) * (1 - fraction) + (onset[lower + 1] ?? 0) * fraction
      sum += Math.max(0, value)
      count += 1
    }

    if (count > 0) {
      const score = sum / count
      if (score > bestScore) {
        bestScore = score
        bestPhase = phase
      }
    }
  }

  return bestScore === -Infinity ? { score: 0, phase: 0 } : { score: bestScore, phase: bestPhase }
}

function refineTempo(
  onset: Float32Array,
  framesPerSecond: number,
  seed: number
): { bpm: number; phase: number } {
  const scan = (
    from: number,
    to: number,
    step: number
  ): { bpm: number; score: number; phase: number } => {
    let bestBpm = seed
    let bestScore = -Infinity
    let bestPhase = 0
    for (let bpm = from; bpm <= to; bpm += step) {
      const alignment = beatAlignment(onset, framesPerSecond, bpm)
      const score = alignment.score * tempoPrior(bpm)
      if (score > bestScore) {
        bestScore = score
        bestBpm = bpm
        bestPhase = alignment.phase
      }
    }
    return { bpm: bestBpm, score: bestScore, phase: bestPhase }
  }

  const coarse = scan(seed * 0.96, seed * 1.04, 0.02)
  return scan(coarse.bpm - 0.03, coarse.bpm + 0.03, 0.002)
}

function detectTempo(
  onset: Float32Array,
  framesPerSecond: number
): { estimate: BpmEstimate | null; beatOffset: number } {
  const length = onset.length
  if (length < 128) return { estimate: null, beatOffset: 0 }

  let mean = 0
  for (let i = 0; i < length; i += 1) mean += onset[i] ?? 0
  mean /= length

  let variance = 0
  for (let i = 0; i < length; i += 1) {
    const value = (onset[i] ?? 0) - mean
    variance += value * value
  }
  variance /= length
  if (variance < 1e-9) return { estimate: null, beatOffset: 0 }

  const centre = new Float32Array(length)
  for (let i = 0; i < length; i += 1) {
    centre[i] = ((onset[i] ?? 0) - mean) / Math.sqrt(variance)
  }

  const slowestLag = Math.ceil((60 * framesPerSecond) / MIN_BPM)
  const maxLag = Math.min(length - 2, slowestLag * 2)
  const ac = new Float64Array(maxLag + 1)
  ac[0] = 1

  for (let lag = 1; lag <= maxLag; lag += 1) {
    let sum = 0
    const limit = length - lag
    for (let i = 0; i < limit; i += 1) {
      sum += (centre[i] ?? 0) * (centre[i + lag] ?? 0)
    }
    ac[lag] = sum / limit
  }

  const fastestLag = Math.max(2, Math.floor((60 * framesPerSecond) / MAX_BPM))
  let bestLag = 0
  let bestScore = -Infinity

  for (let lag = fastestLag; lag <= slowestLag; lag += 1) {
    const bpm = (60 * framesPerSecond) / lag
    if (bpm < MIN_BPM || bpm > MAX_BPM) continue
    const score = harmonicScore(ac, lag) * tempoPrior(bpm)
    if (score > bestScore) {
      bestScore = score
      bestLag = lag
    }
  }

  if (bestLag === 0 || bestScore <= 0) return { estimate: null, beatOffset: 0 }

  // Parabolic interpolation around the integer autocorrelation peak gives
  // sub-frame tempo precision (128.0 instead of the 129.2 lag quantisation).
  const previousScore = harmonicScore(ac, bestLag - 1)
  const nextScore = harmonicScore(ac, bestLag + 1)
  const denominator = previousScore - 2 * bestScore + nextScore
  const offset =
    Math.abs(denominator) > 1e-12
      ? clamp((0.5 * (previousScore - nextScore)) / denominator, -0.5, 0.5)
      : 0
  const seedLag = bestLag + offset
  const seededBpm = (60 * framesPerSecond) / seedLag
  const refined = refineTempo(centre, framesPerSecond, seededBpm)
  const bpm = clamp(refined.bpm, MIN_BPM, MAX_BPM)
  const confidence = clamp(harmonicScore(ac, seedLag) / 0.9, 0, 1)

  // Beatless material (pads, drones) produces weak periodicity. Better to
  // leave BPM empty than to invent a tempo from codec noise.
  if (confidence < 0.5) return { estimate: null, beatOffset: 0 }

  return {
    estimate: {
      bpm: Math.round(bpm * 100) / 100,
      confidence: Math.round(confidence * 100) / 100
    },
    beatOffset: 0
  }
}

/**
 * Locate the first beat with a sample-accurate attack envelope. Spectral flux
 * smears transients over a full analysis window, which is fine for tempo but
 * too coarse for a beatgrid.
 */
function detectBeatOffset(samples: Float32Array, sampleRate: number, bpm: number): number {
  const hop = 64
  const frameCount = Math.floor(samples.length / hop)
  if (frameCount < 64) return 0

  const energy = new Float32Array(frameCount)
  for (let frame = 0; frame < frameCount; frame += 1) {
    let sum = 0
    const start = frame * hop
    for (let i = 0; i < hop; i += 1) sum += Math.abs(samples[start + i] ?? 0)
    energy[frame] = sum / hop
  }

  const attack = new Float32Array(frameCount)
  for (let frame = 1; frame < frameCount; frame += 1) {
    attack[frame] = Math.max(0, (energy[frame] ?? 0) - (energy[frame - 1] ?? 0))
  }

  const periodSeconds = 60 / bpm
  const periodFrames = (periodSeconds * sampleRate) / hop
  if (periodFrames < 4) return 0

  const phases = 120
  let bestPhase = 0
  let bestScore = -Infinity

  for (let phaseIndex = 0; phaseIndex < phases; phaseIndex += 1) {
    const phaseFrames = (phaseIndex / phases) * periodFrames
    let sum = 0
    let count = 0

    for (let position = phaseFrames; position < frameCount - 2; position += periodFrames) {
      const index = Math.round(position)
      const value = Math.max(
        attack[index - 1] ?? 0,
        attack[index] ?? 0,
        attack[index + 1] ?? 0
      )
      sum += value
      count += 1
    }

    if (count > 0) {
      const score = sum / count
      if (score > bestScore) {
        bestScore = score
        bestPhase = phaseIndex
      }
    }
  }

  return Math.round((bestPhase / phases) * periodSeconds * 1000) / 1000
}

function detectKey(chroma: Float64Array): KeyEstimate | null {
  let total = 0
  for (let i = 0; i < 12; i += 1) total += chroma[i] ?? 0
  if (total <= 1e-9) return null

  let bestScore = -Infinity
  let secondScore = -Infinity
  let bestKey = ''
  let bestCamelot = ''
  let bestMinor = false

  for (let tonic = 0; tonic < 12; tonic += 1) {
    for (const minor of [false, true]) {
      const profile = minor ? MINOR_PROFILE : MAJOR_PROFILE
      let score = 0
      for (let step = 0; step < 12; step += 1) {
        score += ((chroma[(tonic + step) % 12] ?? 0) / total) * (profile[step] ?? 0)
      }

      if (score > bestScore) {
        secondScore = bestScore
        bestScore = score
        bestKey = minor ? (MINOR_NAMES[tonic] ?? '') : (MAJOR_NAMES[tonic] ?? '')
        bestCamelot = minor
          ? (CAMELOT_MINOR[bestKey] ?? '')
          : (CAMELOT_MAJOR[bestKey] ?? '')
        bestMinor = minor
      } else if (score > secondScore) {
        secondScore = score
      }
    }
  }

  if (!bestKey || !bestCamelot) return null

  const spread = bestScore - (Number.isFinite(secondScore) ? secondScore : 0)
  const confidence = clamp(spread / Math.max(bestScore, 1e-9) / 0.25, 0, 1)

  return {
    key: bestKey,
    camelot: bestCamelot,
    confidence: Math.round(confidence * 100) / 100,
    minor: bestMinor
  }
}

function buildWaveform(samples: Float32Array, sampleRate: number): WaveformData {
  const duration = samples.length / sampleRate
  const buckets = clamp(
    Math.round(duration * 4),
    MIN_WAVEFORM_BUCKETS,
    MAX_WAVEFORM_BUCKETS
  )

  let peak = 0
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.abs(samples[i] ?? 0)
    if (value > peak) peak = value
  }
  if (peak <= 1e-9) {
    return { peaks: new Array<number>(buckets).fill(0), bucketDuration: duration / buckets }
  }

  const peaks: number[] = new Array<number>(buckets)
  const samplesPerBucket = samples.length / buckets

  for (let bucket = 0; bucket < buckets; bucket += 1) {
    const start = Math.floor(bucket * samplesPerBucket)
    const end = Math.min(samples.length, Math.floor((bucket + 1) * samplesPerBucket))
    let bucketPeak = 0
    for (let i = start; i < end; i += 1) {
      const value = Math.abs(samples[i] ?? 0)
      if (value > bucketPeak) bucketPeak = value
    }
    const normalized = Math.pow(bucketPeak / peak, 0.65)
    peaks[bucket] = Math.round(normalized * 255)
  }

  return {
    peaks,
    bucketDuration: Math.round((duration / buckets) * 10000) / 10000
  }
}

function estimateEnergy(
  samples: Float32Array,
  sampleRate: number,
  onset: Float32Array
): number | null {
  if (samples.length === 0) return null

  let sumSquares = 0
  for (let i = 0; i < samples.length; i += 1) {
    const value = samples[i] ?? 0
    sumSquares += value * value
  }
  const rms = Math.sqrt(sumSquares / samples.length)
  const rmsDb = 20 * Math.log10(rms + 1e-9)
  const loudness = clamp((rmsDb + 36) / 36, 0, 1)

  let mean = 0
  for (let i = 0; i < onset.length; i += 1) mean += onset[i] ?? 0
  mean /= Math.max(1, onset.length)

  let deviation = 0
  for (let i = 0; i < onset.length; i += 1) {
    deviation += ((onset[i] ?? 0) - mean) ** 2
  }
  deviation = Math.sqrt(deviation / Math.max(1, onset.length))

  const threshold = mean + deviation
  let peaks = 0
  for (let i = 1; i < onset.length - 1; i += 1) {
    const value = onset[i] ?? 0
    if (value > threshold && value >= (onset[i - 1] ?? 0) && value >= (onset[i + 1] ?? 0)) {
      peaks += 1
    }
  }

  const seconds = samples.length / sampleRate
  const density = peaks / Math.max(seconds, 1)
  const activity = clamp(density / 5.5, 0, 1)
  const energy = 1 + 9 * clamp(0.76 * loudness + 0.24 * activity, 0, 1)

  return Math.round(energy * 10) / 10
}

export function analyzeSamples(samples: Float32Array, sampleRate: number): AnalysisResult {
  const duration = samples.length / sampleRate
  const waveform = buildWaveform(samples, sampleRate)

  if (duration < 4 || samples.length < FRAME_SIZE * 4) {
    return {
      bpm: null,
      musicalKey: null,
      camelot: null,
      energy: estimateEnergy(samples, sampleRate, new Float32Array(0)),
      beatOffset: 0,
      waveform,
      duration,
      bpmConfidence: 0,
      keyConfidence: 0
    }
  }

  const frameCount = Math.floor((samples.length - FRAME_SIZE) / HOP_SIZE) + 1
  const framesPerSecond = sampleRate / HOP_SIZE
  const onset = new Float32Array(frameCount)
  const chroma = new Float64Array(12)
  const window = new Float64Array(FRAME_SIZE)
  for (let i = 0; i < FRAME_SIZE; i += 1) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME_SIZE - 1))
  }

  const re = new Float64Array(FRAME_SIZE)
  const im = new Float64Array(FRAME_SIZE)
  const previousMagnitude = new Float64Array(FRAME_SIZE / 2 + 1)
  let hasPrevious = false

  const fft = new FFT(FRAME_SIZE)
  const binFrequency = sampleRate / FRAME_SIZE
  const minChromaBin = Math.max(1, Math.ceil(55 / binFrequency))
  const maxChromaBin = Math.min(FRAME_SIZE / 2, Math.floor(2000 / binFrequency))
  const magnitudes = new Float64Array(FRAME_SIZE / 2 + 1)

  for (let frame = 0; frame < frameCount; frame += 1) {
    const start = frame * HOP_SIZE
    for (let i = 0; i < FRAME_SIZE; i += 1) {
      re[i] = (samples[start + i] ?? 0) * window[i]
      im[i] = 0
    }

    fft.transform(re, im)

    let flux = 0
    let magnitudeSum = 0
    for (let bin = 1; bin <= FRAME_SIZE / 2; bin += 1) {
      const magnitude = Math.sqrt((re[bin] ?? 0) ** 2 + (im[bin] ?? 0) ** 2)
      magnitudes[bin] = magnitude
      magnitudeSum += magnitude
      if (hasPrevious) {
        const delta = magnitude - (previousMagnitude[bin] ?? 0)
        if (delta > 0) flux += delta
      }
      previousMagnitude[bin] = magnitude
    }

    // Percussive frames add broadband energy that blurs the key. Down-weight
    // them so sustained tonal content dominates the chromagram.
    const percussiveness = flux / (magnitudeSum + 1e-9)
    const tonalWeight = 1 / (1 + 8 * percussiveness)

    for (let bin = minChromaBin; bin <= maxChromaBin; bin += 1) {
      const magnitude = magnitudes[bin] ?? 0
      if (magnitude <= 1e-9) continue
      const frequency = bin * binFrequency
      const midi = 69 + 12 * Math.log2(frequency / 440)
      const pitchClass = ((midi % 12) + 12) % 12
      const lower = Math.floor(pitchClass)
      const fraction = pitchClass - lower
      const weight = magnitude * tonalWeight
      chroma[lower % 12] += weight * (1 - fraction)
      chroma[(lower + 1) % 12] += weight * fraction
    }

    onset[frame] = flux
    hasPrevious = true
  }

  // Normalize the onset envelope so tempo scoring is level independent.
  if (frameCount > 1) {
    let onsetMean = 0
    for (let i = 0; i < frameCount; i += 1) onsetMean += onset[i] ?? 0
    onsetMean /= frameCount
    let onsetDeviation = 0
    for (let i = 0; i < frameCount; i += 1) {
      onsetDeviation += ((onset[i] ?? 0) - onsetMean) ** 2
    }
    onsetDeviation = Math.sqrt(onsetDeviation / frameCount)
    if (onsetDeviation > 1e-9) {
      for (let i = 0; i < frameCount; i += 1) {
        onset[i] = ((onset[i] ?? 0) - onsetMean) / onsetDeviation
      }
    }
  }

  const tempo = detectTempo(onset, framesPerSecond)
  const key = detectKey(chroma)
  const energy = estimateEnergy(samples, sampleRate, onset)
  const beatOffset = tempo.estimate
    ? detectBeatOffset(samples, sampleRate, tempo.estimate.bpm)
    : 0

  return {
    bpm: tempo.estimate?.bpm ?? null,
    musicalKey: key?.key ?? null,
    camelot: key?.camelot ?? null,
    energy,
    beatOffset,
    waveform,
    duration,
    bpmConfidence: tempo.estimate?.confidence ?? 0,
    keyConfidence: key?.confidence ?? 0
  }
}
