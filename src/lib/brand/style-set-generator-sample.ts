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
 *
 * ENG-1562 — refine plays too: a version from notes repaints only the slides the notes point at,
 * one every few seconds. Clean Arc's first version from notes uses the real V2 from the plan page
 * (`c2-*.jpg`) on the slides it repaints, and slide 2 brings the palm trees nobody asked for. Other
 * sets keep their pictures. A note that says "fail" makes the version fail, so the state can be seen.
 */
import type { StyleVariationLetter } from '@/lib/brand/style-generations'
import type {
  ActiveRoundSummary,
  TrendLibrary,
  StartRoundInput,
  StyleRefineNote,
  StyleRound,
  StyleRoundReadingItem,
  StyleRoundSlide,
  StyleRoundVariation,
  StyleRoundVersion,
  StyleSetProvider,
  StyleSlidePart,
} from '@/lib/brand/style-set-generator'
import { STYLE_REFINES_PER_SET, STYLE_ROUND_MINUTES } from '@/lib/brand/style-set-generator'
import { STYLE_ROUNDS_PER_BRAND_PER_WEEK, styleRedoHoldCents, styleRoundHoldCents } from '@/lib/usage/prices'
import { STYLE_TREND_FORMATS, suggestTrendFormats, trendWireframeSvg } from '@/lib/brand/style-trend-library'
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
/** A version from notes: each slide a note points at lands this many seconds after the last; a failing one fails at this second. */
const REFINE_SLIDE_SECONDS = 4
const REFINE_FAIL_SECONDS = 5
/** Clean Arc's real V2 (plan page, step 4), by slide. */
const CLEAN_ARC_V2 = ['c2-cover', 'c2-number', 'c2-text', 'c2-end']

/** ENG-1562 — Clean Arc's parts, as the engine's reading lays them out ([label, zone, x, y, w, h] in % of the slide). Other sets have none, so the screen's fallback shows too. */
type PartRow = [string, StyleSlidePart['zone'], number, number, number, number]
const CLEAN_ARC_PARTS: PartRow[][] = [
  [['Logo', 'logo', 5, 0, 15, 7], ['Arcs', 'other', 0, 8, 40, 21], ['Photo', 'photo', 0, 30, 100, 37], ['Headline', 'headline', 5, 69, 88, 21], ['Date', 'body', 5, 92, 36, 6]],
  [['Logo', 'logo', 5, 0, 15, 7], ['Big number', 'other', 0, 12, 42, 58], ['Headline', 'headline', 42, 21, 44, 14], ['Text', 'body', 44, 36, 48, 16], ['Date', 'body', 5, 89, 32, 6]],
  [['Logo', 'logo', 5, 0, 15, 7], ['Headline', 'headline', 14, 30, 74, 20], ['Text', 'body', 20, 55, 62, 14], ['Arcs', 'other', 0, 80, 30, 20]],
  [['Logo', 'logo', 10, 3, 22, 12], ['Headline', 'headline', 8, 28, 82, 20], ['Handle', 'body', 8, 51, 40, 7], ['Arcs', 'other', 55, 64, 45, 36]],
]
const toParts = (rows: PartRow[]): StyleSlidePart[] =>
  rows.map(([label, zone, x, y, width, height]) => ({ label, zone, box: { x: x / 100, y: y / 100, width: width / 100, height: height / 100 } }))

const SETS: Record<StyleVariationLetter, { name: string; description: string; fonts: { heading: string; body: string }; slides: Array<Pick<StyleRoundSlide, 'role' | 'label' | 'parts'> & { file: string }> }> = {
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
    slides: [{ role: 'cover', label: 'Cover', file: 'c-cover' }, { role: 'middle', label: 'Number', file: 'c-number' }, { role: 'middle', label: 'Text', file: 'c-text' }, { role: 'end', label: 'End', file: 'c-end' }]
      .map((slide, index) => ({ ...slide, role: slide.role as StyleRoundSlide['role'], parts: toParts(CLEAN_ARC_PARTS[index]) })),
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
  /** ENG-1562 — versions from notes, per set. Missing on a round kept before refine existed. */
  refines?: Partial<Record<StyleVariationLetter, SampleRefine[]>>
  /** When a version was restored, per set and version: the newest stamp is the one in use. */
  restoredAt?: Partial<Record<StyleVariationLetter, Record<number, number>>>
}

export interface SampleRefine {
  version: number
  fromVersion: number
  notes: StyleRefineNote[]
  startedAt: number
  fails: boolean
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
    // ENG-1562 — a version from notes still painting: one slide every REFINE_SLIDE_SECONDS.
    for (const refine of stored.refines?.[letter] ?? []) {
      const slides = new Set(refine.notes.map((note) => note.slide)).size
      if (!refine.fails) latest = Math.max(latest, refine.startedAt + slides * REFINE_SLIDE_SECONDS * 1000)
    }
  }
  return Math.max(0, Math.round((latest - now) / 1000))
}

/** One version of one set at `now`: its pictures (null until painted), progress and what the after-paint check says. */
interface SampleVersionState {
  version: number
  status: StyleRoundVariation['status']
  files: string[]
  painted: boolean[]
  notes: StyleRefineNote[]
  fromVersion: number | null
  whatChanged: string | null
  unasked: string[]
  error: string | null
  stamp: number
}

function slideList(indexes: number[]): string {
  const n = indexes.map((index) => index + 1)
  return n.length === 1 ? `slide ${n[0]}` : `slides ${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`
}

function versionStates(letter: StyleVariationLetter, stored: StoredSampleRound, now: number): SampleVersionState[] {
  const set = SETS[letter]
  const baseVersion = stored.retriedAt[letter] !== undefined ? 2 : 1
  const { status, painted } = slideStates(letter, stored, now)
  const restored = stored.restoredAt?.[letter] ?? {}
  const states: SampleVersionState[] = [{
    version: baseVersion,
    status,
    files: set.slides.map((slide) => slide.file),
    painted: set.slides.map((_, index) => index < painted),
    notes: [],
    fromVersion: null,
    whatChanged: null,
    unasked: [],
    error: null,
    stamp: restored[baseVersion] ?? stored.retriedAt[letter] ?? stored.approvedAt ?? stored.startedAt,
  }]
  for (const refine of stored.refines?.[letter] ?? []) {
    const from = states.find((state) => state.version === refine.fromVersion) ?? states[0]
    const noted = [...new Set(refine.notes.map((note) => note.slide - 1))].filter((index) => index >= 0 && index < set.slides.length).sort((a, b) => a - b)
    const since = (now - refine.startedAt) / 1000
    const failed = refine.fails && since >= REFINE_FAIL_SECONDS
    const landed = refine.fails ? 0 : Math.min(noted.length, Math.floor(since / REFINE_SLIDE_SECONDS))
    const real = letter === 'C' && refine.fromVersion === 1
    const files = from.files.map((file, index) => (real && noted.includes(index) ? CLEAN_ARC_V2[index] : file))
    const done = !failed && landed >= noted.length
    states.push({
      version: refine.version,
      status: failed ? 'failed' : done ? 'ready' : 'painting',
      files,
      painted: files.map((_, index) => !failed && (!noted.includes(index) || noted.indexOf(index) < landed)),
      notes: refine.notes,
      fromVersion: refine.fromVersion,
      whatChanged: done ? `Repainted ${slideList(noted)} to follow your ${refine.notes.length === 1 ? 'note' : `${refine.notes.length} notes`}.` : null,
      unasked: done && real && noted.includes(1) ? ['a photo of palm trees was added on slide 2'] : [],
      error: failed ? 'The notes could not be turned into changes. Nothing was charged; try again.' : null,
      stamp: restored[refine.version] ?? refine.startedAt + noted.length * REFINE_SLIDE_SECONDS * 1000,
    })
  }
  return states
}

/** The version in use: the ready one stamped last (made or restored), as the engine picks it. */
function currentOf(states: SampleVersionState[]): SampleVersionState {
  const ready = states.filter((state) => state.status === 'ready')
  if (ready.length === 0) return states[states.length - 1]
  return ready.reduce((best, state) => (state.stamp > best.stamp || (state.stamp === best.stamp && state.version > best.version) ? state : best))
}

function sampleVariation(letter: StyleVariationLetter, stored: StoredSampleRound, now: number, show?: number): StyleRoundVariation {
  const set = SETS[letter]
  const states = versionStates(letter, stored, now)
  const current = currentOf(states)
  const shown = (show !== undefined ? states.find((state) => state.version === show) : undefined) ?? current
  const latest = Math.max(...states.map((state) => state.version))
  const base = states[0]
  const versions: StyleRoundVersion[] = states.map((state) => ({
    version: state.version,
    status: state.status,
    isLatest: state.version === latest,
    isCurrent: state.version === current.version,
    notes: state.notes,
    fromVersion: state.fromVersion,
    whatChanged: state.whatChanged,
    unaskedChanges: state.unasked,
    hardToRead: [],
    error: state.error,
    createdAt: new Date(state.stamp).toISOString(),
  }))
  return {
    letter,
    version: shown.version,
    name: set.name,
    description: set.description,
    fonts: set.fonts,
    status: shown.status,
    progress: { done: shown.painted.filter(Boolean).length, total: set.slides.length },
    slides: set.slides.map((slide, index) => ({ role: slide.role, label: slide.label, url: shown.painted[index] ? `${SAMPLE_DIR}/${shown.files[index]}.jpg` : null, ...(slide.parts ? { parts: slide.parts } : {}) })),
    chargeStatus: stored.approvedAt === null ? null : base.status === 'failed' ? 'refunded' : base.status === 'ready' ? 'settled' : 'held',
    adoptedReferenceSetId: stored.adopted?.letter === letter ? stored.adopted.referenceSetId : null,
    error: shown.status === 'failed' ? shown.error : null,
    currentVersion: current.version,
    refineQuote: { usageCents: styleRedoHoldCents() },
    versions,
  }
}

function refinePainting(stored: StoredSampleRound, now: number): boolean {
  return STYLE_VARIATION_LETTERS.some((letter) => versionStates(letter, stored, now).some((state) => state.notes.length > 0 && state.status === 'painting'))
}

export function sampleRoundView(stored: StoredSampleRound, now: number): StyleRound {
  const sinceStart = (now - stored.startedAt) / 1000
  const variations: StyleRoundVariation[] = STYLE_VARIATION_LETTERS.map((letter) => sampleVariation(letter, stored, now))
  const allSettled = variations.every((variation) => variation.versions?.[0]?.status === 'ready' || variation.versions?.[0]?.status === 'failed') && !refinePainting(stored, now)
  // ENG-1767 — a round started with `paintAfterReading` is approved for when the reading lands: it reads
  // until then and never stops at awaiting_approval.
  const stage: StyleRound['stage'] =
    stored.approvedAt === null ? (sinceStart >= READING_SECONDS ? 'awaiting_approval' : 'reading') : now < stored.approvedAt ? 'reading' : allSettled ? 'done' : 'painting'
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
      stage === 'reading' || stored.mode === 'trends'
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

/** ENG-1565 — the real library, with suggestions for a brand that posts Breaking and Explainer stories. */
export function sampleTrendLibrary(): TrendLibrary {
  const size = { width: 1080, height: 1440 }
  return {
    formats: STYLE_TREND_FORMATS.map((format) => ({
      id: format.id,
      name: format.name,
      description: format.description,
      kind: format.kind,
      suggestedTags: [...format.suggestedTags],
      slides: format.slides.map((slide) => ({ role: slide.role, label: slide.label })),
      wireframeUrls: format.slides.map((slide) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trendWireframeSvg(slide, size))}`),
    })),
    suggested: suggestTrendFormats({ tagCounts: { Breaking: 6, Explainer: 4 } }),
  }
}

export function sampleActiveSummary(stored: StoredSampleRound, now: number): ActiveRoundSummary | null {
  const view = sampleRoundView(stored, now)
  if (stored.adopted) return null
  return { id: view.id, mode: view.mode, stage: view.stage, readyCount: view.variations.filter((v) => v.status === 'ready').length, total: view.variations.length, eta: view.eta }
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
        // ENG-1565 — a trends round has nothing to read: it paints from the start. ENG-1767 — with
        // `paintAfterReading`, painting starts as soon as the reading is done.
        approvedAt: input.mode === 'trends' ? clock.now() : input.paintAfterReading ? clock.now() + READING_SECONDS * 1000 : null,
        keep: null,
        leaveOut: null,
        retriedAt: {},
        reference: input.mode === 'trends' ? null : referenceFromInput(input, id),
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
    async startInfo() {
      return {
        quote: { usageCents: styleRoundHoldCents(), minutes: STYLE_ROUND_MINUTES, roundsLeftThisWeek: STYLE_ROUNDS_PER_BRAND_PER_WEEK, resetsAt: new Date(clock.now() + 7 * 86_400_000).toISOString() },
        blocked: null,
      }
    },
    async listTrends() {
      return sampleTrendLibrary()
    },
    async refineVariation(roundId, letter, input) {
      const stored = current(roundId)
      const now = clock.now()
      if (sampleRoundView(stored, now).status === 'running') throw new Error('Wait for the round to finish painting, then pin your notes.')
      const states = versionStates(letter, stored, now)
      const from = states.find((state) => state.version === input.fromVersion)
      if (!from) throw new Error('That version was not found')
      if (from.status !== 'ready') throw new Error('Only a painted version can take notes.')
      if (input.notes.some((note) => note.slide > SETS[letter].slides.length)) throw new Error('A note points at a slide this version does not have.')
      const own = stored.refines?.[letter] ?? []
      const made = states.filter((state) => state.notes.length > 0 && state.status !== 'failed').length
      if (made >= STYLE_REFINES_PER_SET) throw new Error(`This set already has ${STYLE_REFINES_PER_SET} versions from notes. Start a new round for more.`)
      const refine: SampleRefine = {
        version: Math.max(...states.map((state) => state.version)) + 1,
        fromVersion: input.fromVersion,
        notes: input.notes,
        startedAt: now,
        fails: input.notes.some((note) => /\bfail\b/i.test(note.text)),
      }
      const next = { ...stored, refines: { ...stored.refines, [letter]: [...own, refine] } }
      store.write(next)
      return sampleRoundView(next, now)
    },
    async restoreVariation(roundId, letter, version) {
      const stored = current(roundId)
      const now = clock.now()
      const states = versionStates(letter, stored, now)
      if (states.some((state) => state.status === 'painting' && state.notes.length > 0)) throw new Error('Wait for the new version to finish painting.')
      const target = states.find((state) => state.version === version)
      if (!target) throw new Error('That version was not found')
      if (target.status !== 'ready') throw new Error('Only a painted version can be restored.')
      const next = { ...stored, restoredAt: { ...stored.restoredAt, [letter]: { ...stored.restoredAt?.[letter], [version]: now } } }
      store.write(next)
      return sampleRoundView(next, now)
    },
    async readVariationVersion(roundId, letter, version) {
      return sampleVariation(letter, current(roundId), clock.now(), version)
    },
    async cancelRound(roundId) {
      const stored = current(roundId)
      if (stored.approvedAt !== null) throw new Error('Painting has started, so this round can no longer be stopped.')
      store.write(null)
    },
  }
}
