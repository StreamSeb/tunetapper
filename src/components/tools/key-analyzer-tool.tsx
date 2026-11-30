"use client"

import { useState, useCallback, useRef } from "react"
import Link from "next/link"
import { Upload, Music, RotateCcw, AlertCircle, CheckCircle2 } from "lucide-react"
import { decodeToMono, analyzeKeyFromSamples, type KeyResult } from "@/lib/key-detection"
import { detectBpm, type BpmResult } from "@/lib/bpm-detection"
import { getCamelotKey, getCompatibleKeys } from "@/lib/camelot"
import { analytics } from "@/lib/analytics"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { ToolSupportNote } from "@/components/support-link"

type Status = "idle" | "decoding" | "analyzing" | "done" | "error"

const ACCEPTED_TYPES = [
  "audio/mpeg",
  "audio/wav",
  "audio/wave",
  "audio/x-wav",
  "audio/flac",
  "audio/x-flac",
  "audio/aac",
  "audio/ogg",
  "audio/mp4",
  "audio/x-m4a",
  "audio/mp3",
]

const COMPATIBLE_COLORS = {
  same: "bg-key-green-bg text-key-green border-key-green-border",
  compatible: "bg-key-blue-bg text-key-blue border-key-blue-border",
  relative: "bg-key-purple-bg text-key-purple border-key-purple-border",
  energy: "bg-key-orange-bg text-key-orange border-key-orange-border",
}

function CompatibleKeyBadge({
  camelotCode,
  label,
  type,
}: {
  camelotCode: string
  label: string
  type: keyof typeof COMPATIBLE_COLORS
}) {
  const keyData = getCamelotKey(camelotCode)
  if (!keyData) return null
  return (
    <Link href={`/camelot/${camelotCode.toLowerCase()}`}>
      <div
        className={cn(
          "rounded-md border px-4 py-3 transition-all hover:scale-105 cursor-pointer",
          COMPATIBLE_COLORS[type]
        )}
      >
        <p className="text-xs opacity-80 mb-0.5">{label}</p>
        <p className="text-lg font-bold leading-none">{keyData.camelot}</p>
        <p className="text-sm opacity-80 mt-0.5">{keyData.musical}</p>
      </div>
    </Link>
  )
}

function ConfidenceBar({ value }: { value: number }) {
  const color =
    value >= 80 ? "bg-green-500" : value >= 60 ? "bg-yellow-500" : "bg-orange-500"
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-sm">
        <span className="text-[var(--muted-foreground)]">Detection confidence</span>
        <span className="font-medium">{value}%</span>
      </div>
      <div className="h-2 w-full rounded-full bg-[var(--muted)]">
        <div
          className={cn("h-2 rounded-full transition-all duration-700", color)}
          style={{ width: `${value}%` }}
        />
      </div>
    </div>
  )
}

export function KeyAnalyzerTool({
  faqs,
}: {
  faqs?: { question: string; answer: string }[]
}) {
  const [status, setStatus] = useState<Status>("idle")
  const [statusMessage, setStatusMessage] = useState("")
  const [result, setResult] = useState<KeyResult | null>(null)
  const [bpmResult, setBpmResult] = useState<BpmResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const processFile = useCallback(async (file: File) => {
    const ext = file.name.split(".").pop()?.toLowerCase() || "unknown"

    if (!ACCEPTED_TYPES.includes(file.type) && !file.name.match(/\.(mp3|wav|flac|aac|ogg|m4a|mp4)$/i)) {
      setError("Unsupported format. Try MP3, WAV, FLAC, AAC, or OGG.")
      setStatus("error")
      analytics.keyAnalyzerFailed("unsupported_format")
      return
    }

    setResult(null)
    setBpmResult(null)
    setError(null)
    setStatus("decoding")
    analytics.keyAnalyzerStarted(file.type || ext)

    try {
      setStatusMessage("Decoding audio…")
      const decoded = await decodeToMono(file)
      setStatus("analyzing")
      setStatusMessage("Analyzing key & BPM…")
      // Yield a frame so the status update paints before the heavy DSP work
      await new Promise((r) => setTimeout(r, 30))
      const keyResult = analyzeKeyFromSamples(decoded)
      const bpm = detectBpm(decoded)
      setResult(keyResult)
      setBpmResult(bpm.bpm > 0 ? bpm : null)
      setStatus("done")
      analytics.keyAnalyzerCompleted(keyResult.camelot, keyResult.confidence)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Analysis failed.")
      setStatus("error")
      analytics.keyAnalyzerFailed("analysis_failed")
    }
  }, [])

  const onFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0]
      if (file) processFile(file)
      // reset so re-selecting same file triggers onChange
      e.target.value = ""
    },
    [processFile]
  )

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setDragging(false)
      const file = e.dataTransfer.files?.[0]
      if (file) processFile(file)
    },
    [processFile]
  )

  const reset = () => {
    setStatus("idle")
    setResult(null)
    setBpmResult(null)
    setError(null)
    setStatusMessage("")
  }

  const currentKey = result ? getCamelotKey(result.camelot) : null
  const compatible = currentKey ? getCompatibleKeys(currentKey) : null

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 lg:py-12">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold lg:text-4xl">
          Free Online Key Finder
        </h1>
        <p className="mt-3 text-lg text-[var(--muted-foreground)]">
          Drop in any track to detect its musical key and Camelot code -
          100% in your browser, with nothing uploaded to any server.
        </p>
      </div>

      {/* Drop zone / upload */}
      {status === "idle" || status === "error" ? (
        <Card className="mb-8">
          <CardContent className="pt-6">
            <div
              onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              onClick={() => inputRef.current?.click()}
              className={cn(
                "flex flex-col items-center justify-center gap-4 rounded-xl border-2 border-dashed px-8 py-16 cursor-pointer transition-colors",
                dragging
                  ? "border-[var(--primary)] bg-[var(--primary)]/5"
                  : "border-[var(--border)] hover:border-[var(--primary)] hover:bg-[var(--muted)]/40"
              )}
            >
              <div className="rounded-full bg-[var(--muted)] p-4">
                <Upload className="h-8 w-8 text-[var(--muted-foreground)]" />
              </div>
              <div className="text-center">
                <p className="text-lg font-medium">
                  {dragging ? "Drop your track here" : "Drop a track or click to browse"}
                </p>
                <p className="mt-1 text-sm text-[var(--muted-foreground)]">
                  MP3 · WAV · FLAC · AAC · OGG · M4A
                </p>
              </div>
              <input
                ref={inputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={onFileChange}
              />
            </div>

            {status === "error" && error && (
              <div className="mt-4 flex items-center gap-2 rounded-lg bg-red-500/10 border border-red-500/20 px-4 py-3 text-red-700 dark:text-red-400">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <p className="text-sm">{error}</p>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Processing */}
      {(status === "decoding" || status === "analyzing") && (
        <Card className="mb-8">
          <CardContent className="pt-8 pb-8">
            <div className="flex flex-col items-center gap-4 text-center">
              <div className="relative">
                <Music className="h-12 w-12 text-[var(--primary)] animate-pulse" />
              </div>
              <div>
                <p className="text-lg font-medium">{statusMessage || "Processing…"}</p>
                <p className="text-sm text-[var(--muted-foreground)] mt-1">
                  {status === "decoding"
                    ? "Decoding audio format"
                    : "Computing chromagram & matching key profiles"}
                </p>
              </div>
              <div className="w-full max-w-xs h-1.5 rounded-full bg-[var(--muted)] overflow-hidden">
                <div className="h-full bg-[var(--primary)] rounded-full animate-shimmer w-1/2" />
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Result */}
      {status === "done" && result && (
        <>
          {/* Key result */}
          <Card className="mb-6">
            <CardHeader>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-green-700 dark:text-green-400" />
                <CardTitle>Track Analyzed</CardTitle>
              </div>
              <CardDescription>
                Key and tempo from chromagram + onset analysis of your track
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {/* Main result display */}
              <div className="flex flex-wrap items-center gap-x-10 gap-y-6">
                <div className="flex items-center gap-4">
                  <div className="flex items-center justify-center rounded-xl bg-[var(--primary)] text-[var(--primary-foreground)] h-20 w-20 text-3xl font-bold">
                    {result.camelot}
                  </div>
                  <div>
                    <p className="text-3xl font-bold">{result.musicalName}</p>
                    <p className="text-[var(--muted-foreground)] capitalize">
                      {result.scale} key
                    </p>
                  </div>
                </div>
                {bpmResult && (
                  <div className="flex items-center gap-4">
                    <div className="flex items-center justify-center rounded-xl border-2 border-[var(--primary)] h-20 w-20 text-2xl font-bold font-mono">
                      {bpmResult.bpm}
                    </div>
                    <div>
                      <p className="text-3xl font-bold">BPM</p>
                      <p className="text-[var(--muted-foreground)]">
                        or {bpmResult.alternativeBpm}{" "}
                        {bpmResult.bpm >= 120 ? "half-time" : "double-time"}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              <ConfidenceBar value={result.confidence} />

              {/* Actions */}
              <div className="flex flex-wrap gap-3">
                <Button asChild>
                  <Link href="/tools/camelot">
                    Open Camelot Wheel Tool
                  </Link>
                </Button>
                <Button variant="outline" asChild>
                  <Link href={`/camelot/${result.camelot.toLowerCase()}`}>
                    View {result.camelot} Reference Page
                  </Link>
                </Button>
                {bpmResult && (
                  <Button variant="outline" asChild>
                    <Link href={`/tools/bpm-delay?bpm=${Math.round(bpmResult.bpm)}`}>
                      Delay Times for {Math.round(bpmResult.bpm)} BPM
                    </Link>
                  </Button>
                )}
                <Button variant="outline" asChild>
                  <Link href="/tools/set-planner">Plan a set from many tracks</Link>
                </Button>
                <Button variant="ghost" onClick={reset}>
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Analyze another track
                </Button>
              </div>
            </CardContent>
          </Card>

          <ToolSupportNote tool="key_analyzer" className="-mt-2 mb-6" />

          {/* Compatible keys */}
          {compatible && currentKey && (
            <Card className="mb-6">
              <CardHeader>
                <CardTitle>Compatible Keys for {result.camelot}</CardTitle>
                <CardDescription>
                  These keys mix harmonically with {result.musicalName} - click any
                  to see its full reference
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                  <CompatibleKeyBadge
                    camelotCode={compatible.same.camelot}
                    label="Same key"
                    type="same"
                  />
                  <CompatibleKeyBadge
                    camelotCode={compatible.minusOne.camelot}
                    label="−1 (down)"
                    type="compatible"
                  />
                  <CompatibleKeyBadge
                    camelotCode={compatible.plusOne.camelot}
                    label="+1 (up)"
                    type="compatible"
                  />
                  <CompatibleKeyBadge
                    camelotCode={compatible.relative.camelot}
                    label={`Relative ${currentKey.mode === "minor" ? "major" : "minor"}`}
                    type="relative"
                  />
                  {compatible.energyBoost && (
                    <CompatibleKeyBadge
                      camelotCode={compatible.energyBoost.camelot}
                      label="+2 energy boost"
                      type="energy"
                    />
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}

      {/* How it works */}
      <Card className="mb-8">
        <CardHeader>
          <CardTitle>How It Works</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="space-y-3 text-sm text-[var(--muted-foreground)]">
            <li className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-bold">1</span>
              <span>Your audio is decoded entirely in your browser - nothing is sent to any server.</span>
            </li>
            <li className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-bold">2</span>
              <span>A chromagram is computed: the energy distribution across all 12 pitch classes (C through B) over time.</span>
            </li>
            <li className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-bold">3</span>
              <span>The chromagram is matched against major and minor key profiles (Krumhansl-Schmuckler algorithm) to find the best fit.</span>
            </li>
            <li className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-bold">4</span>
              <span>The detected key is mapped to its Camelot wheel notation so you can find compatible tracks instantly.</span>
            </li>
          </ol>
        </CardContent>
      </Card>

      {/* Related tools */}
      <Card className="mb-8">
        <CardHeader>
          <CardTitle>Related Tools</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Button variant="outline" asChild>
            <Link href="/tools/set-planner">DJ Set Planner</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/tools/camelot">Camelot Wheel Calculator</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/tools/bpm-transition">BPM Transition Helper</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/guides/camelot-wheel-guide">Camelot Wheel Guide</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/guides/key-detection-software">Key Detection Guide</Link>
          </Button>
        </CardContent>
      </Card>

      {/* SEO prose + FAQ */}
      <section className="mt-4 prose prose-neutral dark:prose-invert max-w-none">
        <h2>Find a Song&apos;s Key Without Uploading Anything</h2>
        <p>
          Unlike most online key finders, this tool never uploads your audio.
          The file is decoded and analysed entirely on your device through the
          browser&apos;s Web Audio API, so nothing is sent to a server, stored,
          or shared. That means you can <strong>find the key of a song without
          software</strong>, without creating an account, and without waiting on
          an upload - just drop a file in and read the result. It works on
          desktop and mobile, with no download required, making it a fast,
          private alternative to apps like Mixed In Key when you only need to
          check a track or two.
        </p>
        <h2>MP3 Key Finder</h2>
        <p>
          Drop in an MP3, WAV, FLAC, AAC, OGG, or M4A file and the key finder
          reads its musical key straight from the audio. Because decoding happens
          in the browser, an <strong>MP3 key finder</strong> that runs this way
          needs no plugin, no desktop install, and no upload step - the file
          never leaves the folder you dragged it from. Full-length tracks and
          long DJ mixes work too; the analysis reads up to two minutes from the
          main part of the track, which is ample for a reliable reading.
        </p>
        <h2>How to Find the Key of a Song</h2>
        <ol>
          <li>
            <strong>Get the track as a file.</strong> An MP3 you bought, a
            download from Bandcamp or Beatport, a bounce from your DAW or a
            voice memo of a rehearsal all work. Streaming audio from Spotify
            or YouTube can&apos;t be read by a web page.
          </li>
          <li>
            <strong>Drop it on the box above.</strong> The key finder decodes
            it on your device and reads the main section of the track.
          </li>
          <li>
            <strong>Read the key and Camelot code.</strong> You get the key
            (for example A minor), its Camelot code (8A), a confidence score
            and the tempo.
          </li>
          <li>
            <strong>Check it by ear if confidence is low.</strong> Play the
            tonic note over the track on a keyboard or a piano app. If it
            sounds like home, the key is right; if the relative major or minor
            fits better, use that instead.
          </li>
        </ol>
        <h2>A Song Key Finder for Every Kind of Musician</h2>
        <p>Knowing the key of a song is useful well beyond DJing:</p>
        <ul>
          <li>
            <strong>DJs</strong> use the Camelot code to pick the next track
            for a harmonic mix, or sort a whole folder at once with the{" "}
            <Link href="/tools/set-planner">DJ set planner</Link>.
          </li>
          <li>
            <strong>Producers and remixers</strong> check the key of a sample
            or an acapella before building chords and a bassline under it.
          </li>
          <li>
            <strong>Singers</strong> find the original key of a cover and
            decide how far to transpose it to suit their range.
          </li>
          <li>
            <strong>Guitarists, pianists and bands</strong> find the key of a
            song they are learning by ear, so they know which scale and chords
            to start from.
          </li>
        </ul>
        <h2>Song Key Detector: How It Works</h2>
        <p>
          TuneTapper&apos;s key finder analyzes your audio file directly in your
          browser using the Web Audio API and the{" "}
          <strong>Krumhansl-Schmuckler key-finding algorithm</strong> - the same
          approach used by professional audio analysis tools. No account required,
          no file uploads, completely free. Step by step, this is what happens
          when you drop in a file:
        </p>
        <ol>
          <li>
            <strong>Skip the intro.</strong> Dance tracks often open with
            drums only, which carry no key. The analysis skips the first quarter
            of the track (at least 20 seconds, at most 90) and reads up to two
            minutes from there, so it lands in the main, melodic section.
          </li>
          <li>
            <strong>Build a chromagram.</strong>{" "}
            The audio is split into short
            overlapping slices of about a third of a second. For each slice, the
            energy between roughly 300 Hz and 2 kHz is folded into the 12 pitch
            classes, C through B. Kick drums and sub-bass sit below that range,
            so they don&apos;t pull the result.
          </li>
          <li>
            <strong>Balance the slices.</strong>{" "}
            Each slice is normalized before
            it is added up, so one loud synth stab or riser can&apos;t outweigh
            two minutes of steady harmony.
          </li>
          <li>
            <strong>Find the tonic.</strong> The 12-note profile is compared with
            the Krumhansl-Schmuckler major and minor key profiles in all 12
            transpositions. The root that fits best is the tonic.
          </li>
          <li>
            <strong>Decide major or minor.</strong> A second pass looks only at
            the higher frequencies, where melodies and chords sit, to choose
            between major and minor. This is where most key finders go wrong,
            so it gets its own step.
          </li>
          <li>
            <strong>Convert to Camelot.</strong> The key is mapped to its Camelot
            code, and the compatible keys for mixing are listed with it.
          </li>
        </ol>
        <h3>What Is Musical Key Detection?</h3>
        <p>
          Musical key detection (also called <em>key estimation</em> or{" "}
          <em>key finding</em>) identifies the tonal center of a piece of music.
          Knowing the key of a track is essential for DJs doing harmonic mixing -
          tracks in compatible keys blend together without clashing harmonies.
        </p>
        <h3>What Is the Camelot Wheel?</h3>
        <p>
          The Camelot Wheel assigns a number (1-12) and letter (A for minor, B
          for major) to every musical key. Tracks that share the same Camelot
          code, or codes that are one step apart, are harmonically compatible and
          will mix without dissonance. Use the{" "}
          <Link href="/tools/camelot">Camelot Wheel Calculator</Link> to explore
          compatible keys for any detected result.
        </p>
        <h3>How Accurate Is This Tool?</h3>
        <p>
          The Krumhansl-Schmuckler algorithm achieves 70-90% accuracy on
          commercial music. It performs best on tracks with clear tonal centers -
          which covers the vast majority of EDM, house, techno, pop, and hip-hop.
          Atonal, heavily chromatic, or extremely percussive tracks may produce
          lower confidence scores.
        </p>
        <h2>Reading Your Result</h2>
        <p>
          The result shows the key in standard notation (for example{" "}
          <strong>Am</strong> or <strong>E♭</strong>), its Camelot code (for
          example <Link href="/camelot/8a">8A</Link>), and a confidence score.
          The confidence score is how closely the track&apos;s pitch profile
          matches the textbook profile for that key, on a scale up to 99. High
          scores mean a clear tonal center. Scores below about 70 usually mean
          the track is sparse, changes key, or leans on a mode that sits
          between major and minor, so treat the result as a starting point and
          trust your ears.
        </p>
        <p>
          Under the result you get the keys that mix cleanly with it: the same
          code, one step up or down the wheel, and the relative major or minor.
          To see every compatible key at once, open the{" "}
          <Link href="/camelot">Camelot key pages</Link> or the{" "}
          <Link href="/tools/camelot">Camelot Wheel Calculator</Link>.
        </p>
        <h2>Why Key Finders Disagree</h2>
        <p>
          If this tool, Rekordbox, Serato, Traktor and Mixed In Key give you
          different answers for the same track, it is rarely random. The usual
          reasons are:
        </p>
        <ul>
          <li>
            <strong>Relative major and minor.</strong> A minor and C major use
            exactly the same notes, so the only difference is which note feels
            like home. Detectors often swap the two. On the Camelot wheel these
            are 8A and 8B, which mix together anyway.
          </li>
          <li>
            <strong>Key changes.</strong> A track that modulates for its last
            chorus has two right answers. Each tool picks a different stretch
            of audio to analyse, so each can land on a different key.
          </li>
          <li>
            <strong>Sparse or percussive tracks.</strong> Techno loops, drum
            tools and rap beats with one bass note give the algorithm little to
            work with, and every tool has to guess more.
          </li>
          <li>
            <strong>Tuning and pitch shifting.</strong> Detection assumes
            standard A = 440 Hz tuning. A track that is tuned noticeably sharp or
            flat, or that was sped up or slowed down without key lock, can read
            one semitone away from its original key.
          </li>
        </ul>
        <h2>Looking for the Tempo Instead?</h2>
        <p>
          This page reports a BPM alongside the key, but if tempo is what you
          actually came for there are better-suited tools. The{" "}
          <Link href="/tools/bpm-detector">BPM detector</Link> reads the tempo
          from an audio file or from music playing in the room, and the{" "}
          <Link href="/tools/tap-tempo">tap BPM counter</Link> measures it from
          your own taps.
        </p>

        {faqs && faqs.length > 0 && (
          <>
            <h2>Frequently Asked Questions</h2>
            <dl>
              {faqs.map((faq) => (
                <div key={faq.question} className="mb-6">
                  <dt className="font-semibold text-base not-prose mb-1">
                    {faq.question}
                  </dt>
                  <dd className="text-[var(--muted-foreground)] not-prose">
                    {faq.answer}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </section>
    </div>
  )
}
