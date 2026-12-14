"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import Link from "next/link"
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  ClipboardCopy,
  Download,
  FolderOpen,
  GripVertical,
  Headphones,
  ListMusic,
  Loader2,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { ToolSupportNote } from "@/components/support-link"
import { analytics } from "@/lib/analytics"
import { setPlayer } from "@/lib/set-planner-player"
import { MixButton, PlayButton, PlayerBar } from "./set-planner-player"
import { ARC_INFO, EnergyArcChart, LockBadge, RekordboxExport, SetChart, TrackPosition } from "./set-planner-extras"
import { alternativeBpmFor } from "@/lib/bpm-detection"
import { CAMELOT_KEYS, camelotColor, getCamelotKey } from "@/lib/camelot"
import { readId3 } from "@/lib/id3"
import {
  applyLocks,
  ARC_PRESETS,
  arcLevels,
  DEFAULT_RULES,
  describeTransition,
  energyScores,
  formatDuration,
  formatKey,
  parseFileName,
  planSet,
  formatPercent,
  QUALITY_WORDS,
  startTimes,
  toCsv,
  toM3u,
  toRekordboxXml,
  toTracklist,
  type ArcPreset,
  type KeyNotation,
  type MixRules,
  type MixStyle,
  type OrderMode,
  type PlannedTrack,
  type Transition,
} from "@/lib/set-planner"
import {
  AnalysisError,
  AnalysisPool,
  filePath,
  filesFromDrop,
  isAudioFile,
} from "@/lib/set-planner-analysis"
import { cn } from "@/lib/utils"

const MAX_TRACKS = 500
const STORAGE_KEY = "tt_set_planner_v1"
/** Display and scoring preferences; kept apart so "Clear set" doesn't reset them */
const PREFS_KEY = "tt_set_planner_prefs_v1"

interface Prefs {
  notation: KeyNotation
  rules: MixRules
  /** Folder the user's tracks live in, for the rekordbox XML locations */
  folder?: string
}

const DEFAULT_PREFS: Prefs = { notation: "camelot", rules: DEFAULT_RULES }

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "null") as Partial<Prefs> | null
    // Check each value: a stale or hand-edited entry must not break scoring
    const notation = NOTATIONS.some((n) => n.value === p?.notation) ? p!.notation! : DEFAULT_PREFS.notation
    const style = STYLES.some((s) => s.value === p?.rules?.style) ? p!.rules!.style : DEFAULT_RULES.style
    const tempoTolerance = TOLERANCES.some((t) => t.value === p?.rules?.tempoTolerance)
      ? p!.rules!.tempoTolerance
      : DEFAULT_RULES.tempoTolerance
    const folder = typeof p?.folder === "string" ? p.folder : undefined
    return { notation, rules: { style, tempoTolerance }, folder }
  } catch {
    return DEFAULT_PREFS
  }
}

interface Job {
  id: string
  file: File
  name: string
}

interface Failure {
  id: string
  name: string
  message: string
  file?: File
}

interface Saved {
  tracks: PlannedTrack[]
  order: string[]
  mode: OrderMode
  startId: string | null
  custom: boolean
  /** Track id -> position it is locked to */
  locks?: Record<string, number>
  /** Target set length in minutes; 0 = no limit */
  lengthMin?: number
  /** Energy shape for the "arc" order mode */
  arc?: ArcPreset
}

function loadSaved(): Saved | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as Saved
    if (!Array.isArray(s.tracks)) return null
    return s
  } catch {
    return null
  }
}

function fileId(f: File) {
  return `${f.name}|${f.size}|${f.lastModified}`
}

function download(name: string, text: string, type: string) {
  const blob = new Blob([text], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ── Small presentational pieces ────────────────────────────────────────────

function keyStyle(camelot: string): React.CSSProperties {
  const c = camelotColor(camelot)
  return { background: c.background, color: c.text }
}

/** Keys for the editor grid: the minor column, then the major column */
const EDITOR_KEYS = [...CAMELOT_KEYS].sort((a, b) =>
  a.letter === b.letter ? a.number - b.number : a.letter < b.letter ? -1 : 1
)

const SET_LENGTHS: { value: number; label: string }[] = [
  { value: 0, label: "No time limit" },
  { value: 30, label: "30 min" },
  { value: 60, label: "1 hour" },
  { value: 90, label: "1.5 hours" },
  { value: 120, label: "2 hours" },
  { value: 180, label: "3 hours" },
]

/** Key pill coloured like the Camelot wheel segment; opens the track editor */
function KeyPill({
  track,
  notation,
  open,
  onClick,
}: {
  track: PlannedTrack
  notation: KeyNotation
  open: boolean
  onClick: () => void
}) {
  const key = getCamelotKey(track.camelot)
  const style = keyStyle(track.camelot)
  // Sparse or modal tracks score lower; flag only the genuinely unsure ones
  // A corrected key has confidence 100, so only the analysed key is flagged
  const low = track.keyConfidence < 40
  const label = formatKey(track.camelot, notation)
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-label={`Key ${key?.musical ?? track.camelot} (${track.camelot}). Edit key and tempo`}
      title={`${key?.musical ?? track.camelot} · ${track.camelot}${low ? " · low confidence, check by ear" : ""} · click to correct`}
      className={cn(
        "inline-flex h-8 min-w-11 shrink-0 items-center justify-center rounded-md px-1 text-sm font-bold tabular-nums sm:min-w-12",
        "outline-offset-2 transition-shadow hover:ring-2 hover:ring-[var(--ring)]/50 focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
        open && "ring-2 ring-[var(--ring)]"
      )}
      style={style}
    >
      {label}
      {low && <span aria-label="low confidence">?</span>}
    </button>
  )
}

/** Inline editor to correct a track's detected key and tempo */
function TrackEditor({
  track,
  notation,
  energy,
  measuredEnergy,
  genres,
  onKey,
  onBpm,
  onEnergy,
  onGenre,
  onReset,
  onClose,
  children,
}: {
  track: PlannedTrack
  notation: KeyNotation
  /** Score shown in the list, and the one the analysis gives (null: not measured) */
  energy: number | null
  measuredEnergy: number | null
  /** Genres already in the set, offered while typing */
  genres: string[]
  onKey: (camelot: string) => void
  onBpm: (bpm: number) => void
  onEnergy: (energy: number) => void
  onGenre: (genre: string) => void
  onReset: () => void
  onClose: () => void
  children?: React.ReactNode
}) {
  // What the user is typing; null shows the track's current tempo
  const [draft, setDraft] = useState<string | null>(null)
  const [genreDraft, setGenreDraft] = useState<string | null>(null)
  const applyGenre = () => {
    if (genreDraft === null) return
    const v = genreDraft.trim().slice(0, 60)
    if (v !== (track.genre ?? "")) onGenre(v)
    setGenreDraft(null)
  }
  const applyBpm = () => {
    if (draft === null) return
    const v = Math.round(parseFloat(draft.replace(",", ".")) * 10) / 10
    if (v >= 40 && v <= 300 && v !== track.bpm) onBpm(v)
    setDraft(null)
  }
  const detected = track.detected
  return (
    <div
      className="mb-2 mt-1 rounded-lg border border-[var(--border)] bg-[var(--muted)]/30 p-3 sm:ml-9"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium">Key, tempo, energy and genre</p>
          <p className="text-xs text-[var(--muted-foreground)]">
            {detected
              ? `Detected ${formatKey(detected.camelot, notation)} · ${detected.bpm || "–"} BPM${
                  measuredEnergy ? ` · energy ${measuredEnergy}` : ""
                }`
              : `Detected with ${track.keyConfidence}% key confidence. Check by ear, then fix it here.`}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close editor" className="rounded-md p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div role="radiogroup" aria-label="Key" className="mt-3 grid grid-cols-6 gap-1 sm:grid-cols-12">
        {EDITOR_KEYS.map((k) => {
          const selected = k.camelot === track.camelot
          return (
            <button
              key={k.camelot}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={`${k.musical} (${k.camelot})`}
              title={`${k.musical} · ${k.camelot}`}
              onClick={() => !selected && onKey(k.camelot)}
              className={cn(
                "h-8 rounded-md text-xs font-bold tabular-nums transition-[opacity,box-shadow]",
                selected ? "ring-2 ring-[var(--foreground)] ring-offset-1 ring-offset-[var(--background)]" : "opacity-75 hover:opacity-100"
              )}
              style={keyStyle(k.camelot)}
            >
              {formatKey(k.camelot, notation)}
            </button>
          )
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">
          <span className="font-medium">BPM</span>
          <input
            type="text"
            inputMode="decimal"
            value={draft ?? (track.bpm ? String(track.bpm) : "")}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={applyBpm}
            onKeyDown={(e) => e.key === "Enter" && applyBpm()}
            className="h-8 w-20 rounded-md border border-[var(--input)] bg-[var(--background)] px-2 font-mono text-sm tabular-nums"
          />
        </label>
        <Button variant="outline" size="sm" disabled={!track.bpm || track.bpm / 2 < 40} onClick={() => onBpm(Math.round(track.bpm * 5) / 10)} title="Half time">
          ½×
        </Button>
        <Button variant="outline" size="sm" disabled={!track.bpm || track.bpm * 2 > 300} onClick={() => onBpm(Math.round(track.bpm * 20) / 10)} title="Double time">
          2×
        </Button>
        {detected && (
          <Button variant="ghost" size="sm" onClick={onReset}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Use detected
          </Button>
        )}
        <Link
          href={`/camelot/${track.camelot.toLowerCase()}`}
          className="ml-auto text-xs text-[var(--muted-foreground)] underline-offset-2 hover:text-[var(--foreground)] hover:underline"
        >
          Mixing out of {formatKey(track.camelot, notation)}
        </Link>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end sm:gap-6">
        <div className="min-w-0">
          <p className="text-sm font-medium" id={`energy-${track.id}`}>
            Energy
          </p>
          <div role="radiogroup" aria-labelledby={`energy-${track.id}`} className="mt-1.5 grid max-w-sm grid-cols-10 gap-1">
            {ENERGY_LEVELS.map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={energy === v}
                aria-label={`Energy ${v} of 10`}
                onClick={() => energy !== v && onEnergy(v)}
                className={cn(
                  "h-8 rounded-md text-xs font-semibold tabular-nums transition-colors",
                  energy === v
                    ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                    : "border border-[var(--border)] hover:bg-[var(--muted)]"
                )}
              >
                {v}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">
            {measuredEnergy
              ? `${ENERGY_HELP} Measured: ${measuredEnergy}.`
              : "Not measured for this track (it was added before energy readings existed). Pick a level, or add the file again after clearing the set."}
          </p>
        </div>
        <label className="block text-sm">
          <span className="font-medium">Genre</span>
          <input
            type="text"
            list="set-planner-genres"
            value={genreDraft ?? track.genre ?? ""}
            placeholder="e.g. Tech House"
            maxLength={60}
            onChange={(e) => setGenreDraft(e.target.value)}
            onBlur={applyGenre}
            onKeyDown={(e) => e.key === "Enter" && applyGenre()}
            className="mt-1.5 block h-8 w-full rounded-md border border-[var(--input)] bg-[var(--background)] px-2 text-sm sm:w-48"
          />
          <datalist id="set-planner-genres">
            {genres.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </label>
      </div>
      {children}
    </div>
  )
}

/** Segmented radio control; `value` null means none is selected */
function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled,
  hint,
  className,
  compact,
}: {
  label: string
  value: T | null
  options: { value: T; label: string; short?: string; hint?: string }[]
  onChange: (v: T) => void
  disabled?: boolean
  /** Replaces the selected option's hint */
  hint?: string
  className?: string
  /** Smaller text for the three-column settings panel */
  compact?: boolean
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <p className="text-sm font-medium">{label}</p>
      <div
        role="radiogroup"
        aria-label={label}
        className={cn("grid grid-flow-col auto-cols-fr rounded-lg border border-[var(--border)] p-0.5", className)}
      >
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            title={o.hint}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              "whitespace-nowrap rounded-md px-2 py-1.5 text-[13px] font-medium transition-colors disabled:opacity-60",
              compact ? "sm:px-2" : "sm:px-3 sm:text-sm",
              value === o.value ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "hover:bg-[var(--muted)]"
            )}
          >
            {o.short ? (
              <>
                <span className="sm:hidden">{o.short}</span>
                <span className="hidden sm:inline">{o.label}</span>
              </>
            ) : (
              o.label
            )}
          </button>
        ))}
      </div>
      <p className="text-xs text-[var(--muted-foreground)]">{hint ?? options.find((o) => o.value === value)?.hint}</p>
    </div>
  )
}

const NOTATIONS: { value: KeyNotation; label: string; hint: string }[] = [
  { value: "camelot", label: "Camelot", hint: "8A, 9B… as in rekordbox, Serato and Mixed In Key" },
  { value: "musical", label: "Musical", hint: "Am, C, F♯m… standard key names" },
  { value: "openkey", label: "Open Key", hint: "1m, 1d… the notation Traktor uses" },
]

const STYLES: { value: MixStyle; label: string; hint: string }[] = [
  { value: "strict", label: "Strict", hint: "Only same key, ±1 and relative count as good mixes" },
  { value: "normal", label: "Normal", hint: "Classic harmonic mixing, with the odd +2 boost" },
  { value: "adventurous", label: "Adventurous", hint: "Welcomes energy boosts: +2, diagonals and +7 (a one-semitone lift)" },
]

const TOLERANCES: { value: number; label: string; hint: string }[] = [
  { value: 3, label: "±3%", hint: "Keep tempo changes to a pitch-fader nudge" },
  { value: 6, label: "±6%", hint: "Typical club range for a smooth blend" },
  { value: 10, label: "±10%", hint: "Bigger tempo rides are fine" },
]

const QUALITY_STYLES: Record<Transition["quality"], { dot: string; text: string }> = {
  great: { dot: "bg-green-500", text: "text-green-700 dark:text-green-400" },
  good: { dot: "bg-sky-500", text: "text-sky-700 dark:text-sky-400" },
  ok: { dot: "bg-amber-500", text: "text-amber-700 dark:text-amber-400" },
  rough: { dot: "bg-red-500", text: "text-red-700 dark:text-red-400" },
}

function TransitionLine({ t, children }: { t: Transition; children?: React.ReactNode }) {
  const q = QUALITY_STYLES[t.quality]
  return (
    <div className="flex flex-wrap items-center gap-x-2 py-0.5 pl-[4.25rem] text-xs sm:pl-[11rem]">
      <span className={cn("h-1.5 w-1.5 rounded-full", q.dot)} aria-hidden="true" />
      <span className={cn("font-medium", q.text)}>{QUALITY_WORDS[t.quality]}</span>
      <span className="text-[var(--muted-foreground)]">
        {t.label} · {formatPercent(t.bpmPercent)}
        {t.bpmHalfDouble ? " (half/double time)" : ""}
      </span>
      {children}
    </div>
  )
}

const ENERGY_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

const ENERGY_HELP =
  "Energy 1-10 is relative to the tracks you loaded: loudness, drum density, bass and brightness. Edit it if it feels wrong."

/** Energy score with a small level bar; opens the track editor */
function EnergyCell({ score, title, onClick }: { score: number | null; title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={score ? `Energy ${score} of 10. Edit key, tempo and energy` : "Energy not measured. Set it"}
      title={score ? `Energy ${score}/10 · ${ENERGY_HELP}` : "No energy reading for this track · click to set"}
      className="flex w-6 shrink-0 items-center justify-end gap-1 rounded-md font-mono text-sm tabular-nums hover:bg-[var(--muted)] sm:w-11 sm:px-1"
    >
      <span className="sr-only">{title}</span>
      <span aria-hidden="true" className="relative hidden h-3.5 w-1 overflow-hidden rounded-full bg-[var(--muted)] sm:block">
        {score ? (
          <span
            className="absolute inset-x-0 bottom-0 rounded-full bg-[var(--foreground)]/60"
            style={{ height: `${score * 10}%` }}
          />
        ) : null}
      </span>
      <span className={score ? "" : "text-[var(--muted-foreground)]"}>{score ?? "–"}</span>
    </button>
  )
}

const MODES: { value: OrderMode; label: string; short: string; hint: string }[] = [
  { value: "harmonic", label: "Smoothest mix", short: "Smoothest", hint: "Fewest key clashes and tempo jumps" },
  { value: "energy", label: "Build energy", short: "Build energy", hint: "Harmonic order with the tempo climbing" },
  { value: "arc", label: "Energy arc", short: "Arc", hint: "Shapes the set's energy along a curve you pick" },
  { value: "added", label: "As added", short: "As added", hint: "Keep your order, just show the transitions" },
]

// ── Main component ─────────────────────────────────────────────────────────

export function SetPlannerTool() {
  // Rendered client-only (see set-planner-loader), so localStorage can seed state
  const [saved] = useState(loadSaved)
  const [tracks, setTracks] = useState<Map<string, PlannedTrack>>(
    () => new Map((saved?.tracks ?? []).map((t) => [t.id, t]))
  )
  const [addedOrder, setAddedOrder] = useState<string[]>(() => saved?.tracks.map((t) => t.id) ?? [])
  const [order, setOrder] = useState<string[]>(() => saved?.order ?? [])
  const [mode, setMode] = useState<OrderMode>(saved?.mode ?? "harmonic")
  const [arc, setArc] = useState<ArcPreset>(() =>
    saved?.arc && ARC_PRESETS.includes(saved.arc) ? saved.arc : "journey"
  )
  const [startId, setStartId] = useState<string | null>(saved?.startId ?? null)
  const [custom, setCustom] = useState(saved?.custom ?? false)
  const [locks, setLocks] = useState<Record<string, number>>(() => saved?.locks ?? {})
  const [lengthMin, setLengthMin] = useState(saved?.lengthMin ?? 0)
  const [xmlOpen, setXmlOpen] = useState(false)
  // Which row is dragged and where it would land; the row's offset is
  // written straight to the DOM so a move doesn't re-render the list
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const dragRef = useRef<{ from: number; to: number; startY: number; mids: number[]; el: HTMLElement | null } | null>(
    null
  )
  const listRef = useRef<HTMLOListElement>(null)
  const [prefs, setPrefs] = useState(loadPrefs)
  const { notation, rules } = prefs
  const [showSettings, setShowSettings] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  // Audio stays in memory for this visit only; a reload keeps the analysis,
  // and re-adding the same files reconnects them without re-analysing
  const [loadedFiles, setFiles] = useState<Map<string, File>>(() => new Map())

  const [queueSize, setQueueSize] = useState(0)
  const [doneCount, setDoneCount] = useState(0)
  const [current, setCurrent] = useState<string[]>([])
  const [failures, setFailures] = useState<Failure[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [copied, setCopied] = useState(false)
  const [msPerTrack, setMsPerTrack] = useState(0)
  // Analysis lanes: each decodes one file and hands it to its own worker
  const [lanes] = useState(() =>
    Math.min(3, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2)))
  )

  const filesRef = useRef<HTMLInputElement>(null)
  const folderRef = useRef<HTMLInputElement>(null)
  const queueRef = useRef<Job[]>([])
  const runningRef = useRef(0)
  const poolRef = useRef<AnalysisPool | null>(null)
  const cancelRef = useRef(false)
  const batchRef = useRef({ started: 0, done: 0, failed: 0, t0: 0 })
  const trackedUseRef = useRef(false)

  const busy = queueSize > 0 && doneCount < queueSize

  // ── Persist the analysed set (not the audio) for the next visit ─────────
  useEffect(() => {
    // During a batch, save at most once a second rather than after every track
    const timer = setTimeout(() => {
     try {
      const data: Saved = {
        tracks: addedOrder.map((id) => tracks.get(id)!).filter(Boolean),
        order,
        mode,
        startId,
        custom,
        locks,
        lengthMin,
        arc,
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
     } catch {
      // Private mode / storage full: the planner still works for this visit
     }
    }, busy ? 1000 : 0)
    return () => clearTimeout(timer)
  }, [busy, tracks, addedOrder, order, mode, startId, custom, locks, lengthMin, arc])

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
    } catch {
      // Not saved; the defaults return next visit
    }
  }, [prefs])

  useEffect(
    () => () => {
      poolRef.current?.dispose()
      setPlayer.stop()
    },
    []
  )

  // ── Listening ───────────────────────────────────────────────────────────
  const playTrack = (t: PlannedTrack) => {
    const file = loadedFiles.get(t.id)
    if (!file) return
    const p = setPlayer.getState()
    if (p.trackId !== t.id || p.mode !== "track") analytics.setPlannerPlayed("track")
    void setPlayer.playTrack({ id: t.id, bpm: t.bpm, seconds: t.seconds, file })
  }

  const previewMix = (a: PlannedTrack, b: PlannedTrack) => {
    const fa = loadedFiles.get(a.id)
    const fb = loadedFiles.get(b.id)
    if (!fa || !fb) return
    const p = setPlayer.getState()
    if (p.trackId !== a.id || p.nextId !== b.id) analytics.setPlannerPlayed("mix")
    void setPlayer.previewMix(
      { id: a.id, bpm: a.bpm, seconds: a.seconds, file: fa },
      { id: b.id, bpm: b.bpm, seconds: b.seconds, file: fb }
    )
  }

  // ── Ordering ────────────────────────────────────────────────────────────
  const replan = useCallback(
    (
      all: Map<string, PlannedTrack>,
      ids: string[],
      m: OrderMode,
      start: string | null,
      r: MixRules,
      lockOverride?: Record<string, number>,
      arcOverride?: ArcPreset
    ) => {
      // Locked tracks keep their places; the rest are planned around them
      const lk = Object.fromEntries(
        Object.entries(lockOverride ?? locks).filter(([id]) => all.has(id) && ids.includes(id))
      )
      const list = ids.map((id) => all.get(id)).filter((t): t is PlannedTrack => Boolean(t) && !(t!.id in lk))
      const next = applyLocks(planSet(list, m, start && !(start in lk) ? start : null, r, 600, arcOverride ?? arc), lk)
      setOrder(next)
      setCustom(false)
    },
    [locks, arc]
  )

  const orderedTracks = useMemo(() => {
    const seen = new Set<string>()
    const out: PlannedTrack[] = []
    for (const id of order) {
      const t = tracks.get(id)
      if (t && !seen.has(id)) {
        out.push(t)
        seen.add(id)
      }
    }
    // Tracks analysed since the last plan go at the end until the next plan
    for (const id of addedOrder) {
      const t = tracks.get(id)
      if (t && !seen.has(id)) out.push(t)
    }
    return out
  }, [order, addedOrder, tracks])

  // Transition into each track (null for the opener), shared by rows and summary
  const transitions = useMemo(
    () => orderedTracks.map((t, i) => (i > 0 ? describeTransition(orderedTracks[i - 1], t, rules) : null)),
    [orderedTracks, rules]
  )
  // Energy 1-10, ranked across every track in the set
  const scores = useMemo(() => energyScores(orderedTracks), [orderedTracks])
  const measuredScores = useMemo(() => energyScores(orderedTracks, false), [orderedTracks])
  // Where each track sits on the energy scale for the arc chart (tempo rank without a reading)
  const levels = useMemo(() => arcLevels(orderedTracks), [orderedTracks])
  const arcActive = mode === "arc" && !custom
  /** The arc preset to report with analytics events, while an arc orders the set */
  const arcParam = arcActive ? arc : undefined
  const genres = useMemo(
    () => [...new Set(orderedTracks.map((t) => t.genre).filter((g): g is string => Boolean(g)))].sort(),
    [orderedTracks]
  )
  const summary = useMemo(() => {
    const counts = { great: 0, good: 0, ok: 0, rough: 0 }
    for (const tr of transitions) if (tr) counts[tr.quality]++
    return { counts, seconds: orderedTracks.reduce((s, t) => s + t.seconds, 0) }
  }, [transitions, orderedTracks])
  const starts = useMemo(() => startTimes(orderedTracks), [orderedTracks])
  // With a target length, tracks that start after it don't make the set
  const cutoff = lengthMin * 60
  const fitCount = useMemo(
    () => (cutoff > 0 ? starts.filter((s) => s < cutoff).length : starts.length),
    [starts, cutoff]
  )
  const openerOptions = useMemo(() => {
    const collator = new Intl.Collator()
    return orderedTracks
      .map((t) => ({ t, sortKey: t.artist + t.title }))
      .sort((a, b) => collator.compare(a.sortKey, b.sortKey))
      .map(({ t }) => t)
  }, [orderedTracks])
  const exportTracks = useMemo(() => orderedTracks.slice(0, fitCount), [orderedTracks, fitCount])

  // ── Queue runner ────────────────────────────────────────────────────────
  // Plain function on purpose: it only touches refs and state setters, and
  // calls itself when a job finishes to start the next one
  function pump() {
    const pool = (poolRef.current ??= new AnalysisPool(lanes))
    while (runningRef.current < pool.size && queueRef.current.length > 0 && !cancelRef.current) {
      const job = queueRef.current.shift()!
      const lane = runningRef.current
      runningRef.current++
      setCurrent((c) => [...c, job.name])
      const started = performance.now()
      void (async () => {
        try {
          const tagsPromise = /\.mp3$/i.test(job.file.name) ? readId3(job.file) : Promise.resolve({})
          const [result, tags] = await Promise.all([pool.analyse(lane, job.id, job.file), tagsPromise])
          const fromName = parseFileName(job.file.name)
          const track: PlannedTrack = {
            id: job.id,
            fileName: job.file.name,
            path: filePath(job.file),
            artist: (tags as { artist?: string }).artist || fromName.artist,
            title: (tags as { title?: string }).title || fromName.title,
            camelot: result.camelot,
            musicalName: result.musicalName,
            keyConfidence: result.keyConfidence,
            bpm: result.bpm,
            alternativeBpm: result.alternativeBpm,
            seconds: result.seconds,
            ...(result.energyRaw !== null && { energyRaw: result.energyRaw }),
            ...((tags as { genre?: string }).genre && { genre: (tags as { genre?: string }).genre }),
          }
          setTracks((prev) => new Map(prev).set(job.id, track))
          setFiles((prev) => new Map(prev).set(job.id, job.file))
          batchRef.current.done++
          const ms = performance.now() - started
          setMsPerTrack((prev) => (prev ? prev * 0.7 + ms * 0.3 : ms))
        } catch (err) {
          if (err instanceof Error && err.message === "cancelled") return
          const message = err instanceof Error ? err.message : "Analysis failed."
          const reason = err instanceof AnalysisError ? err.reason : "analysis_failed"
          setFailures((f) => [...f, { id: job.id, name: job.file.name, message, file: job.file }])
          setAddedOrder((ids) => ids.filter((id) => id !== job.id))
          batchRef.current.failed++
          analytics.setPlannerTrackFailed(reason, job.file.name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? "unknown")
        } finally {
          runningRef.current--
          setCurrent((c) => {
            const i = c.indexOf(job.name)
            return i === -1 ? c : [...c.slice(0, i), ...c.slice(i + 1)]
          })
          setDoneCount((d) => d + 1)
          pump()
        }
      })()
    }
  }

  // When a batch finishes, plan the set (unless the user has hand-ordered it)
  const finishedBatch = queueSize > 0 && doneCount >= queueSize && current.length === 0
  const lastFinishRef = useRef(0)
  useEffect(() => {
    if (!finishedBatch || lastFinishRef.current === queueSize) return
    // Planning is synchronous and cheap; run it after this commit
    const timer = setTimeout(() => {
      if (lastFinishRef.current === queueSize) return
      lastFinishRef.current = queueSize
      const b = batchRef.current
      analytics.setPlannerAnalysisDone(b.done, b.failed, Math.round((performance.now() - b.t0) / 1000))
      if (!custom) replan(tracks, addedOrder, mode, startId, rules)
    }, 0)
    return () => clearTimeout(timer)
  }, [finishedBatch, queueSize, custom, replan, tracks, addedOrder, mode, startId, rules])

  function addFiles(files: File[], source: "drop" | "files" | "folder") {
    {
      setNotice(null)
      const audio = files.filter(isAudioFile)
      const skippedOther = files.length - audio.length
      const known = new Set([...addedOrder, ...queueRef.current.map((j) => j.id)])
      const fresh: Job[] = []
      const reconnected = new Map<string, File>()
      // Tracks without audio, by name and size: a copied file gets a new date
      const silent = new Map<string, string>()
      for (const id of addedOrder) if (!loadedFiles.has(id)) silent.set(id.slice(0, id.lastIndexOf("|")), id)
      let dupes = 0
      for (const f of audio) {
        const id = fileId(f)
        const match = silent.get(`${f.name}|${f.size}`)
        if (match && tracks.has(match)) {
          reconnected.set(match, f)
          silent.delete(`${f.name}|${f.size}`)
          continue
        }
        if (known.has(id)) {
          dupes++
          continue
        }
        known.add(id)
        fresh.push({ id, file: f, name: f.name })
      }
      const room = MAX_TRACKS - known.size + fresh.length
      const accepted = fresh.slice(0, Math.max(0, room))
      const overLimit = fresh.length - accepted.length

      const notes: string[] = []
      if (fresh.length === 0 && audio.length === 0)
        notes.push("No audio files found. The planner reads MP3, WAV, FLAC, AAC, OGG, M4A and AIFF.")
      if (skippedOther > 0 && audio.length > 0)
        notes.push(`Skipped ${skippedOther} non-audio file${skippedOther === 1 ? "" : "s"}.`)
      if (reconnected.size > 0) {
        setFiles((prev) => new Map([...prev, ...reconnected]))
        notes.push(`${reconnected.size} track${reconnected.size === 1 ? " is" : "s are"} ready to play again.`)
      }
      if (dupes > 0) notes.push(`${dupes} track${dupes === 1 ? " was" : "s were"} already in the set.`)
      if (overLimit > 0) notes.push(`A set can hold ${MAX_TRACKS} tracks, so ${overLimit} were left out.`)
      if (notes.length) setNotice(notes.join(" "))
      if (accepted.length === 0) return

      if (!trackedUseRef.current) {
        trackedUseRef.current = true
        analytics.toolUsed("set_planner")
      }
      analytics.setPlannerFilesAdded(accepted.length, source)

      cancelRef.current = false
      if (doneCount >= queueSize) {
        // New batch
        batchRef.current = { started: accepted.length, done: 0, failed: 0, t0: performance.now() }
        setQueueSize(accepted.length)
        setDoneCount(0)
      } else {
        batchRef.current.started += accepted.length
        setQueueSize((q) => q + accepted.length)
      }
      // A file that failed before and is added again gets a fresh attempt
      const acceptedIds = new Set(accepted.map((j) => j.id))
      setFailures((f) => f.filter((x) => !acceptedIds.has(x.id)))
      setAddedOrder((ids) => [...ids, ...accepted.map((j) => j.id)])
      queueRef.current.push(...accepted)
      pump()
    }
  }

  const cancel = () => {
    cancelRef.current = true
    const dropped = queueRef.current.map((j) => j.id)
    queueRef.current = []
    setAddedOrder((ids) => ids.filter((id) => !dropped.includes(id)))
    setQueueSize((q) => q - dropped.length)
  }

  const retryFailures = () => {
    const files = failures.map((f) => f.file).filter((f): f is File => Boolean(f))
    setFailures([])
    addFiles(files, "files")
  }

  const clearAll = () => {
    if (busy) cancel()
    setPlayer.stop()
    setFiles(new Map())
    setTracks(new Map())
    setAddedOrder([])
    setOrder([])
    setFailures([])
    setStartId(null)
    setCustom(false)
    setLocks({})
    setNotice(null)
    setEditingId(null)
    setQueueSize(0)
    setDoneCount(0)
    lastFinishRef.current = 0
  }

  // ── Manual editing ──────────────────────────────────────────────────────
  /** Save a hand-made order; locked tracks are re-pinned where they now sit */
  const commitOrder = (ids: string[], how: "manual" | "drag" | "suggestion") => {
    setOrder(ids)
    setLocks((lk) => {
      const next: Record<string, number> = {}
      for (const id of Object.keys(lk)) if (ids.includes(id)) next[id] = ids.indexOf(id)
      return next
    })
    if (!custom) analytics.setPlannerReordered(how)
    setCustom(true)
  }

  const moveTo = (from: number, to: number, how: "manual" | "drag" | "suggestion" = "manual") => {
    const ids = orderedTracks.map((t) => t.id)
    if (from === to || to < 0 || to >= ids.length) return
    const [id] = ids.splice(from, 1)
    ids.splice(to, 0, id)
    commitOrder(ids, how)
  }

  const move = (index: number, delta: number) => moveTo(index, index + delta)

  const unlock = (id: string) =>
    setLocks((lk) => {
      if (!(id in lk)) return lk
      const next = { ...lk }
      delete next[id]
      return next
    })

  const toggleLock = (id: string, index: number) => {
    if (id in locks) return unlock(id)
    // A track locked at #1 is the opener, so the "Open with" choice gives way
    if (index === 0 && startId !== id) setStartId(null)
    setLocks((lk) => ({ ...lk, [id]: index }))
  }

  const toggleEditor = (id: string) => setEditingId((cur) => (cur === id ? null : id))

  /** Move `id` to play straight after the track at `index` */
  const placeNext = (id: string, index: number) => {
    const from = orderedTracks.findIndex((t) => t.id === id)
    moveTo(from, from < index ? index : index + 1, "suggestion")
  }

  // ── Drag to reorder (pointer events, so touch works too) ────────────────
  const onGripDown = (e: React.PointerEvent, index: number) => {
    if (e.button !== 0 || busy) return
    e.preventDefault()
    // Collapse an open editor first so the rows are measured where they end up
    if (editingId) flushSync(() => setEditingId(null))
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])
    const mids = rows.map((r) => {
      const b = r.getBoundingClientRect()
      return b.top + window.scrollY + b.height / 2
    })
    dragRef.current = { from: index, to: index, startY: e.clientY + window.scrollY, mids, el: rows[index] ?? null }
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ from: index, to: index })
  }

  const onGripMove = (e: React.PointerEvent) => {
    const d = dragRef.current
    if (!d) return
    // Scroll when dragging near the top or bottom edge of the window
    if (e.clientY < 70) window.scrollBy(0, -12)
    else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 12)
    const y = e.clientY + window.scrollY
    let to = d.mids.filter((m) => m < y).length
    if (to > d.from) to -= 1
    if (d.el) d.el.style.transform = `translateY(${y - d.startY}px)`
    to = Math.max(0, Math.min(to, d.mids.length - 1))
    if (to !== d.to) {
      d.to = to
      setDrag({ from: d.from, to })
    }
  }

  const onGripUp = () => {
    // Read the ref: the last move may not have re-rendered yet
    const d = dragRef.current
    dragRef.current = null
    if (d?.el) d.el.style.transform = ""
    setDrag(null)
    if (d && d.to !== d.from) moveTo(d.from, d.to, "drag")
  }

  const onGripKey = (e: React.KeyboardEvent, index: number) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault()
      move(index, e.key === "ArrowUp" ? -1 : 1)
    }
  }

  const remove = (id: string) => {
    const p = setPlayer.getState()
    if (p.trackId === id || p.nextId === id) setPlayer.stop()
    // Tracks below move up one, so their locks follow
    const removedAt = orderedTracks.findIndex((t) => t.id === id)
    setLocks((lk) => {
      const next: Record<string, number> = {}
      for (const [k, v] of Object.entries(lk)) if (k !== id) next[k] = v > removedAt ? v - 1 : v
      return next
    })
    setFiles((prev) => {
      const next = new Map(prev)
      next.delete(id)
      return next
    })
    setTracks((prev) => {
      const next = new Map(prev)
      next.delete(id)
      return next
    })
    setAddedOrder((ids) => ids.filter((x) => x !== id))
    setOrder((ids) => ids.filter((x) => x !== id))
    if (startId === id) setStartId(null)
    if (editingId === id) setEditingId(null)
  }

  const changeMode = (m: OrderMode) => {
    setMode(m)
    analytics.setPlannerReordered(m, m === "arc" ? arc : undefined)
    replan(tracks, addedOrder, m, startId, rules)
  }

  const changeArc = (p: ArcPreset) => {
    setArc(p)
    setMode("arc")
    analytics.setPlannerReordered("arc", p)
    replan(tracks, addedOrder, "arc", startId, rules, undefined, p)
  }

  const changeStart = (id: string) => {
    const s = id || null
    setStartId(s)
    // The chosen opener wins over any lock on position #1 or on itself
    const lk = s ? Object.fromEntries(Object.entries(locks).filter(([k, v]) => k !== s && v !== 0)) : locks
    if (s) setLocks(lk)
    replan(tracks, addedOrder, mode, s, rules, lk)
  }

  const changeNotation = (n: KeyNotation) => {
    setPrefs((p) => ({ ...p, notation: n }))
    analytics.setPlannerSetting("notation", n, arcParam)
  }

  const changeRules = (patch: Partial<MixRules>) => {
    const r = { ...rules, ...patch }
    setPrefs((p) => ({ ...p, rules: r }))
    const [setting, value] = Object.entries(patch)[0]
    analytics.setPlannerSetting(setting, value, arcParam)
    // A hand-made order stays put; only the transition verdicts change
    if (!custom) replan(tracks, addedOrder, mode, startId, r)
  }

  // ── Correcting key and tempo ────────────────────────────────────────────
  const replaceTrack = (next: PlannedTrack, field: "key" | "bpm" | "energy" | "genre" | "reset") => {
    analytics.setPlannerTrackEdited(field)
    if (busy) {
      // Results are still arriving: update in place and re-plan when the batch ends
      setTracks((prev) => new Map(prev).set(next.id, next))
      return
    }
    const all = new Map(tracks).set(next.id, next)
    setTracks(all)
    if (!custom) replan(all, addedOrder, mode, startId, rules)
  }

  /** Apply a correction, remembering what the analysis found the first time */
  const correctTrack = (t: PlannedTrack, patch: Partial<PlannedTrack>, field: "key" | "bpm" | "energy" | "genre") => {
    const { camelot, musicalName, keyConfidence, bpm, alternativeBpm, energy, genre } = t
    const detected = t.detected ?? { camelot, musicalName, keyConfidence, bpm, alternativeBpm, energy, genre }
    replaceTrack({ ...t, ...patch, detected }, field)
  }

  const setKey = (t: PlannedTrack, camelot: string) =>
    correctTrack(t, { camelot, musicalName: getCamelotKey(camelot)?.musical ?? camelot, keyConfidence: 100 }, "key")

  const setBpm = (t: PlannedTrack, bpm: number) => correctTrack(t, { bpm, alternativeBpm: alternativeBpmFor(bpm) }, "bpm")

  const setEnergy = (t: PlannedTrack, energy: number) => correctTrack(t, { energy }, "energy")

  const setGenre = (t: PlannedTrack, genre: string) => correctTrack(t, { genre: genre || undefined }, "genre")

  const resetTrack = (t: PlannedTrack) => {
    if (!t.detected) return
    const { detected, ...rest } = t
    replaceTrack({ ...rest, ...detected }, "reset")
  }

  // ── Export ──────────────────────────────────────────────────────────────
  const stamp = () => new Date().toISOString().slice(0, 10)
  const exportCsv = () => {
    download(`dj-set-${stamp()}.csv`, toCsv(exportTracks, rules, scores), "text/csv;charset=utf-8")
    analytics.setPlannerExported("csv", exportTracks.length)
  }
  const exportM3u = () => {
    download(`dj-set-${stamp()}.m3u8`, toM3u(exportTracks), "audio/x-mpegurl;charset=utf-8")
    analytics.setPlannerExported("m3u", exportTracks.length)
  }
  const exportXml = (folder: string) => {
    const xml = toRekordboxXml(exportTracks, folder, `TuneTapper set ${stamp()}`)
    download(`dj-set-${stamp()}-rekordbox.xml`, xml, "application/xml;charset=utf-8")
    analytics.setPlannerExported("rekordbox_xml", exportTracks.length)
    setXmlOpen(false)
  }
  const copyList = async () => {
    try {
      await navigator.clipboard.writeText(toTracklist(exportTracks, notation, scores))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
      analytics.setPlannerExported("clipboard", exportTracks.length)
    } catch {
      setNotice("Couldn't copy to the clipboard in this browser. Use the CSV export instead.")
    }
  }

  // ── Drop handling ───────────────────────────────────────────────────────
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const files = await filesFromDrop(e.dataTransfer)
    addFiles(files, "drop")
  }

  const onPick = (e: React.ChangeEvent<HTMLInputElement>, source: "files" | "folder") => {
    const files = Array.from(e.target.files || [])
    e.target.value = ""
    addFiles(files, source)
  }

  const hasTracks = orderedTracks.length > 0
  const missingAudio = useMemo(
    () => orderedTracks.filter((t) => !loadedFiles.has(t.id)).length,
    [orderedTracks, loadedFiles]
  )
  const remaining = Math.max(0, queueSize - doneCount)
  const etaSeconds = msPerTrack ? Math.round((remaining * msPerTrack) / lanes / 1000) : 0
  const showDropzone = !hasTracks && !busy

  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault()
      setDragging(true)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node)) return
      setDragging(false)
    },
    onDrop,
  }

  return (
    <div {...dropHandlers} className="relative">
      <input
        ref={filesRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.wav,.flac,.aac,.ogg,.m4a,.aiff,.aif,.opus"
        className="hidden"
        onChange={(e) => onPick(e, "files")}
      />
      <input
        ref={folderRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => onPick(e, "folder")}
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
      />

      {/* Full-card overlay while dragging over a set that already has tracks */}
      {dragging && !showDropzone && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-[var(--primary)] bg-[var(--background)]/85">
          <p className="text-lg font-semibold">Drop to add tracks to the set</p>
        </div>
      )}

      {showDropzone ? (
        <Card className="mb-6">
          <CardContent className="pt-6">
            <div
              role="button"
              tabIndex={0}
              onClick={() => filesRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  filesRef.current?.click()
                }
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center gap-4 rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors sm:py-16",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
                dragging
                  ? "border-[var(--primary)] bg-[var(--primary)]/5"
                  : "border-[var(--border)] hover:border-[var(--primary)] hover:bg-[var(--muted)]/40"
              )}
            >
              <div className="rounded-full bg-[var(--muted)] p-4">
                <ListMusic className="h-8 w-8 text-[var(--muted-foreground)]" />
              </div>
              <div>
                <p className="text-lg font-semibold">
                  {dragging ? "Drop your tracks here" : (
                    <>
                      <span className="hidden sm:inline">Drop a folder or a stack of tracks</span>
                      <span className="sm:hidden">Pick the tracks for your set</span>
                    </>
                  )}
                </p>
                <p className="mt-1 text-sm text-[var(--muted-foreground)]">
                  MP3 · WAV · FLAC · AAC · OGG · M4A · AIFF, up to {MAX_TRACKS} tracks
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-3">
                <Button
                  onClick={(e) => {
                    e.stopPropagation()
                    filesRef.current?.click()
                  }}
                >
                  <Upload className="mr-2 h-4 w-4" /> Choose tracks
                </Button>
                <Button
                  variant="outline"
                  className="hidden sm:inline-flex"
                  onClick={(e) => {
                    e.stopPropagation()
                    folderRef.current?.click()
                  }}
                >
                  <FolderOpen className="mr-2 h-4 w-4" /> Choose a folder
                </Button>
              </div>
            </div>
            <p className="mt-4 text-center text-xs text-[var(--muted-foreground)]">
              Tracks are analysed on your device. Nothing is uploaded.
            </p>
            {notice && <Notice text={notice} onClose={() => setNotice(null)} />}
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Progress */}
          {busy && (
            <Card className="mb-4" aria-live="polite">
              <CardContent className="pt-5 pb-5">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      Analysing {Math.min(doneCount + 1, queueSize)} of {queueSize}
                      {etaSeconds > 5 && (
                        <span className="font-normal text-[var(--muted-foreground)]">
                          {" "}
                          · about {etaSeconds >= 90 ? `${Math.round(etaSeconds / 60)} min` : `${etaSeconds} s`} left
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 truncate text-sm text-[var(--muted-foreground)]">
                      <Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      {current[0] ?? "Starting…"}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={cancel}>
                    <Square className="mr-1.5 h-3.5 w-3.5" /> Stop
                  </Button>
                </div>
                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[var(--muted)]">
                  <div
                    className="h-full rounded-full bg-[var(--primary)] transition-all duration-300"
                    style={{ width: `${queueSize ? Math.round((doneCount / queueSize) * 100) : 0}%` }}
                  />
                </div>
              </CardContent>
            </Card>
          )}

          {notice && <Notice text={notice} onClose={() => setNotice(null)} className="mb-4" />}

          {failures.length > 0 && (
            <Card className="mb-4 border-red-500/30">
              <CardContent className="pt-5 pb-5">
                <div className="flex items-center justify-between gap-3">
                  <p className="flex items-center gap-2 font-semibold text-red-700 dark:text-red-400">
                    <AlertCircle className="h-4 w-4" />
                    {failures.length} track{failures.length === 1 ? "" : "s"} couldn&apos;t be analysed
                  </p>
                  <div className="flex gap-2">
                    {failures.some((f) => f.file) && (
                      <Button variant="ghost" size="sm" onClick={retryFailures} disabled={busy}>
                        <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Retry
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setFailures([])} aria-label="Dismiss">
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <ul className="mt-2 space-y-1 text-sm">
                  {failures.slice(0, 8).map((f) => (
                    <li key={f.id} className="flex gap-2">
                      <span className="truncate font-medium">{f.name}</span>
                      <span className="shrink-0 text-[var(--muted-foreground)]">{f.message}</span>
                    </li>
                  ))}
                  {failures.length > 8 && (
                    <li className="text-[var(--muted-foreground)]">and {failures.length - 8} more</li>
                  )}
                </ul>
              </CardContent>
            </Card>
          )}

          {hasTracks && (
            <Card className="mb-6">
              <CardContent className="px-3 pt-5 sm:px-6">
                {/* Controls */}
                <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                  <Segmented
                    label="Order"
                    value={custom ? null : mode}
                    options={MODES}
                    onChange={changeMode}
                    disabled={busy}
                    hint={custom ? "Your own order. Pick a mode to sort again." : undefined}
                    className="w-full sm:inline-grid sm:w-auto"
                  />
                  {mode === "arc" && (
                    <Segmented
                      label="Arc"
                      value={custom ? null : arc}
                      options={ARC_PRESETS.map((p) => ({ value: p, label: ARC_INFO[p].label, hint: ARC_INFO[p].hint }))}
                      onChange={changeArc}
                      disabled={busy}
                      className="w-full sm:inline-grid sm:w-auto"
                    />
                  )}
                  <div className="flex items-end gap-2">
                  <label className="flex-1 space-y-1.5 lg:w-64 lg:flex-none">
                    <span className="block text-sm font-medium">Open with</span>
                    <select
                      value={startId ?? ""}
                      disabled={busy || mode === "added"}
                      onChange={(e) => changeStart(e.target.value)}
                      className="h-9 w-full rounded-md border border-[var(--input)] bg-[var(--background)] px-2 text-sm disabled:opacity-60"
                    >
                      <option value="">Let the planner choose</option>
                      {openerOptions.map((t) => (
                          <option key={t.id} value={t.id}>
                            {formatKey(t.camelot, notation)} · {t.bpm || "–"} · {t.artist ? `${t.artist} - ` : ""}
                            {t.title}
                          </option>
                        ))}
                    </select>
                  </label>
                  <Button
                    variant={showSettings ? "secondary" : "outline"}
                    size="sm"
                    className="h-9"
                    aria-expanded={showSettings}
                    aria-controls="set-planner-settings"
                    onClick={() => setShowSettings((v) => !v)}
                  >
                    <SlidersHorizontal className="h-4 w-4 sm:mr-2" />
                    <span className="sr-only sm:not-sr-only">Settings</span>
                  </Button>
                  </div>
                </div>

                {showSettings && (
                  <div
                    id="set-planner-settings"
                    className="mt-4 grid gap-4 rounded-lg border border-[var(--border)] bg-[var(--muted)]/30 p-3 sm:grid-cols-3 sm:p-4"
                  >
                    <Segmented compact label="Key display" value={notation} options={NOTATIONS} onChange={changeNotation} />
                    <Segmented compact label="Mixing rules" value={rules.style} options={STYLES} onChange={(v) => changeRules({ style: v })} />
                    <Segmented
                      compact
                      label="Tempo tolerance"
                      value={rules.tempoTolerance}
                      options={TOLERANCES}
                      onChange={(v) => changeRules({ tempoTolerance: v })}
                    />
                  </div>
                )}

                {/* Summary */}
                <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-[var(--border)] py-3 text-sm">
                  <span>
                    <strong>{orderedTracks.length}</strong> tracks · <strong>{formatDuration(summary.seconds)}</strong>
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[var(--muted-foreground)]">
                    <span className="sr-only">Set length</span>
                    <select
                      value={lengthMin}
                      onChange={(e) => {
                        setLengthMin(Number(e.target.value))
                        analytics.setPlannerSetting("length", Number(e.target.value), arcParam)
                      }}
                      className="h-7 rounded-md border border-[var(--input)] bg-[var(--background)] px-1.5 text-sm text-[var(--foreground)]"
                    >
                      {SET_LENGTHS.map((l) => (
                        <option key={l.value} value={l.value}>
                          {l.value ? `Fit to ${l.label}` : l.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {(["great", "good", "ok", "rough"] as const).map((q) =>
                    summary.counts[q] > 0 ? (
                      <span key={q} className="inline-flex items-center gap-1.5">
                        <span className={cn("h-2 w-2 rounded-full", QUALITY_STYLES[q].dot)} aria-hidden="true" />
                        {summary.counts[q]} {QUALITY_WORDS[q].toLowerCase()}
                      </span>
                    ) : null
                  )}
                </div>

                {arcActive ? (
                  <EnergyArcChart
                    tracks={orderedTracks}
                    starts={starts}
                    total={summary.seconds}
                    cutoff={cutoff}
                    scores={scores}
                    levels={levels}
                    arc={arc}
                  />
                ) : (
                  <SetChart tracks={orderedTracks} starts={starts} total={summary.seconds} cutoff={cutoff} notation={notation} />
                )}

                {scores.size > 0 && (
                  <p className="mt-3 text-xs text-[var(--muted-foreground)]">
                    <span className="font-medium text-[var(--foreground)]">Energy</span> (the number after the BPM): 1-10,
                    relative to the tracks you loaded: loudness, drum density, bass and brightness. Click it to change it if it
                    feels wrong.
                    {scores.size < orderedTracks.length &&
                      ` ${orderedTracks.length - scores.size} track${orderedTracks.length - scores.size === 1 ? " was" : "s were"} added before energy was measured and show –.`}
                  </p>
                )}

                {missingAudio > 0 && !busy && (
                  <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted-foreground)]">
                    <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                    {missingAudio === orderedTracks.length
                      ? "To listen, add the same files again."
                      : `${missingAudio} track${missingAudio === 1 ? "" : "s"} can't play until you add the file again.`}{" "}
                    They&apos;re matched by file name and size, and not re-analysed.
                    <button
                      type="button"
                      onClick={() => filesRef.current?.click()}
                      className="font-medium text-[var(--foreground)] underline underline-offset-2"
                    >
                      Add files
                    </button>
                  </p>
                )}

                {/* Track list */}
                <ol className="mt-3" aria-label="Set order" ref={listRef}>
                  {orderedTracks.map((t, i) => (
                    <li
                      key={t.id}
                      className={cn(
                        "relative",
                        cutoff > 0 && i >= fitCount && "[&>:not([data-divider])]:opacity-50",
                        drag?.from === i && "z-10"
                      )}
                    >
                      {cutoff > 0 && i === fitCount && (
                        <div data-divider className="my-2 flex items-center gap-3 text-xs font-medium text-[var(--muted-foreground)]">
                          <span className="h-px flex-1 bg-[var(--border)]" />
                          {formatDuration(cutoff)} set ends here · {orderedTracks.length - fitCount} track
                          {orderedTracks.length - fitCount === 1 ? "" : "s"} left out of exports
                          <span className="h-px flex-1 bg-[var(--border)]" />
                        </div>
                      )}
                      {drag && drag.to === i && drag.to < drag.from && (
                        <div className="absolute inset-x-0 top-0 z-20 h-0.5 rounded bg-[var(--primary)]" aria-hidden="true" />
                      )}
                      {drag && drag.to === i && drag.to > drag.from && (
                        <div className="absolute inset-x-0 bottom-0 z-20 h-0.5 rounded bg-[var(--primary)]" aria-hidden="true" />
                      )}
                      {i > 0 && (
                        <TransitionLine t={transitions[i]!}>
                          <MixButton
                            fromId={orderedTracks[i - 1].id}
                            toId={t.id}
                            available={loadedFiles.has(orderedTracks[i - 1].id) && loadedFiles.has(t.id)}
                            onPreview={() => previewMix(orderedTracks[i - 1], t)}
                          />
                        </TransitionLine>
                      )}
                      <div
                        data-row
                        className={cn(
                          "group flex items-center gap-2 rounded-lg py-1.5 hover:bg-[var(--muted)]/40 sm:gap-3 sm:px-2",
                          drag?.from === i && "bg-[var(--background)] shadow-lg ring-1 ring-[var(--border)]"
                        )}
                      >
                        <button
                          type="button"
                          onPointerDown={(e) => onGripDown(e, i)}
                          onPointerMove={onGripMove}
                          onPointerUp={onGripUp}
                          onPointerCancel={onGripUp}
                          onKeyDown={(e) => onGripKey(e, i)}
                          aria-label={`Reorder ${t.title}: drag, or use the arrow keys`}
                          title="Drag to reorder"
                          className="-mx-1 flex h-8 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-[var(--muted-foreground)]/60 hover:text-[var(--foreground)] active:cursor-grabbing"
                        >
                          <GripVertical className="h-4 w-4" />
                        </button>
                        <span className="hidden w-6 shrink-0 items-center justify-end text-sm tabular-nums text-[var(--muted-foreground)] sm:flex">
                          {t.id in locks ? (
                            <LockBadge onClick={() => toggleLock(t.id, i)} title={`Locked at #${i + 1}. Click to unlock`} />
                          ) : (
                            i + 1
                          )}
                        </span>
                        <PlayButton track={t} file={loadedFiles.get(t.id)} onPlay={() => playTrack(t)} />
                        <KeyPill
                          track={t}
                          notation={notation}
                          open={editingId === t.id}
                          onClick={() => toggleEditor(t.id)}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium" title={t.path}>
                            {t.title}
                          </p>
                          <p className="truncate text-xs text-[var(--muted-foreground)]">
                            <span className="tabular-nums" title="Starts at, playing each track in full">
                              {formatDuration(starts[i])}
                            </span>
                            {" · "}
                            {t.artist || t.fileName}
                            {t.genre && <span className="hidden sm:inline"> · {t.genre}</span>}
                            {t.id in locks && <span className="sm:hidden"> · locked</span>}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleEditor(t.id)}
                          className="w-11 shrink-0 rounded-md text-right font-mono text-sm tabular-nums hover:bg-[var(--muted)] sm:w-14 sm:px-1"
                          aria-label={`Tempo ${t.bpm || "unknown"} BPM. Edit key and tempo`}
                          title={t.bpm ? `or ${t.alternativeBpm} BPM · click to correct` : "No steady beat found · click to set"}
                        >
                          {t.bpm || "–"}
                        </button>
                        <EnergyCell
                          score={scores.get(t.id) ?? null}
                          title={t.title}
                          onClick={() => toggleEditor(t.id)}
                        />
                        <span className="hidden w-12 shrink-0 text-right text-sm tabular-nums text-[var(--muted-foreground)] sm:block">
                          {formatDuration(t.seconds)}
                        </span>
                        <div className="flex shrink-0 items-center">
                          <span className="hidden sm:contents">
                            <IconButton label={`Move ${t.title} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                              <ArrowUp className="h-4 w-4" />
                            </IconButton>
                            <IconButton
                              label={`Move ${t.title} down`}
                              disabled={i === orderedTracks.length - 1}
                              onClick={() => move(i, 1)}
                            >
                              <ArrowDown className="h-4 w-4" />
                            </IconButton>
                          </span>
                          <IconButton label={`Remove ${t.title}`} onClick={() => remove(t.id)}>
                            <Trash2 className="h-4 w-4" />
                          </IconButton>
                        </div>
                      </div>
                      {editingId === t.id && (
                        <TrackEditor
                          track={t}
                          notation={notation}
                          onKey={(k) => setKey(t, k)}
                          onBpm={(b) => setBpm(t, b)}
                          energy={scores.get(t.id) ?? null}
                          measuredEnergy={measuredScores.get(t.id) ?? null}
                          genres={genres}
                          onEnergy={(v) => setEnergy(t, v)}
                          onGenre={(g) => setGenre(t, g)}
                          onReset={() => resetTrack(t)}
                          onClose={() => setEditingId(null)}
                        >
                          <TrackPosition
                            track={t}
                            index={i}
                            locked={t.id in locks}
                            onLock={() => toggleLock(t.id, i)}
                            pool={orderedTracks}
                            nextId={orderedTracks[i + 1]?.id ?? null}
                            rules={rules}
                            notation={notation}
                            onPlaceNext={(id) => placeNext(id, i)}
                          />
                        </TrackEditor>
                      )}
                    </li>
                  ))}
                </ol>

                <PlayerBar tracks={tracks} />

                {/* Actions */}
                <div className="mt-5 flex flex-wrap gap-2 border-t border-[var(--border)] pt-4">
                  <Button onClick={exportCsv} disabled={busy}>
                    <Download className="mr-2 h-4 w-4" /> Export CSV
                  </Button>
                  <Button variant="outline" onClick={exportM3u} disabled={busy} title="Playlist file for rekordbox, Serato, Traktor or VirtualDJ">
                    <Download className="mr-2 h-4 w-4" /> Export M3U playlist
                  </Button>
                  <Button variant="outline" onClick={() => setXmlOpen((v) => !v)} disabled={busy} aria-expanded={xmlOpen}>
                    <Download className="mr-2 h-4 w-4" /> Export for rekordbox
                  </Button>
                  <Button variant="outline" onClick={copyList} disabled={busy}>
                    {copied ? <Check className="mr-2 h-4 w-4" /> : <ClipboardCopy className="mr-2 h-4 w-4" />}
                    {copied ? "Copied" : "Copy tracklist"}
                  </Button>
                  <Button variant="ghost" onClick={() => filesRef.current?.click()}>
                    <Plus className="mr-2 h-4 w-4" /> Add tracks
                  </Button>
                  <Button variant="ghost" onClick={clearAll} className="sm:ml-auto">
                    <Trash2 className="mr-2 h-4 w-4" /> Clear set
                  </Button>
                </div>
                {xmlOpen && (
                  <RekordboxExport
                    folder={prefs.folder ?? ""}
                    onExport={(folder) => {
                      setPrefs((p) => ({ ...p, folder }))
                      exportXml(folder)
                    }}
                    onClose={() => setXmlOpen(false)}
                  />
                )}
                {cutoff > 0 && fitCount < orderedTracks.length && (
                  <p className="mt-2 text-xs text-[var(--muted-foreground)]">
                    Exports include the {fitCount} tracks that start within {SET_LENGTHS.find((l) => l.value === lengthMin)?.label}.
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {!hasTracks && !busy && (
            <div className="mb-6 text-center">
              <Button onClick={clearAll} variant="outline">
                <RotateCcw className="mr-2 h-4 w-4" /> Start over
              </Button>
            </div>
          )}
        </>
      )}

      {hasTracks && <ToolSupportNote tool="set_planner" className="mt-0" />}
    </div>
  )
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="flex h-8 w-7 items-center justify-center rounded-md sm:w-8 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] disabled:opacity-30 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  )
}

function Notice({ text, onClose, className }: { text: string; onClose: () => void; className?: string }) {
  return (
    <div
      className={cn(
        "mt-4 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300",
        className
      )}
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="flex-1">{text}</p>
      <button type="button" onClick={onClose} aria-label="Dismiss" className="shrink-0 opacity-70 hover:opacity-100">
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}
