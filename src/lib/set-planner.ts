/**
 * DJ set planner: transition scoring, harmonic ordering and exports.
 *
 * Pure functions with no browser APIs, so the ordering can be reasoned about
 * (and tested) on its own. Analysis of the audio itself reuses the key finder
 * (key-detection.ts) and BPM detector (bpm-detection.ts).
 */

import { getCamelotKey } from "./camelot"

export interface PlannedTrack {
  /** Stable id: name + size + lastModified, also used to skip duplicates */
  id: string
  fileName: string
  /** Folder-relative path when a folder was added, else the file name */
  path: string
  artist: string
  title: string
  camelot: string
  musicalName: string
  keyConfidence: number
  bpm: number
  alternativeBpm: number
  seconds: number
  /**
   * Energy reading from the analysis (roughly 0-1, only comparable between
   * tracks). Missing on tracks saved before energy was measured.
   */
  energyRaw?: number
  /** Energy score 1-10 set by the user; wins over the score from energyRaw */
  energy?: number
  /** From the file's genre tag, or typed in by the user */
  genre?: string
  /** What the track was before the user's first correction, for "Use detected" */
  detected?: {
    camelot: string
    musicalName: string
    keyConfidence: number
    bpm: number
    alternativeBpm: number
    energy?: number
    genre?: string
  }
}

/** How keys are written: Camelot (8A), musical (Am) or Open Key (1m, Traktor) */
export type KeyNotation = "camelot" | "musical" | "openkey"

/** How strict the key matching is when scoring transitions */
export type MixStyle = "strict" | "normal" | "adventurous"

export interface MixRules {
  style: MixStyle
  /** Tempo change (percent) that still counts as an easy blend: 3, 6 or 10 */
  tempoTolerance: number
}

export const DEFAULT_RULES: MixRules = { style: "normal", tempoTolerance: 6 }

export const QUALITY_WORDS: Record<"great" | "good" | "ok" | "rough", string> = {
  great: "Smooth",
  good: "Good",
  ok: "Workable",
  rough: "Rough",
}

/** "+1.4%", "−3.0%", or "±0%" for no change */
export function formatPercent(p: number): string {
  if (Math.abs(p) < 0.05) return "±0%"
  return `${p > 0 ? "+" : "−"}${Math.abs(p).toFixed(1)}%`
}

export type OrderMode = "harmonic" | "energy" | "added"

export type TransitionKind =
  | "same"
  | "adjacent"
  | "relative"
  | "diagonal"
  | "boost"
  | "clash"

export interface Transition {
  kind: TransitionKind
  /** Short label, e.g. "+1", "Same key", "Clash" */
  label: string
  /** Tempo change as a percentage of the outgoing track, after half/double matching */
  bpmPercent: number
  /** True when the best tempo match is half or double time */
  bpmHalfDouble: boolean
  /** Lower is smoother; used for ordering, with unsure keys weighted down */
  cost: number
  /** Overall verdict used for colour */
  quality: "great" | "good" | "ok" | "rough"
}

// ── Key relationships ──────────────────────────────────────────────────────

/** Signed number of steps around the wheel from a to b, in -5..6 */
function wheelSteps(a: number, b: number): number {
  let d = (((b - a) % 12) + 12) % 12
  if (d > 6) d -= 12
  return d
}

/** Key costs per mixing style; "normal" is the planner's original scoring */
const STYLE_COSTS: Record<MixStyle, { boostUp: number; diagonal: number; boostDown: number; lift: number | null; clash: number }> = {
  strict: { boostUp: 6, diagonal: 6, boostDown: 6.5, lift: null, clash: 8 },
  normal: { boostUp: 3, diagonal: 3.5, boostDown: 4, lift: null, clash: 6 },
  // Energy boosts are the point: +2 and +7 (one semitone up) score as good blends
  adventurous: { boostUp: 2, diagonal: 2.5, boostDown: 3, lift: 2.5, clash: 6 },
}

export function keyRelation(
  fromCode: string,
  toCode: string,
  style: MixStyle = "normal"
): {
  kind: TransitionKind
  label: string
  cost: number
} {
  const from = getCamelotKey(fromCode)
  const to = getCamelotKey(toCode)
  const c = STYLE_COSTS[style]
  if (!from || !to) return { kind: "clash", label: "Unknown key", cost: c.clash }
  const steps = wheelSteps(from.number, to.number)
  const sameLetter = from.letter === to.letter

  if (sameLetter && steps === 0) return { kind: "same", label: "Same key", cost: 0 }
  if (sameLetter && Math.abs(steps) === 1)
    return { kind: "adjacent", label: steps > 0 ? "+1" : "−1", cost: 1 }
  if (!sameLetter && steps === 0) return { kind: "relative", label: "Relative", cost: 1.5 }
  if (sameLetter && steps === 2) return { kind: "boost", label: "+2 boost", cost: c.boostUp }
  if (!sameLetter && Math.abs(steps) === 1)
    return { kind: "diagonal", label: "Diagonal", cost: c.diagonal }
  if (sameLetter && steps === -2) return { kind: "boost", label: "−2", cost: c.boostDown }
  // +7 on the wheel is one semitone up: a classic energy lift
  if (c.lift !== null && sameLetter && steps === -5) return { kind: "boost", label: "+7 lift", cost: c.lift }
  // 7 semitones = 1 step, so anything further is a genuine clash
  return { kind: "clash", label: "Key clash", cost: c.clash + Math.abs(steps) }
}

// ── Tempo relationships ────────────────────────────────────────────────────

export function bpmChange(from: number, to: number): { percent: number; halfDouble: boolean } {
  if (from <= 0 || to <= 0) return { percent: 0, halfDouble: false }
  const direct = ((to - from) / from) * 100
  const viaDouble = ((to * 2 - from) / from) * 100
  const viaHalf = ((to / 2 - from) / from) * 100
  let best = { percent: direct, halfDouble: false }
  // Only treat a pairing as half/double time when it is clearly closer
  // (a 70 -> 140 drum & bass switch), not by a hair
  if (Math.abs(viaDouble) + 2 < Math.abs(best.percent)) best = { percent: viaDouble, halfDouble: true }
  if (Math.abs(viaHalf) + 2 < Math.abs(best.percent)) best = { percent: viaHalf, halfDouble: true }
  return best
}

/**
 * How much the key part of a transition counts. A key the analysis was
 * unsure of (under 40% confidence, the "?" in the list) may well be wrong,
 * so a clash with it is penalised less; corrected keys count fully.
 */
function keyWeight(a: PlannedTrack, b: PlannedTrack): number {
  const conf = Math.min(a.keyConfidence, b.keyConfidence)
  return conf >= 40 ? 1 : 0.4 + (0.6 * Math.max(0, conf)) / 40
}

function bpmCost(percent: number, halfDouble: boolean, tolerance: number): number {
  // The curve below is tuned for a 6% tolerance; other tolerances stretch it
  const d = (Math.abs(percent) * 6) / tolerance
  // Up to ~3% is a nudge of the pitch fader; 6-8% is still mixable;
  // beyond that the transition needs a cut, echo out or tempo ride
  let cost = d <= 3 ? d * 0.2 : d <= 8 ? 0.6 + (d - 3) * 0.45 : 2.85 + (d - 8) * 0.6
  if (halfDouble) cost += 1
  return cost
}

export function describeTransition(a: PlannedTrack, b: PlannedTrack, rules: MixRules = DEFAULT_RULES): Transition {
  const key = keyRelation(a.camelot, b.camelot, rules.style)
  const tempo = bpmChange(a.bpm, b.bpm)
  const tempoCost = bpmCost(tempo.percent, tempo.halfDouble, rules.tempoTolerance)
  // Ordering trusts unsure keys less; the verdict shown still reads the keys as detected
  const cost = key.cost * keyWeight(a, b) + tempoCost
  const shown = key.cost + tempoCost
  const quality: Transition["quality"] =
    shown <= 1.2 ? "great" : shown <= 2.6 ? "good" : shown <= 5 ? "ok" : "rough"
  return {
    kind: key.kind,
    label: key.label,
    bpmPercent: tempo.percent,
    bpmHalfDouble: tempo.halfDouble,
    cost,
    quality,
  }
}

// ── Ordering ───────────────────────────────────────────────────────────────

function costMatrix(tracks: PlannedTrack[], rules: MixRules): Float64Array[] {
  const n = tracks.length
  const m: Float64Array[] = []
  for (let i = 0; i < n; i++) {
    const row = new Float64Array(n)
    for (let j = 0; j < n; j++) {
      if (i === j) continue
      row[j] = describeTransition(tracks[i], tracks[j], rules).cost
    }
    m.push(row)
  }
  return m
}

function pathCost(order: number[], m: Float64Array[]): number {
  let c = 0
  for (let k = 0; k + 1 < order.length; k++) c += m[order[k]][order[k + 1]]
  return c
}

function nearestNeighbour(start: number, n: number, m: Float64Array[]): number[] {
  const used = new Uint8Array(n)
  const order = [start]
  used[start] = 1
  for (let step = 1; step < n; step++) {
    const last = order[order.length - 1]
    let best = -1
    let bestCost = Infinity
    for (let j = 0; j < n; j++) {
      if (!used[j] && m[last][j] < bestCost) {
        bestCost = m[last][j]
        best = j
      }
    }
    order.push(best)
    used[best] = 1
  }
  return order
}

/**
 * Improve an open path with 2-opt (segment reversal) and or-opt (moving one
 * track elsewhere). Costs may be asymmetric (energy mode), so reversed
 * segments are re-costed edge by edge. `fixedStart` keeps position 0.
 */
function improve(order: number[], m: Float64Array[], fixedStart: boolean, deadline: number): number[] {
  const n = order.length
  let best = order.slice()
  let bestCost = pathCost(best, m)
  let improved = true
  const first = fixedStart ? 1 : 0
  while (improved && performance.now() < deadline) {
    improved = false
    // 2-opt: reverse best[i..j]
    for (let i = first; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        const cand = best.slice(0, i).concat(best.slice(i, j + 1).reverse(), best.slice(j + 1))
        const c = pathCost(cand, m)
        if (c + 1e-9 < bestCost) {
          best = cand
          bestCost = c
          improved = true
        }
      }
      if (performance.now() > deadline) break
    }
    // or-opt: move one track to another position
    for (let i = first; i < n; i++) {
      for (let j = first; j < n; j++) {
        if (i === j) continue
        const cand = best.slice()
        const [t] = cand.splice(i, 1)
        cand.splice(j, 0, t)
        const c = pathCost(cand, m)
        if (c + 1e-9 < bestCost) {
          best = cand
          bestCost = c
          improved = true
        }
      }
      if (performance.now() > deadline) break
    }
  }
  return best
}

/** Harmonic order of `tracks`; `pinned` (an index) opens the set when given */
function planHarmonic(tracks: PlannedTrack[], pinned: number, deadline: number, rules: MixRules): number[] {
  const n = tracks.length
  if (n <= 1) return tracks.map((_, i) => i)
  const m = costMatrix(tracks, rules)
  const starts = pinned >= 0 ? [pinned] : Array.from({ length: n }, (_, i) => i)
  const budget = deadline - performance.now()
  let best: number[] = []
  let bestCost = Infinity
  for (const s of starts) {
    const o = nearestNeighbour(s, n, m)
    const c = pathCost(o, m)
    if (c < bestCost) {
      best = o
      bestCost = c
    }
    if (performance.now() > deadline - budget / 2) break
  }
  // The local search is cubic per pass; past a few hundred tracks the
  // nearest-neighbour order is kept as is
  if (n <= 400) best = improve(best, m, pinned >= 0, deadline)
  return best
}

/**
 * Energy build: tracks are grouped into tempo steps (no more than ~3% apart,
 * at most 10 per step), steps play slowest to fastest, and each step is
 * ordered harmonically, opening with the track that mixes best out of the
 * previous step. Tempo only ever drops within a step, by a pitch-fader nudge.
 */
function planEnergy(tracks: PlannedTrack[], startId: string | null, deadline: number, rules: MixRules): string[] {
  const pinned = startId ? tracks.find((t) => t.id === startId) : undefined
  const rest = tracks
    .filter((t) => t !== pinned)
    // Beatless tracks (bpm 0) make natural openers
    .sort((a, b) => a.bpm - b.bpm)
  const steps: PlannedTrack[][] = []
  for (const t of rest) {
    const cur = steps[steps.length - 1]
    if (cur && cur.length < 10 && (t.bpm === 0 ? cur[0].bpm === 0 : cur[0].bpm > 0 && t.bpm <= cur[0].bpm * 1.03)) {
      cur.push(t)
    } else steps.push([t])
  }
  const out: PlannedTrack[] = pinned ? [pinned] : []
  steps.forEach((step, k) => {
    const prev = out[out.length - 1]
    // Give each step a fair share of the remaining time
    const stepDeadline = performance.now() + (deadline - performance.now()) / (steps.length - k)
    let open = -1
    if (prev) {
      let bestCost = Infinity
      step.forEach((t, i) => {
        const c = describeTransition(prev, t, rules).cost
        if (c < bestCost) {
          bestCost = c
          open = i
        }
      })
    }
    for (const i of planHarmonic(step, open, stepDeadline, rules)) out.push(step[i])
  })
  return out.map((t) => t.id)
}

/**
 * Return track ids in set order. `startId` pins the opening track.
 * Harmonic mode runs nearest-neighbour from every start and then local
 * search, within a time budget so a few hundred tracks still sort in well
 * under a second.
 */
export function planSet(
  tracks: PlannedTrack[],
  mode: OrderMode,
  startId?: string | null,
  rules: MixRules = DEFAULT_RULES,
  budgetMs = 600
): string[] {
  const n = tracks.length
  if (n <= 2 || mode === "added") {
    if (!startId) return tracks.map((t) => t.id)
    const rest = tracks.filter((t) => t.id !== startId).map((t) => t.id)
    return tracks.some((t) => t.id === startId) ? [startId, ...rest] : rest
  }
  const deadline = performance.now() + budgetMs
  if (mode === "energy") return planEnergy(tracks, startId ?? null, deadline, rules)
  const pinned = startId ? tracks.findIndex((t) => t.id === startId) : -1
  return planHarmonic(tracks, pinned, deadline, rules).map((i) => tracks[i].id)
}

// ── Energy ─────────────────────────────────────────────────────────────────

/**
 * Energy score 1-10 for every track that has one, by track id. Measured
 * energy is ranked against the other tracks loaded (a percentile), so the
 * calmest track in the crate scores 1 and the hardest 10 whatever the genre;
 * with fewer than three measured tracks there is nothing to rank against and
 * the raw reading is scaled instead. A score the user picked wins, unless
 * `withEdits` is false (to show what was measured).
 */
export function energyScores(tracks: PlannedTrack[], withEdits = true): Map<string, number> {
  const out = new Map<string, number>()
  const measured = tracks.filter((t) => typeof t.energyRaw === "number")
  const sorted = measured.map((t) => t.energyRaw!).sort((a, b) => a - b)
  const n = sorted.length
  for (const t of measured) {
    let score: number
    if (n < 3) score = 1 + Math.round(9 * Math.min(1, Math.max(0, t.energyRaw!)))
    else {
      // Average rank of equal values, 0..n-1
      let lo = 0
      while (sorted[lo] < t.energyRaw!) lo++
      let hi = lo
      while (hi + 1 < n && sorted[hi + 1] === t.energyRaw!) hi++
      score = 1 + Math.round((9 * (lo + hi)) / 2 / (n - 1))
    }
    out.set(t.id, score)
  }
  if (withEdits) for (const t of tracks) if (typeof t.energy === "number") out.set(t.id, t.energy)
  return out
}

// ── Key notation ───────────────────────────────────────────────────────────

/** Open Key (Traktor) puts C major / A minor at 1, where Camelot has 8 */
function openKey(number: number, letter: "A" | "B"): string {
  return `${((number + 4) % 12) + 1}${letter === "A" ? "m" : "d"}`
}

/** Write a Camelot code ("8A") in the chosen notation */
export function formatKey(code: string, notation: KeyNotation): string {
  const key = getCamelotKey(code)
  if (!key || notation === "camelot") return code
  return notation === "musical" ? key.musical : openKey(key.number, key.letter)
}

// ── Track names ────────────────────────────────────────────────────────────

/** "01 - Artist - Title (Extended Mix).mp3" -> { artist, title } */
export function parseFileName(fileName: string): { artist: string; title: string } {
  let base = fileName.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/_/g, " ").trim()
  // Leading track numbers: "01 ", "01. ", "01 - ", "A1 "
  base = base.replace(/^(\d{1,3}|[A-D]\d)\s*[-.)]?\s+/, "")
  const parts = base.split(/\s+[-–—]\s+/)
  if (parts.length >= 2) {
    return { artist: parts[0].trim(), title: parts.slice(1).join(" - ").trim() }
  }
  return { artist: "", title: base }
}

export function formatDuration(seconds: number): string {
  const s = Math.round(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${m}:${String(r).padStart(2, "0")}`
}

// ── Exports ────────────────────────────────────────────────────────────────

function csvCell(v: string | number, untrusted: boolean): string {
  const s = String(v)
  // Artist, title and path come from the user's files: prefix formula-like
  // values so a spreadsheet shows them as text instead of running them
  const safe = untrusted && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Columns filled from file tags or names */
const UNTRUSTED_COLUMNS = new Set([1, 2, 3, 12])

/** `scores` are the energy scores from energyScores(), across the whole set */
export function toCsv(
  ordered: PlannedTrack[],
  rules: MixRules = DEFAULT_RULES,
  scores: Map<string, number> = energyScores(ordered)
): string {
  const header = [
    "#",
    "Artist",
    "Title",
    "Genre",
    "Camelot",
    "Key",
    "BPM",
    "Energy",
    "Length",
    "Transition in",
    "Tempo change in",
    "Key confidence",
    "File",
  ]
  const rows = ordered.map((t, i) => {
    const tr = i > 0 ? describeTransition(ordered[i - 1], t, rules) : null
    return [
      i + 1,
      t.artist,
      t.title,
      t.genre ?? "",
      t.camelot,
      t.musicalName,
      t.bpm || "",
      scores.get(t.id) ?? "",
      formatDuration(t.seconds),
      tr ? tr.label : "",
      tr ? `${tr.bpmPercent >= 0 ? "+" : ""}${tr.bpmPercent.toFixed(1)}%${tr.bpmHalfDouble ? " (half/double)" : ""}` : "",
      // A corrected key reports what the analysis was sure of, not 100
      t.detected?.keyConfidence ?? t.keyConfidence,
      t.path,
    ]
  })
  const lines = [header, ...rows].map((r, rowIndex) =>
    r.map((c, col) => csvCell(c, rowIndex > 0 && UNTRUSTED_COLUMNS.has(col))).join(",")
  )
  // Byte-order mark so Excel opens UTF-8 (accents, flats and sharps) correctly
  return "\uFEFF" + lines.join("\r\n") + "\r\n"
}

/** Extended M3U with folder-relative paths: save it next to the tracks to import into DJ software. */
export function toM3u(ordered: PlannedTrack[]): string {
  const lines = ["#EXTM3U"]
  for (const t of ordered) {
    const name = t.artist ? `${t.artist} - ${t.title}` : t.title
    lines.push(`#EXTINF:${Math.round(t.seconds)},${name}`)
    lines.push(t.path)
  }
  return lines.join("\n") + "\n"
}

export function toTracklist(
  ordered: PlannedTrack[],
  notation: KeyNotation = "camelot",
  scores: Map<string, number> = energyScores(ordered)
): string {
  return ordered
    .map((t, i) => {
      const name = t.artist ? `${t.artist} - ${t.title}` : t.title
      const energy = scores.get(t.id)
      return `${i + 1}. ${name} [${formatKey(t.camelot, notation)} · ${t.bpm} BPM${energy ? ` · energy ${energy}` : ""}]`
    })
    .join("\n")
}

// ── Locks, timing and suggestions ──────────────────────────────────────────

/**
 * Put locked tracks back at their positions around a freshly planned order.
 * `planned` holds the unlocked ids in their new order; `locks` maps a track
 * id to the index it is pinned to. Positions past the end are clamped.
 */
export function applyLocks(planned: string[], locks: Record<string, number>): string[] {
  const out = planned.slice()
  const pinned = Object.entries(locks).sort((a, b) => a[1] - b[1])
  for (const [id, index] of pinned) out.splice(Math.min(index, out.length), 0, id)
  return out
}

/** Start time of every track in seconds, playing each one in full */
export function startTimes(ordered: PlannedTrack[]): number[] {
  const out: number[] = []
  let t = 0
  for (const track of ordered) {
    out.push(t)
    t += track.seconds
  }
  return out
}

/** The `count` tracks from `pool` that mix best out of `from` */
export function bestNext(
  from: PlannedTrack,
  pool: PlannedTrack[],
  rules: MixRules = DEFAULT_RULES,
  count = 3
): { track: PlannedTrack; transition: Transition }[] {
  // One pass keeping the best few, rather than scoring and sorting the pool
  const best: { track: PlannedTrack; transition: Transition }[] = []
  for (const track of pool) {
    if (track.id === from.id) continue
    const transition = describeTransition(from, track, rules)
    if (best.length === count && transition.cost >= best[count - 1].transition.cost) continue
    best.push({ track, transition })
    best.sort((a, b) => a.transition.cost - b.transition.cost)
    if (best.length > count) best.pop()
  }
  return best
}

// ── rekordbox XML ──────────────────────────────────────────────────────────

function xmlAttr(v: string | number): string {
  return String(v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Characters XML 1.0 can't hold at all
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
}

/** rekordbox writes keys as "Am", "F#m", "Db" */
function rekordboxKey(camelot: string): string {
  return (getCamelotKey(camelot)?.musical ?? "").replace("♯", "#").replace("♭", "b")
}

/**
 * file://localhost URL for a track, from the folder the user added (as typed
 * into their file manager: "/Users/me/Music/Set" or "C:\Music\Set") and the
 * track's folder-relative path.
 */
export function trackLocation(folder: string, path: string): string {
  const base = folder.trim().replace(/\\/g, "/").replace(/\/+$/, "")
  const full = `${base}/${path}`.replace(/^\/+/, "")
  const encoded = full
    .split("/")
    .map((seg, i) => (i === 0 && /^[a-z]:$/i.test(seg) ? seg : encodeURIComponent(seg)))
    .join("/")
  return `file://localhost/${encoded}`
}

const KINDS: Record<string, string> = {
  mp3: "MP3 File",
  wav: "WAV File",
  aif: "AIFF File",
  aiff: "AIFF File",
  flac: "FLAC File",
  m4a: "M4A File",
  aac: "M4A File",
  ogg: "OGG File",
}

/**
 * rekordbox collection XML with the set as one playlist, carrying the
 * (possibly corrected) BPM and key. Import it under Preferences > Advanced >
 * rekordbox xml, then drag the playlist in from the rekordbox xml tree.
 */
export function toRekordboxXml(ordered: PlannedTrack[], folder: string, playlistName: string): string {
  const tracks = ordered.map((t, i) => {
    const ext = t.fileName.split(".").pop()?.toLowerCase() ?? ""
    const attrs: [string, string | number][] = [
      ["TrackID", i + 1],
      ["Name", t.title],
      ["Artist", t.artist],
      ["Genre", t.genre ?? ""],
      ["Kind", KINDS[ext] ?? "Audio File"],
      ["TotalTime", Math.round(t.seconds)],
      ["AverageBpm", t.bpm ? t.bpm.toFixed(2) : "0.00"],
      ["Tonality", rekordboxKey(t.camelot)],
      ["Location", trackLocation(folder, t.path)],
    ]
    return `    <TRACK ${attrs.map(([k, v]) => `${k}="${xmlAttr(v)}"`).join(" ")}/>`
  })
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<DJ_PLAYLISTS Version="1.0.0">`,
    `  <PRODUCT Name="TuneTapper Set Planner" Version="1.0" Company="TuneTapper"/>`,
    `  <COLLECTION Entries="${ordered.length}">`,
    ...tracks,
    `  </COLLECTION>`,
    `  <PLAYLISTS>`,
    `    <NODE Type="0" Name="ROOT" Count="1">`,
    `      <NODE Name="${xmlAttr(playlistName)}" Type="1" KeyType="0" Entries="${ordered.length}">`,
    ...ordered.map((_, i) => `        <TRACK Key="${i + 1}"/>`),
    `      </NODE>`,
    `    </NODE>`,
    `  </PLAYLISTS>`,
    `</DJ_PLAYLISTS>`,
    ``,
  ].join("\n")
}
