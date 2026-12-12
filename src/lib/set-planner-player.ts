/**
 * Audio player for the set planner: plays one track, or previews a
 * transition by fading the end of one track into the start of the next with
 * the incoming track tempo-matched (keylock on). Plays the user's own files
 * from memory; nothing is uploaded.
 *
 * Two <audio> elements act as decks. Their output runs through Web Audio
 * gain nodes, because iOS ignores HTMLMediaElement.volume and the crossfade
 * would otherwise be a hard cut there.
 */

import { bpmChange } from "./set-planner"

export interface PlayerTrack {
  id: string
  bpm: number
  /** Analysed length, used when the browser can't report a duration */
  seconds: number
  file: File
}

export interface PlayerState {
  mode: "idle" | "track" | "mix"
  /** The track playing, or the outgoing track of a mix preview */
  trackId: string | null
  /** The incoming track of a mix preview */
  nextId: string | null
  playing: boolean
  loading: boolean
  error: string | null
  /** Playback rate of the incoming track in a mix preview (1 = untouched) */
  tempoRatio: number
  /** False when the tempos are unknown or too far apart to match */
  tempoMatched: boolean
}

export interface PlayerProgress {
  position: number
  duration: number
}

/** Seconds of the outgoing track heard before the fade starts */
const MIX_LEAD = 12
/** Length of the crossfade */
const MIX_FADE = 8
/** Seconds of the incoming track heard after the fade */
const MIX_TAIL = 10
/** Beyond this tempo change a preview plays the incoming track as is */
const MAX_TEMPO_SHIFT = 0.16

export const IDLE: PlayerState = {
  mode: "idle",
  trackId: null,
  nextId: null,
  playing: false,
  loading: false,
  error: null,
  tempoRatio: 1,
  tempoMatched: false,
}

interface Deck {
  el: HTMLAudioElement
  gain: GainNode
  url: string | null
}

interface MixPlan {
  aStart: number
  fadeAt: number
  ratio: number
  bStarted: boolean
}

/** A usable duration: some files report Infinity or NaN until played through */
function durationOf(el: HTMLAudioElement, fallback: number): number {
  return Number.isFinite(el.duration) && el.duration > 0 ? el.duration : fallback
}

/**
 * Playback rate that brings the incoming track to the outgoing tempo, using
 * the same half/double-time match as the transition rating; 1 if too far
 */
export function tempoMatch(target: number, bpm: number): { ratio: number; matched: boolean } {
  if (target <= 0 || bpm <= 0) return { ratio: 1, matched: false }
  // bpmChange gives (matched incoming - target) / target
  const ratio = 1 / (1 + bpmChange(target, bpm).percent / 100)
  return Math.abs(ratio - 1) > MAX_TEMPO_SHIFT ? { ratio: 1, matched: false } : { ratio, matched: true }
}

class SetPlayer {
  private ctx: AudioContext | null = null
  private decks: [Deck, Deck] | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private mix: MixPlan | null = null
  /** Analysed length of the single track playing, for files without a duration */
  private fallback = 0
  /** The last play ran to its end; the next play starts over */
  private finished = false
  /** Bumped on every new play request, so a slow load can't start stale audio */
  private token = 0

  state: PlayerState = IDLE
  progress: PlayerProgress = { position: 0, duration: 0 }
  private listeners = new Set<() => void>()
  private progressListeners = new Set<() => void>()

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  subscribeProgress = (fn: () => void) => {
    this.progressListeners.add(fn)
    return () => void this.progressListeners.delete(fn)
  }
  getState = () => this.state
  getProgress = () => this.progress

  private set(patch: Partial<PlayerState>) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((fn) => fn())
  }

  private setProgress(position: number, duration: number) {
    if (Math.abs(position - this.progress.position) < 0.05 && duration === this.progress.duration) return
    this.progress = { position, duration }
    this.progressListeners.forEach((fn) => fn())
  }

  /** Create the decks on first use; must run inside a user gesture for iOS */
  private ensureDecks(): [Deck, Deck] {
    if (this.decks) return this.decks
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    this.ctx = new Ctx()
    const make = (): Deck => {
      const el = new Audio()
      el.preload = "auto"
      el.preservesPitch = true
      const gain = this.ctx!.createGain()
      this.ctx!.createMediaElementSource(el).connect(gain).connect(this.ctx!.destination)
      return { el, gain, url: null }
    }
    this.decks = [make(), make()]
    return this.decks
  }

  private load(deck: Deck, file: File, seconds: number): Promise<number> {
    if (deck.url) URL.revokeObjectURL(deck.url)
    deck.url = URL.createObjectURL(file)
    const el = deck.el
    return new Promise((resolve, reject) => {
      el.onloadedmetadata = () => resolve(durationOf(el, seconds))
      el.onerror = () => reject(new Error(`This browser can't play ${file.name.split(".").pop()?.toUpperCase() || "this"} files.`))
      el.src = deck.url!
      el.load()
    })
  }

  /** Start a deck; a refused play (autoplay rules, decoding) stops with a message */
  private start(el: HTMLAudioElement) {
    el.play().catch((err: unknown) => {
      // Pausing while play() is pending rejects with AbortError: not a failure
      if (err instanceof DOMException && err.name === "AbortError") return
      this.stopTimer()
      this.decks?.forEach((d) => d.el.pause())
      this.set({ playing: false, loading: false, error: "The browser blocked playback. Press play again." })
    })
  }

  private startTimer() {
    this.stopTimer()
    this.timer = setInterval(() => this.tick(), 50)
  }

  private stopTimer() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private tick() {
    const decks = this.decks
    if (!decks) return
    const [a, b] = decks
    if (this.state.mode === "track") {
      this.setProgress(a.el.currentTime, durationOf(a.el, this.fallback))
      if (a.el.ended) this.finish()
      return
    }
    const m = this.mix
    if (this.state.mode !== "mix" || !m) return
    const lead = m.fadeAt - m.aStart
    const total = lead + MIX_FADE + MIX_TAIL
    if (!m.bStarted) {
      if (a.el.currentTime >= m.fadeAt || a.el.ended) {
        // B has been running silently since the click (so autoplay rules
        // allow it); rewind it to the top as the fade begins
        m.bStarted = true
        b.el.currentTime = 0
      }
      this.setProgress(Math.min(lead, a.el.currentTime - m.aStart), total)
      return
    }
    // Real seconds since the incoming track started
    const t = b.el.currentTime / m.ratio
    const f = Math.min(1, t / MIX_FADE)
    // Equal-power crossfade
    a.gain.gain.value = Math.cos((f * Math.PI) / 2)
    b.gain.gain.value = Math.sin((f * Math.PI) / 2)
    if (f >= 1 && !a.el.paused) a.el.pause()
    this.setProgress(Math.min(total, lead + t), total)
    if (t >= MIX_FADE + MIX_TAIL || b.el.ended) this.finish()
  }

  /** Playback reached its end: keep the position, stop the clock */
  private finish() {
    this.stopTimer()
    this.finished = true
    this.decks?.forEach((d) => d.el.pause())
    this.setProgress(this.progress.duration, this.progress.duration)
    this.set({ playing: false })
  }

  /** Play a track from the start, or pause/resume it if it is the current one */
  async playTrack(track: PlayerTrack) {
    const [a, b] = this.ensureDecks()
    void this.ctx!.resume()
    if (this.state.mode === "track" && this.state.trackId === track.id && !this.state.error) {
      this.toggle()
      return
    }
    this.stop()
    const token = ++this.token
    this.set({ ...IDLE, mode: "track", trackId: track.id, loading: true })
    b.el.pause()
    try {
      this.fallback = track.seconds
      const duration = await this.load(a, track.file, track.seconds)
      if (token !== this.token) return
      a.gain.gain.value = 1
      a.el.playbackRate = 1
      a.el.currentTime = 0
      await a.el.play()
      if (token !== this.token) return
      this.finished = false
      this.setProgress(0, duration)
      this.set({ loading: false, playing: true })
      this.startTimer()
    } catch (err) {
      if (token !== this.token) return
      this.set({ loading: false, playing: false, error: err instanceof Error ? err.message : "Couldn't play this file." })
    }
  }

  /** Preview the transition from `from` into `to`, or pause/resume it */
  async previewMix(from: PlayerTrack, to: PlayerTrack) {
    const [a, b] = this.ensureDecks()
    void this.ctx!.resume()
    if (this.state.mode === "mix" && this.state.trackId === from.id && this.state.nextId === to.id && !this.state.error) {
      this.toggle()
      return
    }
    this.stop()
    const token = ++this.token
    const { ratio, matched } = tempoMatch(from.bpm, to.bpm)
    this.set({ ...IDLE, mode: "mix", trackId: from.id, nextId: to.id, loading: true, tempoRatio: ratio, tempoMatched: matched })
    try {
      const [durA] = await Promise.all([this.load(a, from.file, from.seconds), this.load(b, to.file, to.seconds)])
      if (token !== this.token) return
      // Fade a little before the very end: outros often close on silence
      const fadeAt = Math.max(0, durA - Math.min(MIX_FADE + 4, durA * 0.3))
      const aStart = Math.max(0, fadeAt - MIX_LEAD)
      this.mix = { aStart, fadeAt, ratio, bStarted: false }
      a.gain.gain.value = 1
      b.gain.gain.value = 0
      a.el.playbackRate = 1
      b.el.playbackRate = ratio
      a.el.currentTime = aStart
      b.el.currentTime = 0
      await Promise.all([a.el.play(), b.el.play()])
      if (token !== this.token) return
      this.finished = false
      this.setProgress(0, fadeAt - aStart + MIX_FADE + MIX_TAIL)
      this.set({ loading: false, playing: true })
      this.startTimer()
    } catch (err) {
      if (token !== this.token) return
      this.set({ loading: false, playing: false, error: err instanceof Error ? err.message : "Couldn't play these files." })
    }
  }

  toggle() {
    const decks = this.decks
    if (!decks || this.state.mode === "idle" || this.state.loading) return
    const [a, b] = decks
    if (this.state.playing) {
      a.el.pause()
      b.el.pause()
      this.stopTimer()
      this.set({ playing: false })
      return
    }
    void this.ctx?.resume()
    const restart = this.finished
    this.finished = false
    if (this.state.mode === "track") {
      if (restart || a.el.ended) a.el.currentTime = 0
      this.start(a.el)
    } else if (this.mix) {
      if (restart) {
        // Finished preview: start it again
        this.mix.bStarted = false
        a.gain.gain.value = 1
        b.gain.gain.value = 0
        a.el.currentTime = this.mix.aStart
        b.el.currentTime = 0
        this.start(a.el)
        this.start(b.el)
      } else {
        if (!this.mix.bStarted || b.el.currentTime / this.mix.ratio < MIX_FADE) this.start(a.el)
        this.start(b.el)
      }
    }
    this.set({ playing: true })
    this.startTimer()
  }

  /** Jump within the current track (single-track mode only) */
  seek(seconds: number) {
    if (this.state.mode !== "track" || !this.decks) return
    const el = this.decks[0].el
    const duration = durationOf(el, this.fallback)
    el.currentTime = Math.max(0, Math.min(seconds, duration - 0.1))
    this.finished = false
    this.setProgress(el.currentTime, duration)
  }

  stop() {
    this.token++
    this.stopTimer()
    this.mix = null
    // Release the files: an object URL keeps its File alive until revoked
    this.finished = false
    this.decks?.forEach((d) => {
      d.el.pause()
      // Drop the old load's handlers so a late event can't fail the next load
      d.el.onloadedmetadata = null
      d.el.onerror = null
      if (d.url) URL.revokeObjectURL(d.url)
      d.url = null
      d.el.removeAttribute("src")
      d.el.load()
    })
    if (this.state.mode !== "idle") this.set(IDLE)
    this.setProgress(0, 0)
  }
}

/** One player for the page: starting anything stops whatever was playing */
export const setPlayer = new SetPlayer()
