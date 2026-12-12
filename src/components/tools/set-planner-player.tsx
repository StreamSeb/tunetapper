"use client"

import { useSyncExternalStore } from "react"
import { Headphones, Loader2, Pause, Play, X } from "lucide-react"
import { formatDuration, type PlannedTrack } from "@/lib/set-planner"
import { setPlayer, type PlayerState } from "@/lib/set-planner-player"
import { cn } from "@/lib/utils"

const SERVER_STATE: PlayerState = {
  mode: "idle",
  trackId: null,
  nextId: null,
  playing: false,
  loading: false,
  error: null,
  tempoRatio: 1,
}
const SERVER_PROGRESS = { position: 0, duration: 0 }

export function usePlayerState() {
  return useSyncExternalStore(setPlayer.subscribe, setPlayer.getState, () => SERVER_STATE)
}

function usePlayerProgress() {
  return useSyncExternalStore(setPlayer.subscribeProgress, setPlayer.getProgress, () => SERVER_PROGRESS)
}

/** Round play/pause button at the start of a track row */
export function PlayButton({
  track,
  file,
  state,
  onPlay,
}: {
  track: PlannedTrack
  file: File | undefined
  state: PlayerState
  onPlay: () => void
}) {
  const active = state.mode === "track" && state.trackId === track.id
  const playing = active && state.playing
  const label = !file
    ? `Add ${track.fileName} again to play it`
    : playing
      ? `Pause ${track.title}`
      : `Play ${track.title}`
  return (
    <button
      type="button"
      onClick={onPlay}
      disabled={!file}
      aria-label={label}
      title={label}
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
        "disabled:cursor-not-allowed disabled:opacity-30",
        active
          ? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]"
          : "border-[var(--border)] text-[var(--muted-foreground)] enabled:hover:border-[var(--primary)] enabled:hover:text-[var(--foreground)]"
      )}
    >
      {active && state.loading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : playing ? (
        <Pause className="h-3.5 w-3.5" fill="currentColor" />
      ) : (
        <Play className="ml-0.5 h-3.5 w-3.5" fill="currentColor" />
      )}
    </button>
  )
}

/** "Preview mix" control on a transition line */
export function MixButton({
  fromId,
  toId,
  available,
  state,
  onPreview,
}: {
  fromId: string
  toId: string
  available: boolean
  state: PlayerState
  onPreview: () => void
}) {
  const active = state.mode === "mix" && state.trackId === fromId && state.nextId === toId
  if (!available) return null
  return (
    <button
      type="button"
      onClick={onPreview}
      title="Hear the end of this track fade into the next, tempo-matched"
      aria-label={active && state.playing ? "Pause mix preview" : "Preview mix"}
      className={cn(
        "ml-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
        active
          ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
          : "text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
      )}
    >
      {active && state.loading ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : active && state.playing ? (
        <Pause className="h-3 w-3" fill="currentColor" />
      ) : (
        <Headphones className="h-3 w-3" />
      )}
      {active && state.playing ? "Pause" : (
        <>
          Preview<span className="hidden sm:inline"> mix</span>
        </>
      )}
    </button>
  )
}

/** Now-playing bar, pinned to the bottom of the viewport while something plays */
export function PlayerBar({ tracks }: { tracks: Map<string, PlannedTrack> }) {
  const state = usePlayerState()
  const { position, duration } = usePlayerProgress()
  if (state.mode === "idle") return null
  const a = state.trackId ? tracks.get(state.trackId) : undefined
  const b = state.nextId ? tracks.get(state.nextId) : undefined
  const mix = state.mode === "mix"
  const pct = duration ? Math.min(100, (position / duration) * 100) : 0
  const matched = mix && b && a && Math.abs(state.tempoRatio - 1) > 0.001

  return (
    <div className="sticky bottom-3 z-20 mt-3" role="region" aria-label="Player">
      <div className="rounded-xl border border-[var(--border)] bg-[var(--background)]/95 p-2.5 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-[var(--background)]/80 sm:p-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setPlayer.toggle()}
            disabled={state.loading || Boolean(state.error)}
            aria-label={state.playing ? "Pause" : "Play"}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] transition-opacity disabled:opacity-50"
          >
            {state.loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : state.playing ? (
              <Pause className="h-4 w-4" fill="currentColor" />
            ) : (
              <Play className="ml-0.5 h-4 w-4" fill="currentColor" />
            )}
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">
              {mix ? (
                <>
                  <span className="text-[var(--muted-foreground)]">Mix preview · </span>
                  {a?.title} <span className="text-[var(--muted-foreground)]">→</span> {b?.title}
                </>
              ) : (
                a?.title
              )}
            </p>
            <p className="truncate text-xs text-[var(--muted-foreground)]">
              {state.error
                ? state.error
                : mix
                  ? matched
                    ? `Matched to ${Math.round(b!.bpm * state.tempoRatio * 10) / 10} BPM (${state.tempoRatio > 1 ? "+" : "−"}${Math.abs((state.tempoRatio - 1) * 100).toFixed(1)}%), keylock on, not beat-aligned`
                    : "Not tempo-matched: the tempos are too far apart or unknown."
                  : a?.artist || a?.fileName}
            </p>
            <div className="mt-1.5 flex items-center gap-2">
              <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-[var(--muted-foreground)]">
                {formatDuration(position)}
              </span>
              {mix ? (
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--muted)]">
                  <div className="h-full rounded-full bg-[var(--primary)]" style={{ width: `${pct}%` }} />
                </div>
              ) : (
                <input
                  type="range"
                  min={0}
                  max={duration || 0}
                  step={0.1}
                  value={position}
                  onChange={(e) => setPlayer.seek(Number(e.target.value))}
                  aria-label="Seek"
                  className="h-1.5 flex-1 cursor-pointer accent-[var(--primary)]"
                />
              )}
              <span className="w-9 shrink-0 text-[11px] tabular-nums text-[var(--muted-foreground)]">
                {formatDuration(duration)}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPlayer.stop()}
            aria-label="Stop and close player"
            className="shrink-0 rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  )
}
