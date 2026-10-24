/**
 * ENG-1544 — the sample provider: one round played from fixed pictures, with no engine.
 *
 * The round's state is a function of the clock, not of timers: `readRound` works out which slides
 * are painted from how long ago the reading was approved. That survives a page reload (the round is
 * kept in `sessionStorage`) and makes the states testable with a fake `now`.
 *
 * The pictures are the 22 Oct prototype's real A47 News outputs (`public/style-sets/sample/`),
 * the reading is the prototype's reading of the Aurum Story set, so what staff see is what the
 * engine will produce, only on a fixed story. Replaced by the API provider when ENG-1543 lands.
 */
import type { StyleVariationLetter } from '@/lib/brand/style-generations'
import type {
  ActiveRoundSummary,
  StartRoundInput,
  StyleRound,
  StyleRoundReadingItem,
  StyleRoundSlide,
  StyleRoundVariation,
  StyleSetProvider,
} from '@/lib/brand/style-set-generator'
import { STYLE_ROUND_MINUTES } from '@/lib/brand/style-set-generator'
import { STYLE_ROUNDS_PER_BRAND_PER_WEEK, styleRoundHoldCents } from '@/lib/usage/prices'
import sampleBrand from './style-set-generator-sample-brand.json'

/** The letters as `style-generations.ts` lists them; copied, not imported, because that module pulls sharp into the client bundle. */
const STYLE_VARIATION_LETTERS: readonly StyleVariationLetter[] = ['A', 'B', 'C', 'D', 'E']

const STORAGE_KEY = 'a47.style-set-generator.sample-round'
const SAMPLE_DIR = '/style-sets/sample'

/** Seconds after start until the reading is ready. */
const READING_SECONDS = 2.5
/** Seconds after the reading was approved at which each slide of each set is painted. */
const PAINT_SCHEDULE: Record<StyleVariationLetter, number[] | 'fails'> = {
  A: [3, 5, 7, 9],
  B: [4, 8, 11, 14],
  C: [6, 9, 12, 15],
  D: [8, 12, 16, 20],
  E: 'fails',
}
/** E "fails" this many seconds after approval; a retry paints it on this schedule from the retry. */
const FAIL_AT_SECONDS = 10
const RETRY_SCHEDULE = [4, 7, 10, 13]

const SETS: Record<StyleVariationLetter, { name: string; description: string; fonts: { heading: string; body: string }; slides: Array<Pick<StyleRoundSlide, 'role' | 'label'> & { file: string }> }> = {
  A: {
    name: 'Butter Front',
    description: 'The example almost intact, telling a UAE weather story, with A47 red taking over the orange.',
    fonts: { heading: 'Archivo Black', body: 'Archivo' },
    slides: [{ role: 'cover', label: 'Cover', file: 'a-cover' }, { role: 'middle', label: 'Number', file: 'a-number' }, { role: 'middle', label: 'Text', file: 'a-text' }, { role: 'end', label: 'End', file: 'a-end' }],
  },
  B: {
    name: 'Rose Dune',
    description: 'The same soft shapes, but the warm palette cools into A47 red, white and navy.',
    fonts: { heading: 'Archivo Black', body: 'Inter' },
    slides: [{ role: 'cover', label: 'Cover', file: 'b-cover' }, { role: 'middle', label: 'Number', file: 'b-number' }, { role: 'middle', label: 'Photo', file: 'b-photo' }, { role: 'end', label: 'End', file: 'b-end' }],
  },
  C: {
    name: 'Clean Arc',
    description: "The example's skeleton in A47 colours and serif, with the blobs tightened into precise arcs and circles.",
    fonts: { heading: 'Source Serif 4', body: 'Inter' },
    slides: [{ role: 'cover', label: 'Cover', file: 'c-cover' }, { role: 'middle', label: 'Number', file: 'c-number' }, { role: 'middle', label: 'Text', file: 'c-text' }, { role: 'end', label: 'End', file: 'c-end' }],
  },
  D: {
    name: 'Red Disc Night',
    description: "A47's dark full-bleed newsroom look, keeping one borrowed device: the big solid number circle.",
    fonts: { heading: 'Source Serif 4', body: 'Inter' },
    slides: [{ role: 'cover', label: 'Cover', file: 'd-cover' }, { role: 'middle', label: 'Photo', file: 'd-photo' }, { role: 'middle', label: 'Number', file: 'd-number' }, { role: 'end', label: 'End', file: 'd-end' }],
  },
  E: {
    name: 'A47 Standard',
    description: "Pure A47 house style. Only the example's slide rhythm and the placement of its elements survive.",
    fonts: { heading: 'Source Serif 4', body: 'Inter' },
    slides: [{ role: 'cover', label: 'Cover', file: 'e-cover' }, { role: 'middle', label: 'Photo', file: 'e-photo' }, { role: 'middle', label: 'Text', file: 'e-text' }, { role: 'end', label: 'End', file: 'e-end' }],
  },
}

const KEEP: Array<Pick<StyleRoundReadingItem, 'id' | 'text'>> = [
  { id: 'k1', text: 'Logo top-left, top-right kept clear' },
  { id: 'k2', text: 'Cover: graphic device on top, photo bottom-left, title block bottom-right' },
  { id: 'k3', text: 'Big number in a circle on the left, the explanation on the right' },
  { id: 'k4', text: 'Stacked text upper-left, an illustration sweeping in from the bottom-right' },
  { id: 'k5', text: 'End slide: statement, thin rule, follow line in the accent colour' },
  { id: 'k6', text: 'One idea per slide: cover, data, explainer, call to action' },
]
const LEAVE_OUT: Array<Pick<StyleRoundReadingItem, 'id' | 'text' | 'why'>> = [
  { id: 'l1', text: 'Butter, mustard and teal palette', why: 'the brand is red, white, near-black and navy' },
  { id: 'l2', text: 'Playful wobbly blobs and brush underlines', why: 'the brand is calm and sleek' },
  { id: 'l3', text: 'Question-style teaser titles', why: 'the headlines say what happened' },
  { id: 'l4', text: 'Persuasive “has your company…” copy' },
  { id: 'l5', text: 'Multi-platform social icon row' },
  { id: 'l6', text: 'The example’s logo and any reference branding' },
]

const SAMPLE_REFERENCE = {
  name: 'Aurum Story',
  origin: 'instagram_post' as const,
  slides: [1, 2, 3, 4, 5, 6].map((n) => ({ assetId: `sample-ref-${n}`, url: `${SAMPLE_DIR}/ref-${n}.jpg` })),
}
/** The sample brand's own colours are data about A47 News, not UI colour, so they live in JSON. */
const SAMPLE_BRAND = {
  colours: sampleBrand.colours,
  headingFont: 'Source Serif 4',
  bodyFont: 'Inter',
  lookInWords: 'Calm and sleek. Headlines say what happened.',
}
const SAMPLE_STORY = { title: 'UAE rain possible today, with winds up to 50 km/h' }

/** What the sample keeps between reads. Seconds are epoch milliseconds. */
export interface StoredSampleRound {
  id: string
  mode: StartRoundInput['mode']
  startedAt: number
  approvedAt: number | null
  /** The letters the person unticked, so the plan reads back what was approved. */
  keep: string[] | null
  leaveOut: string[] | null
  retriedAt: Partial<Record<StyleVariationLetter, number>>
  reference: StyleRound['reference']
  adopted: { letter: StyleVariationLetter; name: string; referenceSetId: string } | null
}

export interface SampleClock { now(): number }
export interface SampleStore {
  read(): StoredSampleRound | null
  write(round: StoredSampleRound | null): void
}

const memory: { round: StoredSampleRound | null } = { round: null }

/** `sessionStorage` in the browser (survives a reload, not a new tab); memory on the server and in tests. */
export function sessionSampleStore(): SampleStore {
  const storage = typeof window !== 'undefined' ? window.sessionStorage : null
  return {
    read() {
      if (!storage) return memory.round
      try {
        const raw = storage.getItem(STORAGE_KEY)
        return raw ? (JSON.parse(raw) as StoredSampleRound) : null
      } catch {
        return null
      }
    },
    write(round) {
      memory.round = round
      if (!storage) return
      try {
        if (round) storage.setItem(STORAGE_KEY, JSON.stringify(round))
        else storage.removeItem(STORAGE_KEY)
      } catch {
        // Private mode or a full store: the in-memory copy still serves this page.
      }
    },
  }
}

/** Object URLs for files the person dropped on Start: they live for this page only. */
const droppedFiles = new Map<string, string[]>()

function referenceFromInput(input: StartRoundInput, roundId: string): StyleRound['reference'] {
  const files = input.source.files ?? []
  if (files.length > 0 && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const urls = files.map((file) => URL.createObjectURL(file))
    droppedFiles.set(roundId, urls)
    return {
      name: files.length === 1 ? files[0].name.replace(/\.[a-z0-9]+$/i, '') : `${files.length} uploaded slides`,
      origin: 'upload',
      slides: urls.map((url, index) => ({ assetId: `upload-${index + 1}`, url })),
    }
  }
  if (input.source.instagramPostUrl) return { ...SAMPLE_REFERENCE, origin: 'instagram_post' }
  if (input.source.referenceSetId) return { ...SAMPLE_REFERENCE, origin: 'reference_set' }
  return SAMPLE_REFERENCE
}

function slideStates(letter: StyleVariationLetter, stored: StoredSampleRound, now: number): { status: StyleRoundVariation['status']; painted: number } {
  const total = SETS[letter].slides.length
  if (stored.approvedAt === null) return { status: 'queued', painted: 0 }
  const retriedAt = stored.retriedAt[letter]
  let schedule: number[]
  let since: number
  if (retriedAt !== undefined) {
    schedule = RETRY_SCHEDULE
    since = (now - retriedAt) / 1000
  } else {
    const plan = PAINT_SCHEDULE[letter]
    if (plan === 'fails') {
      const sinceApproval = (now - stored.approvedAt) / 1000
      return sinceApproval >= FAIL_AT_SECONDS ? { status: 'failed', painted: 0 } : { status: 'queued', painted: 0 }
    }
    schedule = plan
    since = (now - stored.approvedAt) / 1000
  }
  const painted = schedule.filter((at) => since >= at).length
  if (painted >= total) return { status: 'ready', painted: total }
  // Painting begins a moment before the cover lands (at once for a retry), so the column never
  // reads "queued" for long.
  const paintingFrom = retriedAt !== undefined ? 0 : schedule[0] - 2
  return { status: since >= paintingFrom ? 'painting' : 'queued', painted }
}

function secondsUntilDone(stored: StoredSampleRound, now: number): number | null {
  if (stored.approvedAt === null) return null
  let latest = 0
  for (const letter of STYLE_VARIATION_LETTERS) {
    const retriedAt = stored.retriedAt[letter]
    const plan = PAINT_SCHEDULE[letter]
    if (retriedAt !== undefined) latest = Math.max(latest, retriedAt + RETRY_SCHEDULE[RETRY_SCHEDULE.length - 1] * 1000)
    else if (plan !== 'fails') latest = Math.max(latest, stored.approvedAt + plan[plan.length - 1] * 1000)
  }
  return Math.max(0, Math.round((latest - now) / 1000))
}

export function sampleRoundView(stored: StoredSampleRound, now: number): StyleRound {
  const sinceStart = (now - stored.startedAt) / 1000
  const variations: StyleRoundVariation[] = STYLE_VARIATION_LETTERS.map((letter) => {
    const set = SETS[letter]
    const { status, painted } = slideStates(letter, stored, now)
    const version = stored.retriedAt[letter] !== undefined ? 2 : 1
    return {
      letter,
      version,
      name: set.name,
      description: set.description,
      fonts: set.fonts,
      status,
      progress: { done: painted, total: set.slides.length },
      slides: set.slides.map((slide, index) => ({ role: slide.role, label: slide.label, url: index < painted ? `${SAMPLE_DIR}/${slide.file}.jpg` : null })),
      chargeStatus: stored.approvedAt === null ? null : status === 'failed' ? 'refunded' : status === 'ready' ? 'settled' : 'held',
      adoptedReferenceSetId: stored.adopted?.letter === letter ? stored.adopted.referenceSetId : null,
      error: null,
    }
  })
  const allSettled = variations.every((variation) => variation.status === 'ready' || variation.status === 'failed')
  const stage: StyleRound['stage'] =
    stored.approvedAt === null ? (sinceStart >= READING_SECONDS ? 'awaiting_approval' : 'reading') : allSettled ? 'done' : 'painting'
  const eta = stage === 'painting' ? secondsUntilDone(stored, now) : null
  return {
    id: stored.id,
    kind: 'image_carousel',
    mode: stored.mode,
    status: stage === 'done' ? 'ready' : 'running',
    stage,
    approved: stored.approvedAt !== null,
    error: null,
    reference: stored.reference,
    brand: SAMPLE_BRAND,
    reading:
      stage === 'reading'
        ? null
        : {
            keep: KEEP.map((item) => ({ ...item, checked: stored.keep ? stored.keep.includes(item.id) : true })),
            leaveOut: LEAVE_OUT.map((item) => ({ ...item, checked: stored.leaveOut ? stored.leaveOut.includes(item.id) : true })),
          },
    quote: { usageCents: styleRoundHoldCents(), minutes: STYLE_ROUND_MINUTES, roundsLeftThisWeek: STYLE_ROUNDS_PER_BRAND_PER_WEEK - 1 },
    eta: eta === null ? null : { secondsLeft: eta },
    story: SAMPLE_STORY,
    variations,
  }
}

export function sampleActiveSummary(stored: StoredSampleRound, now: number): ActiveRoundSummary | null {
  const view = sampleRoundView(stored, now)
  if (stored.adopted) return null
  return { id: view.id, stage: view.stage, readyCount: view.variations.filter((v) => v.status === 'ready').length, total: view.variations.length, eta: view.eta }
}

export function createSampleProvider(
  store: SampleStore = sessionSampleStore(),
  clock: SampleClock = { now: () => Date.now() },
): StyleSetProvider {
  const current = (roundId: string): StoredSampleRound => {
    const stored = store.read()
    if (!stored || stored.id !== roundId) throw new Error('That round is not here any more. Start a new one.')
    return stored
  }
  return {
    async startRound(input) {
      const id = `sample-${clock.now().toString(36)}`
      const stored: StoredSampleRound = {
        id,
        mode: input.mode,
        startedAt: clock.now(),
        approvedAt: null,
        keep: null,
        leaveOut: null,
        retriedAt: {},
        reference: referenceFromInput(input, id),
        adopted: null,
      }
      store.write(stored)
      return sampleRoundView(stored, clock.now())
    },
    async readRound(roundId) {
      return sampleRoundView(current(roundId), clock.now())
    },
    async approveReading(roundId, picks) {
      const stored = current(roundId)
      const next = { ...stored, approvedAt: stored.approvedAt ?? clock.now(), keep: picks.keep, leaveOut: picks.leaveOut }
      store.write(next)
      return sampleRoundView(next, clock.now())
    },
    async retryVariation(roundId, letter) {
      const stored = current(roundId)
      const next = { ...stored, retriedAt: { ...stored.retriedAt, [letter]: clock.now() } }
      store.write(next)
      return sampleRoundView(next, clock.now())
    },
    async adoptVariation(roundId, letter, input) {
      const stored = current(roundId)
      const referenceSetId = `sample-set-${letter.toLowerCase()}`
      store.write({ ...stored, adopted: { letter, name: input.name, referenceSetId } })
      return { referenceSetId }
    },
    async activeRound() {
      const stored = store.read()
      return stored ? sampleActiveSummary(stored, clock.now()) : null
    },
    async cancelRound(roundId) {
      const stored = current(roundId)
      if (stored.approvedAt !== null) throw new Error('Painting has started, so this round can no longer be stopped.')
      store.write(null)
    },
  }
}
