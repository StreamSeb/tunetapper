import type { Metadata } from "next"
import Link from "next/link"
import { SetPlannerLoader } from "@/components/tools/set-planner-loader"
import { Breadcrumbs } from "@/components/layout/breadcrumbs"
import { Badge } from "@/components/ui/badge"
import { generateToolSchema, generateFaqSchema, socialMetadata } from "@/lib/seo"

const TITLE = "DJ Set Planner - Sort a Playlist by Key & BPM, Free"
const DESCRIPTION =
  "Drop in a folder of tracks and get a harmonic set order: key, Camelot code and BPM for every track, transitions rated, then export to CSV or M3U. Free, and nothing is uploaded."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "dj set planner",
    "sort playlist by key",
    "harmonic mixing playlist",
    "dj playlist order",
    "camelot playlist sorter",
    "sort songs by bpm and key",
    "dj set builder",
  ],
  alternates: {
    canonical: "https://tunetapper.com/tools/set-planner",
  },
  ...socialMetadata({
    title: `${TITLE} | TuneTapper`,
    description:
      "Drop in your tracks and get a harmonic set order with key, Camelot and BPM for each one. Runs in your browser, nothing uploaded.",
    path: "/tools/set-planner",
    image: "/og/set-planner.png",
    imageAlt: "DJ Set Planner - TuneTapper",
  }),
}

const faqs = [
  {
    question: "How does the set planner decide the order?",
    answer:
      "It scores every possible pair of tracks. Mixing into the same Camelot key or one step around the wheel scores best, the relative major or minor next, then energy boosts (+2), and clashing keys worst. Tempo jumps add to the score: a nudge of a few percent is free, a big jump costs a lot. The planner then searches for the order with the lowest total, so the set flows from one compatible track to the next. Keys the analysis was unsure of (marked with a question mark) count for less, so one doubtful key can't push a track to the wrong end of the set.",
  },
  {
    question: "Are my tracks uploaded anywhere?",
    answer:
      "No. Every file is decoded and analysed inside your browser with the Web Audio API, and played back from your own device when you listen. Nothing is sent to a server. Only the results (titles, keys, tempos) are kept in your browser, so the set is still there when you come back; add the same files again to listen after a reload.",
  },
  {
    question: "How many tracks can I add?",
    answer:
      "Up to 500 per set. A typical track takes one to two seconds to analyse on a laptop, and several are processed at once, so a 50-track folder is done in about a minute. Phones are slower but work the same way.",
  },
  {
    question: "Can I import the order into rekordbox, Serato, Traktor or VirtualDJ?",
    answer:
      "Yes. Export an M3U playlist and save it in the same folder as the tracks; all four apps import M3U playlists and will find the files by their relative paths. For rekordbox there is also an XML export that carries each track's key and BPM, including any you corrected. The CSV export opens in Excel, Numbers or Google Sheets if you want a printed or shared tracklist.",
  },
  {
    question: "What do Smoothest mix, Build energy and Energy arc mean?",
    answer:
      "Smoothest mix finds the order with the fewest key clashes and tempo jumps, wherever that starts. Build energy keeps the harmonic rules but also makes the tempo climb, starting from your slowest tracks; it looks at tempo only. Energy arc places tracks by their measured energy along a shape you pick: Warm-up climbs slowly from your calmest tracks to your strongest, Peak time gets through the calmer tracks quickly and then stays in your upper range, Journey builds to a climax about two thirds in and winds down, and Waves rises and falls three times. Within each part of the shape the planner still picks the smoothest key and tempo mixes. As added keeps your own order and only rates each transition.",
  },
  {
    question: "Can I change the order myself?",
    answer:
      "Yes. Drag tracks into place, lock a track to its position so re-sorting works around it, or open a track to see the three tracks that mix best out of it. You can also choose which track opens the set, and fit the set to a length such as one hour. The transition rating between each pair updates as you go.",
  },
  {
    question: "Can I listen to the transitions?",
    answer:
      "Yes. Play any track, or press Preview mix between two tracks to hear the end of one fade into the start of the next. The incoming track is tempo-matched with keylock on, so you can judge the key match by ear. It is a quick check, not beat-matched like a real mix.",
  },
  {
    question: "Can I fix a wrong key or BPM?",
    answer:
      "Yes. Click a track's key, BPM or energy to pick the right key from the wheel, type a tempo, halve or double it, set the energy level or fill in a genre. The set re-sorts with your correction. In Settings you can also show keys as Camelot, musical names or Open Key, and choose how strict the harmonic rules and tempo changes should be.",
  },
  {
    question: "What does the energy number mean?",
    answer:
      "Each track gets an energy score from 1 to 10, measured over the main part of the track (the intro and outro are skipped). It combines loudness, how many drum hits there are and how hard they hit, how much bass there is and how bright the sound is. The score is relative to the tracks you loaded: the calmest one in your set is a 1 and the hardest a 10, so a 6 in a techno crate and a 6 in a lounge crate mean different things. It is an estimate, so click it and pick another level when it feels wrong; the planner remembers your choice. Genre comes from the MP3's genre tag when there is one, and you can type it in for other files.",
  },
  {
    question: "Is the set planner free?",
    answer:
      "Yes, completely. There is no account, no track limit beyond 500 per set, and no watermark on the exports. It runs in your browser, so there is nothing to install either.",
  },
  {
    question: "Which audio files work?",
    answer:
      "MP3, WAV, FLAC, AIFF, AAC, M4A and OGG. Files bought from download stores work fine; tracks with DRM (such as old iTunes purchases) can't be decoded by a browser and are listed as failed so you can check them separately. Streaming services don't give access to their audio, so add your own files.",
  },
  {
    question: "Why does a key show a question mark?",
    answer:
      "The question mark means low detection confidence, usually a sparse, percussive or key-changing track. Check it by ear or open it in the key finder. Relative major and minor keys (8A and 8B, for example) are the most common mix-up, and they mix together anyway.",
  },
]

export default function SetPlannerPage() {
  const toolSchema = {
    ...generateToolSchema({
      name: "DJ Set Planner",
      description:
        "Sort a playlist into a harmonic DJ set order. Detects key, Camelot code and BPM of each track in the browser and exports CSV or M3U.",
      url: "/tools/set-planner",
    }),
    applicationCategory: "MultimediaApplication",
    featureList: [
      "Key and Camelot detection for every track",
      "BPM detection",
      "Harmonic set ordering",
      "Energy build-up ordering",
      "CSV and M3U export",
      "Runs entirely in the browser",
    ],
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(toolSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(generateFaqSchema(faqs)) }}
      />
      <div className="mx-auto max-w-4xl px-4 pt-6">
        <Breadcrumbs
          items={[
            { name: "Tools", path: "/tools" },
            { name: "DJ Set Planner", path: "/tools/set-planner" },
          ]}
        />
      </div>
      <div className="mx-auto max-w-4xl px-4 py-8 lg:py-10">
        <div className="mb-8">
          <Badge variant="secondary" className="mb-3">
            New
          </Badge>
          <h1 className="text-3xl font-bold lg:text-4xl">DJ Set Planner</h1>
          <p className="mt-3 text-lg text-[var(--muted-foreground)]">
            Drop in the tracks for your next set. The planner finds the key,
            Camelot code and BPM of each one and sorts them into an order that
            mixes harmonically. Everything runs in your browser, so nothing is
            uploaded.
          </p>
        </div>

        <SetPlannerLoader />

        <section className="mt-10 prose prose-neutral dark:prose-invert max-w-none">
          <h2>How to Plan a DJ Set by Key and BPM</h2>
          <ol>
            <li>
              <strong>Add your tracks.</strong> Drag a folder or a selection of
              MP3, WAV, FLAC, AAC, OGG, M4A or AIFF files onto the page, or pick
              them with the buttons. Folders are read with their subfolders.
            </li>
            <li>
              <strong>Let it analyse.</strong> Each track is decoded on your
              device and run through the same detection as the{" "}
              <Link href="/tools/key-analyzer">key finder</Link> and the{" "}
              <Link href="/tools/bpm-detector">BPM detector</Link>. You can keep
              adding tracks while it works.
            </li>
            <li>
              <strong>Pick an order.</strong> <em>Smoothest mix</em> keeps every
              transition as harmonic as possible, <em>Build energy</em> also
              makes the tempo climb, <em>Energy arc</em> shapes the set&apos;s
              energy along a curve you pick, and <em>Open with</em> fixes the
              first track.
            </li>
            <li>
              <strong>Fine-tune and export.</strong> Move or remove tracks, then
              export a CSV tracklist or an M3U playlist for your DJ software.
            </li>
          </ol>

          <h2>Sort a Playlist by Key</h2>
          <p>
            Sorting a playlist alphabetically by key puts 1A next to 1B and 2A,
            but it can&apos;t tell you that 12A should lead back into 1A, or that
            a 124 BPM track and a 140 BPM track in the same key still make a
            rough mix. The planner treats the{" "}
            <Link href="/tools/camelot">Camelot wheel</Link> as a circle and
            weighs key and tempo together, so the order it gives you is one you
            can actually play from top to bottom.
          </p>

          <h2>Build a DJ Setlist from a Folder of Tracks</h2>
          <p>
            Most DJs start a set with a crate: the new promos, a genre folder or
            a playlist exported from rekordbox or Serato. Turning that into a
            setlist by hand means looking up every key and tempo, then trying
            orders until nothing clashes. The planner does that part for you.
            Drop the whole folder in and you get a tracklist where every track
            is rated against the one before it, ready to play in that order or
            to use as a starting point for your own.
          </p>
          <p>
            It works for any genre with a steady tempo. House and techno sets
            tend to stay within a few BPM and move around the wheel; drum &amp;
            bass, dubstep and hip-hop sets often switch between half and double
            time, which the planner recognises. Tracks without a clear beat
            keep their key and simply get no tempo.
          </p>

          <h2>Example: A Harmonic Mixing Playlist</h2>
          <p>
            Here is the kind of order the planner produces for six house tracks
            with <em>Build energy</em> selected:
          </p>
          <ol>
            <li>8A, 122 BPM: the opener</li>
            <li>8A, 123 BPM: same key, a small tempo nudge (smooth)</li>
            <li>9A, 124 BPM: one step up the wheel (smooth)</li>
            <li>9B, 124 BPM: relative major, a lift in mood (good)</li>
            <li>10B, 125 BPM: one step up again (smooth)</li>
            <li>12B, 126 BPM: an energy boost of two steps (workable, keep it short)</li>
          </ol>
          <p>
            Every move is one the{" "}
            <Link href="/camelot">Camelot key pages</Link> list as compatible,
            and the tempo climbs by about a BPM per track, so the set rises
            without a single hard jump.
          </p>

          <h2>What the Transition Ratings Mean</h2>
          <ul>
            <li>
              <strong>Smooth</strong>: same key or one step around the wheel,
              with the tempo within a few percent. Mix it any way you like.
            </li>
            <li>
              <strong>Good</strong>: a relative major/minor switch or a slightly
              bigger tempo change. Long blends still work.
            </li>
            <li>
              <strong>Workable</strong>: an energy boost (+2), a diagonal move,
              or a tempo jump that needs a ride on the pitch fader. Keep the
              overlap short.
            </li>
            <li>
              <strong>Rough</strong>: keys that clash or a large tempo jump. Use
              a cut, an echo out, or a breakdown to get across.
            </li>
          </ul>
          <p>
            Under each rating you&apos;ll see the Camelot move (for example{" "}
            <em>+1</em> or <em>Relative</em>) and the tempo change in percent.
            When two tracks only line up at half or double time, such as drum
            &amp; bass into halftime, the planner says so. For the theory behind
            the ratings, read the{" "}
            <Link href="/guides/camelot-wheel-guide">Camelot wheel guide</Link>
            , and for tempo moves the{" "}
            <Link href="/tools/bpm-transition">BPM transition helper</Link>.
          </p>

          <h2>Private by Design</h2>
          <p>
            Most online playlist tools want your files on their server. This
            one doesn&apos;t: decoding and analysis happen in your browser, and
            the audio never leaves your computer or phone. Once the page has
            loaded, it keeps working offline. The results are saved in your
            browser, so the set is still there when you come back, and{" "}
            <em>Clear set</em> deletes them.
          </p>

          <h2>Frequently Asked Questions</h2>
          <dl>
            {faqs.map((faq) => (
              <div key={faq.question} className="mb-6">
                <dt className="font-semibold text-base not-prose mb-1">{faq.question}</dt>
                <dd className="text-[var(--muted-foreground)] not-prose">{faq.answer}</dd>
              </div>
            ))}
          </dl>

          <p>
            New to the planner? Read{" "}
            <Link href="/guides/dj-set-planner">
              how to plan a harmonic DJ set with the set planner
            </Link>
            .
          </p>
        </section>
      </div>
    </>
  )
}
