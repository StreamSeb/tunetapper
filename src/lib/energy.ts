/**
 * Track energy from decoded PCM, for the set planner.
 *
 * "Energy" here is how driving a track feels on a dance floor, estimated
 * from five things measured over the main body of the track (the first and
 * last 15% are skipped, so a long beatless intro or outro doesn't drag a
 * banger down):
 *  - loudness: gated short-window RMS, like a simplified LUFS reading
 *  - dynamics: how much that loudness moves around (big breakdowns, quiet
 *    passages); steady, compressed tracks feel more relentless
 *  - onset density and strength: how many hits per second, and how hard
 *    they stand out, from a log-compressed spectral-flux envelope (the same
 *    idea the BPM detector uses)
 *  - low-end share: the part of the power below 150 Hz (kick and bass)
 *  - spectral centroid: brightness (hats, leads, distorted synths)
 *
 * The result is a raw value around 0-1. It is not meaningful on its own: the
 * planner turns it into a 1-10 score relative to the tracks loaded, because
 * "high energy" only means something next to the rest of a crate.
 *
 * Operates on the ~11 kHz mono output of decodeToMono; runs in the worker.
 */

import type { DecodedAudio } from "./key-detection"
import { fft } from "./bpm-detection"

export interface EnergyFeatures {
  /** Gated mean loudness, dB relative to full scale */
  loudness: number
  /** Standard deviation of the gated 400 ms loudness readings, dB */
  dynamics: number
  /** Onsets per second */
  onsetRate: number
  /** How far onsets rise above the local flux level, relative to the average */
  onsetStrength: number
  /** Share of power below 150 Hz, 0-1 */
  lowShare: number
  /** Power-weighted mean frequency above 150 Hz, Hz (brightness without the bass) */
  centroid: number
}

export interface EnergyResult {
  /** Combined value, roughly 0-1; only comparable between tracks */
  raw: number
  features: EnergyFeatures
}

const FFT_SIZE = 512
const HOP = 256
/** Read at most this much audio, spread over the body, to bound the cost */
const MAX_SECONDS = 60
const CHUNKS = 6
const BLOCK_SECONDS = 0.4

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Feature weights, summing to 1. Tuned by ear on a mixed crate (ambient, piano, funk, rock, house) */
export const ENERGY_WEIGHTS = {
  loudness: 0.3,
  onsetRate: 0.25,
  onsetStrength: 0.05,
  lowShare: 0.15,
  centroid: 0.15,
  dynamics: 0.1,
}

/** Map features onto 0-1 with fixed ranges and combine them */
export function combineEnergy(f: EnergyFeatures): number {
  const w = ENERGY_WEIGHTS
  return (
    w.loudness * clamp01((f.loudness + 30) / 22) +
    w.onsetRate * clamp01(f.onsetRate / 6) +
    w.onsetStrength * clamp01((f.onsetStrength - 0.5) / 2.5) +
    w.lowShare * clamp01((f.lowShare - 0.1) / 0.8) +
    w.centroid * clamp01((f.centroid - 500) / 1500) +
    w.dynamics * clamp01(1 - (f.dynamics - 1) / 7)
  )
}

export function analyzeEnergy({ samples, sampleRate }: DecodedAudio): EnergyResult | null {
  // ── Body of the track: skip 15% at each end ──────────────────────────────
  let start = Math.floor(samples.length * 0.15)
  let end = Math.floor(samples.length * 0.85)
  // Short clips: use all of it
  if (end - start < sampleRate * 10) {
    start = 0
    end = samples.length
  }
  const bodyLen = end - start
  if (bodyLen < sampleRate * 4) return null

  // Up to MAX_SECONDS, as CHUNKS evenly spaced windows over the body
  const chunkLen = Math.min(Math.floor(bodyLen / CHUNKS), Math.floor((sampleRate * MAX_SECONDS) / CHUNKS))
  const chunkStarts: number[] = []
  for (let c = 0; c < CHUNKS; c++) {
    chunkStarts.push(start + Math.floor(((bodyLen - chunkLen) * c) / Math.max(1, CHUNKS - 1)))
  }

  const hann = new Float32Array(FFT_SIZE)
  for (let i = 0; i < FFT_SIZE; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)))
  const re = new Float32Array(FFT_SIZE)
  const im = new Float32Array(FFT_SIZE)
  const nBins = FFT_SIZE >> 1
  const binHz = sampleRate / FFT_SIZE
  const lowBins = Math.max(1, Math.round(150 / binHz))
  const prev = new Float32Array(nBins)

  const frameRate = sampleRate / HOP
  const framesPerBlock = Math.max(1, Math.round(BLOCK_SECONDS * frameRate))
  const blockDb: number[] = []
  let lowPower = 0
  let totalPower = 0
  let centroidNum = 0
  let highPower = 0
  let onsets = 0
  let strengthSum = 0
  let seconds = 0

  for (const cs of chunkStarts) {
    const frames = Math.floor((chunkLen - FFT_SIZE) / HOP)
    if (frames < 8) continue
    seconds += (frames * HOP) / sampleRate
    const flux = new Float32Array(frames)
    prev.fill(0)
    let blockPow = 0
    let blockN = 0
    for (let f = 0; f < frames; f++) {
      const off = cs + f * HOP
      let pow = 0
      for (let i = 0; i < FFT_SIZE; i++) {
        const s = samples[off + i]
        pow += s * s
        re[i] = s * hann[i]
        im[i] = 0
      }
      blockPow += pow / FFT_SIZE
      blockN++
      if (blockN === framesPerBlock) {
        const p = blockPow / blockN
        blockDb.push(p > 1e-10 ? 10 * Math.log10(p) : -100)
        blockPow = 0
        blockN = 0
      }
      fft(re, im)
      let fl = 0
      for (let b = 1; b < nBins; b++) {
        const p = re[b] * re[b] + im[b] * im[b]
        totalPower += p
        if (b <= lowBins) lowPower += p
        else {
          highPower += p
          centroidNum += p * b * binHz
        }
        // Log compression keeps quiet and loud tracks on one scale
        const m = Math.log1p(Math.sqrt(p) * 10)
        const d = m - prev[b]
        if (d > 0 && f > 0) fl += d
        prev[b] = m
      }
      flux[f] = fl
    }

    // Onsets: local maxima clearly above the moving average (~0.5 s each side)
    const half = Math.round(frameRate * 0.5)
    let chunkMean = 0
    for (let f = 1; f < frames; f++) chunkMean += flux[f]
    chunkMean /= frames - 1
    let last = -100
    // Running window sum for the moving average
    let wSum = 0
    let wA = 1
    let wB = 0
    for (let f = 1; f < frames - 1; f++) {
      const a = Math.max(1, f - half)
      const b = Math.min(frames - 1, f + half)
      while (wB < b) wSum += flux[++wB]
      while (wA < a) wSum -= flux[wA++]
      const local = wSum / (wB - wA + 1)
      const v = flux[f]
      // Minimum gap ~70 ms: a flam or a long attack counts once
      if (v > local * 1.3 && v >= flux[f - 1] && v > flux[f + 1] && f - last >= 3 && v > chunkMean * 0.3) {
        onsets++
        strengthSum += (v - local) / (chunkMean + 1e-9)
        last = f
      }
    }
  }

  if (blockDb.length < 3 || totalPower <= 0 || seconds <= 0) return null

  // ── Gated loudness: drop silence, then blocks 20 dB under the mean ───────
  let gated = blockDb.filter((d) => d > -70)
  if (gated.length === 0) gated = blockDb
  const powerMean = (ds: number[]) => 10 * Math.log10(ds.reduce((s, d) => s + 10 ** (d / 10), 0) / ds.length)
  const rel = powerMean(gated) - 20
  const kept = gated.filter((d) => d > rel)
  const loudness = powerMean(kept)
  const dbMean = kept.reduce((s, d) => s + d, 0) / kept.length
  const dynamics = Math.sqrt(kept.reduce((s, d) => s + (d - dbMean) ** 2, 0) / kept.length)

  const features: EnergyFeatures = {
    loudness,
    dynamics,
    onsetRate: onsets / seconds,
    onsetStrength: onsets ? strengthSum / onsets : 0,
    lowShare: lowPower / totalPower,
    centroid: highPower > 0 ? centroidNum / highPower : 0,
  }
  return { raw: combineEnergy(features), features }
}
