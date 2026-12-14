"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"
import { ARC_PRESETS, type ArcPreset, type OrderMode } from "@/lib/set-planner"
import { ARC_INFO, arcPath } from "./set-planner-extras"

/**
 * Order controls: the three classic modes keep their segmented control, and
 * Energy arc is a separate outlined button beside it, so it reads as a
 * different kind of ordering. It opens a picker of arc shapes drawn as
 * curves; "How the orders differ" explains every mode in one place.
 */
const MODES: { value: OrderMode; label: string; short: string; hint: string }[] = [
  { value: "harmonic", label: "Smoothest mix", short: "Smoothest", hint: "Fewest key clashes and tempo jumps" },
  { value: "energy", label: "Build energy", short: "Build energy", hint: "Harmonic order with the tempo climbing" },
  { value: "added", label: "As added", short: "As added", hint: "Keep your order, just show the transitions" },
]

const EXPLAIN: { name: string; text: string }[] = [
  { name: "Smoothest mix", text: "the order with the fewest key clashes and tempo jumps, wherever that starts." },
  { name: "Build energy", text: "smooth key mixes with the BPM climbing from your slowest track to your fastest. It reads tempo only." },
  {
    name: "Energy arc",
    text: "places tracks by their measured energy (loudness, drums, bass, brightness) along a shape you pick, keeping key mixes smooth. Tempo can go up and down.",
  },
  { name: "As added", text: "keeps your order and only rates each transition." },
]

export function OrderControls({
  mode,
  arc,
  custom,
  disabled,
  onMode,
  onArc,
}: {
  mode: OrderMode
  arc: ArcPreset
  custom: boolean
  disabled?: boolean
  onMode: (m: OrderMode) => void
  onArc: (a: ArcPreset) => void
}) {
  const [picker, setPicker] = useState(false)
  const [explain, setExplain] = useState(false)
  const value = custom ? null : mode
  const arcOn = value === "arc"
  const hint = custom
    ? "Your own order. Pick a mode to sort again."
    : arcOn
      ? `${ARC_INFO[arc].label}: ${ARC_INFO[arc].hint}`
      : MODES.find((o) => o.value === mode)?.hint
  return (
    <div className="min-w-0 space-y-1.5" data-order-controls>
      <p className="text-sm font-medium">Order</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
        <div role="radiogroup" aria-label="Order" className="grid grid-flow-col auto-cols-fr rounded-lg border border-[var(--border)] p-0.5">
          {MODES.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={value === o.value}
              title={o.hint}
              disabled={disabled}
              onClick={() => onMode(o.value)}
              className={cn(
                "whitespace-nowrap rounded-md px-2 py-1.5 text-[13px] font-medium transition-colors disabled:opacity-60 sm:px-3 sm:text-sm",
                value === o.value ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "hover:bg-[var(--muted)]"
              )}
            >
              <span className="sm:hidden">{o.short}</span>
              <span className="hidden sm:inline">{o.label}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-expanded={picker}
          aria-controls="arc-picker"
          disabled={disabled}
          onClick={() => setPicker((v) => !v)}
          className={cn(
            "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border-2 px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-60",
            arcOn
              ? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]"
              : "border-dashed border-[var(--primary)]/70 text-[var(--foreground)] hover:bg-[var(--primary)]/10"
          )}
        >
          <svg viewBox="0 0 28 12" className="h-3 w-7" aria-hidden="true">
            <path d={arcPath(arc, 28, 12, 1.5)} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" />
          </svg>
          <span>
            Energy arc{arcOn && <span className="font-normal opacity-80">: {ARC_INFO[arc].label}</span>}
          </span>
          <ChevronDown className={cn("h-4 w-4 transition-transform", picker && "rotate-180")} aria-hidden="true" />
        </button>
      </div>
      <p className="text-xs text-[var(--muted-foreground)]">
        {hint}{" "}
        <button
          type="button"
          aria-expanded={explain}
          onClick={() => setExplain((v) => !v)}
          className="font-medium text-[var(--foreground)] underline underline-offset-2"
        >
          {explain ? "Hide" : "How the orders differ"}
        </button>
      </p>

      {picker && (
        <div
          id="arc-picker"
          onKeyDown={(e) => e.key === "Escape" && setPicker(false)}
          className="rounded-lg border border-[var(--border)] bg-[var(--muted)]/30 p-2.5 sm:p-3">
          <p className="text-sm font-medium">Pick the shape of your set</p>
          <p className="text-xs text-[var(--muted-foreground)]">Height is energy, left to right is time.</p>
          <div role="radiogroup" aria-label="Arc shape" className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {ARC_PRESETS.map((p) => {
              const on = arcOn && arc === p
              return (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={disabled}
                  onClick={() => {
                    onArc(p)
                    setPicker(false)
                  }}
                  className={cn(
                    "rounded-lg border p-2 text-left transition-colors disabled:opacity-60",
                    on ? "border-[var(--primary)] bg-[var(--background)]" : "border-[var(--border)] bg-[var(--background)]/60 hover:border-[var(--foreground)]/40"
                  )}
                >
                  <svg viewBox="0 0 120 36" className="h-9 w-full" aria-hidden="true">
                    <path d={`${arcPath(p, 120, 36, 3)} L117,36 L3,36 Z`} fill="var(--primary)" opacity={0.12} />
                    <path d={arcPath(p, 120, 36, 3)} fill="none" stroke="var(--primary)" strokeWidth={2} strokeLinecap="round" />
                  </svg>
                  <span className="mt-1 block text-sm font-semibold">{ARC_INFO[p].label}</span>
                  <span className="block text-xs leading-snug text-[var(--muted-foreground)]">{ARC_INFO[p].hint}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {explain && (
        <dl className="max-w-xl space-y-1 rounded-lg border border-[var(--border)] p-2.5 text-xs text-[var(--muted-foreground)]">
          {EXPLAIN.map((e) => (
            <div key={e.name}>
              <dt className="inline font-medium text-[var(--foreground)]">{e.name}: </dt>
              <dd className="inline">{e.text}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
