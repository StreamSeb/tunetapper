"use client"

import { useState } from "react"
import { Download, Lock, LockOpen, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { getCamelotKey } from "@/lib/camelot"
import {
  bestNext,
  formatDuration,
  formatKey,
  type KeyNotation,
  type MixRules,
  type PlannedTrack,
} from "@/lib/set-planner"
import { cn } from "@/lib/utils"

export const SET_LENGTHS: { value: number; label: string }[] = [
  { value: 0, label: "Full set" },
  { value: 30, label: "30 min" },
  { value: 60, label: "1 hour" },
  { value: 90, label: "1.5 hours" },
  { value: 120, label: "2 hours" },
  { value: 180, label: "3 hours" },
]

/** Wheel colour for a key, as used by the key pills */
function keyHue(camelot: string): string {
  const key = getCamelotKey(camelot)
  if (!key) return "var(--muted-foreground)"
  const hue = (key.number - 1) * 30
  return key.letter === "A" ? `hsl(${hue}, 72%, 40%)` : `hsl(${hue}, 62%, 55%)`
}

/**
 * Tempo across the set: one point per track at its start time, coloured by
 * key. The part past the chosen set length is shaded.
 */
export function SetChart({
  tracks,
  starts,
  total,
  cutoff,
  notation,
}: {
  tracks: PlannedTrack[]
  starts: number[]
  total: number
  cutoff: number
  notation: KeyNotation
}) {
  const withBpm = tracks.filter((t) => t.bpm > 0)
  if (tracks.length < 3 || withBpm.length < 2 || total <= 0) return null
  const W = 600
  const H = 96
  const PAD = { l: 34, r: 8, t: 10, b: 18 }
  const lo = Math.floor(Math.min(...withBpm.map((t) => t.bpm)) - 2)
  const hi = Math.ceil(Math.max(...withBpm.map((t) => t.bpm)) + 2)
  // Point at the middle of each track
  const x = (i: number) => PAD.l + ((starts[i] + tracks[i].seconds / 2) / total) * (W - PAD.l - PAD.r)
  const y = (bpm: number) => PAD.t + (1 - (bpm - lo) / (hi - lo)) * (H - PAD.t - PAD.b)
  const pts = tracks.map((t, i) => (t.bpm > 0 ? { x: x(i), y: y(t.bpm), t, i } : null)).filter(Boolean) as {
    x: number
    y: number
    t: PlannedTrack
    i: number
  }[]
  const cutX = cutoff > 0 && cutoff < total ? PAD.l + (cutoff / total) * (W - PAD.l - PAD.r) : null

  return (
    <figure className="mt-3">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-24 w-full overflow-visible"
        role="img"
        aria-label={`Tempo across the set, from ${withBpm[0].bpm} to ${withBpm[withBpm.length - 1].bpm} BPM`}
        preserveAspectRatio="none"
      >
        {cutX !== null && (
          <rect x={cutX} y={PAD.t - 4} width={W - PAD.r - cutX} height={H - PAD.t - PAD.b + 8} fill="var(--muted)" opacity={0.6} />
        )}
        {[lo, hi].map((v) => (
          <line key={v} x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        ))}
        <polyline
          points={pts.map((p) => `${p.x},${p.y}`).join(" ")}
          fill="none"
          stroke="var(--foreground)"
          strokeOpacity={0.35}
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {/* Dots as HTML so they stay round when the SVG stretches */}
      <div className="relative -mt-24 h-24 text-[11px] tabular-nums text-[var(--muted-foreground)]" aria-hidden="true">
        {/* Labels as HTML too, so they don't stretch with the SVG */}
        {[lo, hi].map((v) => (
          <span
            key={v}
            className="absolute -translate-y-1/2 text-right"
            style={{ top: `${(y(v) / H) * 100}%`, right: `${100 - ((PAD.l - 6) / W) * 100}%` }}
          >
            {v}
          </span>
        ))}
        <span className="absolute bottom-0 translate-y-1/3" style={{ left: `${(PAD.l / W) * 100}%` }}>
          0:00
        </span>
        <span className="absolute bottom-0 translate-y-1/3" style={{ right: `${(PAD.r / W) * 100}%` }}>
          {formatDuration(total)}
        </span>
        {pts.map((p) => (
          <span
            key={p.t.id}
            title={`${p.i + 1}. ${p.t.title} · ${formatKey(p.t.camelot, notation)} · ${p.t.bpm} BPM`}
            className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[var(--background)]"
            style={{ left: `${(p.x / W) * 100}%`, top: `${(p.y / H) * 100}%`, background: keyHue(p.t.camelot) }}
          />
        ))}
      </div>
      <figcaption className="sr-only">Each dot is a track, coloured by its key.</figcaption>
    </figure>
  )
}

/** Lock toggle and best follow-ups, shown in the track panel */
export function TrackPosition({
  track,
  index,
  locked,
  onLock,
  pool,
  nextId,
  rules,
  notation,
  onPlaceNext,
}: {
  track: PlannedTrack
  index: number
  locked: boolean
  onLock: () => void
  pool: PlannedTrack[]
  nextId: string | null
  rules: MixRules
  notation: KeyNotation
  onPlaceNext: (id: string) => void
}) {
  const suggestions = bestNext(track, pool, rules)
  const words = { great: "Smooth", good: "Good", ok: "Workable", rough: "Rough" } as const
  return (
    <div className="mt-3 grid gap-3 border-t border-[var(--border)] pt-3 sm:grid-cols-[auto_1fr] sm:gap-6">
      <div>
        <p className="text-sm font-medium">Position</p>
        <Button variant={locked ? "secondary" : "outline"} size="sm" className="mt-1.5" onClick={onLock} aria-pressed={locked}>
          {locked ? <Lock className="mr-1.5 h-3.5 w-3.5" /> : <LockOpen className="mr-1.5 h-3.5 w-3.5" />}
          {locked ? `Locked at #${index + 1}` : `Lock at #${index + 1}`}
        </Button>
        <p className="mt-1 max-w-[16rem] text-xs text-[var(--muted-foreground)]">
          {locked ? "Stays here when the set is re-sorted." : "Keep this track here when you re-sort."}
        </p>
      </div>
      {suggestions.length > 0 && (
        <div className="min-w-0">
          <p className="text-sm font-medium">Best next tracks</p>
          <ul className="mt-1.5 space-y-1">
            {suggestions.map(({ track: s, transition }) => {
              const isNext = s.id === nextId
              const pct = `${transition.bpmPercent >= 0 ? "+" : "−"}${Math.abs(transition.bpmPercent).toFixed(1)}%`
              return (
                <li key={s.id} className="flex items-center gap-2 text-sm">
                  <span
                    className="inline-flex h-6 min-w-9 shrink-0 items-center justify-center rounded px-1 text-xs font-bold text-white"
                    style={{ background: keyHue(s.camelot) }}
                  >
                    {formatKey(s.camelot, notation)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{s.title}</span>
                    <span className="block truncate text-xs text-[var(--muted-foreground)]">
                      {words[transition.quality]} · {transition.label} · {pct}
                    </span>
                  </span>
                  {isNext ? (
                    <span className="shrink-0 text-xs text-[var(--muted-foreground)]">Already next</span>
                  ) : (
                    <Button variant="ghost" size="sm" className="h-7 shrink-0 px-2" onClick={() => onPlaceNext(s.id)}>
                      Play next
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}

/** Folder field and download for the rekordbox XML export */
export function RekordboxExport({
  folder,
  onExport,
  onClose,
}: {
  folder: string
  /** Called with the folder the user confirmed */
  onExport: (folder: string) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(folder)
  const ok = value.trim().length > 1
  return (
    <div className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--muted)]/30 p-3 sm:p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium">Export for rekordbox</p>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)]">
          <X className="h-4 w-4" />
        </button>
      </div>
      <p className="mt-1 text-xs text-[var(--muted-foreground)]">
        The XML carries each track&apos;s key and BPM, including your corrections. Browsers can&apos;t see where files live, so
        paste the folder you added the tracks from.
      </p>
      <form
        className="mt-3 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault()
          if (!ok) return
          onExport(value.trim())
        }}
      >
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="/Users/you/Music/Friday set"
          aria-label="Folder the tracks are in"
          spellCheck={false}
          className="h-9 min-w-0 flex-1 rounded-md border border-[var(--input)] bg-[var(--background)] px-2 font-mono text-sm"
        />
        <Button type="submit" disabled={!ok}>
          <Download className="mr-2 h-4 w-4" /> Download XML
        </Button>
      </form>
      <p className="mt-2 text-xs text-[var(--muted-foreground)]">
        On Windows it looks like <span className="font-mono">C:\Music\Friday set</span>. In rekordbox: Preferences → Advanced → Database → rekordbox xml, choose the file, then find the playlist under
        &ldquo;rekordbox xml&rdquo; in the tree.
      </p>
    </div>
  )
}

/** Small lock badge next to the track number */
export function LockBadge({ onClick, title }: { onClick: () => void; title: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={cn("flex h-5 w-5 items-center justify-center rounded text-[var(--primary)] hover:bg-[var(--muted)]")}
    >
      <Lock className="h-3.5 w-3.5" />
    </button>
  )
}
