/**
 * ENG-1563 — what the reel style round screens talk to (engine ENG-1548, contract in
 * `reel-style-round-contract.ts`). `api` calls the routes under `/brand-kit/reel-style-rounds`;
 * `sample` plays a round from the plan page's five real sample looks, on the clock like the picture
 * round's sample (`style-set-generator-sample.ts`), so the screens can be seen without signing in.
 * The page picks the kind from the env, as for picture rounds.
 */
import type { ReelLookView, ReelRoundStartInfo, ReelRoundView } from '@/lib/brand/reel-style-round-contract'
import { REEL_LOOK_AXIS, REEL_ROUND_LINKS_MAX, REEL_ROUND_LINKS_MIN } from '@/lib/brand/reel-style-round-contract'
import type { StyleVariationLetter } from '@/lib/brand/style-generations'
import type { StyleSetProviderKind } from '@/lib/brand/style-set-generator'
import { RoundAlreadyRunningError } from '@/lib/brand/style-set-generator'
import { REEL_ROUNDS_PER_BRAND_PER_WEEK, styleRoundHoldCents } from '@/lib/usage/prices'

export { REEL_ROUND_LINKS_MAX, REEL_ROUND_LINKS_MIN }

export interface ReelRoundProvider {
  startInfo(): Promise<ReelRoundStartInfo>
  start(links: string[]): Promise<ReelRoundView>
  read(roundId: string): Promise<ReelRoundView>
  adopt(roundId: string, letter: StyleVariationLetter, input: { name: string; useNow: boolean; tags?: string[] }): Promise<{ styleId: string }>
  /** ENG-1855 — fix a finished look with a typed note: a new version renders, then the round reads ready again. */
  revise(roundId: string, letter: StyleVariationLetter, note: string): Promise<ReelRoundView>
}

/** The URL query that holds a reel round's id, beside `?round=` for picture rounds. */
export const REEL_ROUND_PARAM = 'reel'

// The engine's own link rules (`exampleLinks` → `classifyReelSourceUrl`), copied because those live
// beside server-only readers. A test holds the two together.
const INSTAGRAM_HOSTS = new Set(['instagram.com', 'www.instagram.com'])
const TIKTOK_HOSTS = new Set(['tiktok.com', 'www.tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'])
const X_HOSTS = new Set(['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'])
const POST_SEGMENTS = ['p', 'reel', 'reels', 'tv']

/** The link as it is sent: `https://` added when it was pasted without one (the engine needs a full URL). */
export function reelLinkUrl(raw: string): string {
  const text = raw.trim()
  return /^https?:\/\//i.test(text) ? text : `https://${text}`
}

function parse(raw: string): URL | null {
  try {
    return new URL(reelLinkUrl(raw))
  } catch {
    return null
  }
}

const hostOf = (url: URL) => url.hostname.toLowerCase().replace(/\.$/, '')

function isInstagramPost(url: URL): boolean {
  const segments = url.pathname.split('/').filter(Boolean).map((segment) => segment.toLowerCase())
  if (POST_SEGMENTS.includes(segments[0] ?? '') || segments[0] === 'share' || segments[0] === 's') return segments.length >= 2
  // `/<handle>/reel/<code>`, the shape that names its owner.
  return segments.length >= 3 && POST_SEGMENTS.includes(segments[1]!)
}

function isTikTokPost(url: URL): boolean {
  const host = hostOf(url)
  if (host === 'vm.tiktok.com' || host === 'vt.tiktok.com') return url.pathname.length > 1
  return /^\/(?:@[^/]+\/)?(?:video|v)\/\d+/.test(url.pathname) || /^\/t\/[^/]+/.test(url.pathname)
}

const isXPost = (url: URL) => /^\/(?:[A-Za-z0-9_]{1,15}|i(?:\/web)?)\/status(?:es)?\/\d{5,25}(?:\/|$)/.test(url.pathname)

/**
 * Why a pasted link can't be an example reel, or null when it can. The engine checks again
 * (`exampleLinks`); this spares a round trip and says why.
 */
export function reelLinkProblem(raw: string): string | null {
  if (!raw.trim()) return null
  const url = parse(raw)
  if (!url || !/^https?:$/.test(url.protocol)) return 'This isn\'t a link.'
  const host = hostOf(url)
  if (/(^|\.)youtube\.com$|^youtu\.be$/.test(host)) return 'YouTube links can\'t be read. Use Instagram, TikTok or X.'
  if (INSTAGRAM_HOSTS.has(host)) return isInstagramPost(url) ? null : 'Use a link to one Instagram reel or post.'
  if (TIKTOK_HOSTS.has(host)) return isTikTokPost(url) ? null : 'Use a link to one TikTok video.'
  if (X_HOSTS.has(host)) return isXPost(url) ? null : 'Use a link to one post on X.'
  return 'Use an Instagram, TikTok or X link.'
}

export function reelPlatform(raw: string): 'Instagram' | 'TikTok' | 'X' | null {
  const url = parse(raw)
  if (!url) return null
  const host = hostOf(url)
  if (INSTAGRAM_HOSTS.has(host)) return 'Instagram'
  if (TIKTOK_HOSTS.has(host)) return 'TikTok'
  if (X_HOSTS.has(host)) return 'X'
  return null
}

export function isReelRoundWorking(round: Pick<ReelRoundView, 'status'> | null): boolean {
  return round?.status === 'running'
}

export function readyLooks(round: Pick<ReelRoundView, 'looks'>): number {
  return round.looks.filter((look) => look.status === 'ready').length
}

// ─── API ───

async function readJson<T>(res: Response, fallback: string): Promise<T> {
  const json = (await res.json().catch(() => ({}))) as T & { error?: string; roundId?: string }
  if (res.status === 409 && json.roundId) throw new RoundAlreadyRunningError(json.error ?? fallback, json.roundId)
  if (!res.ok) throw new Error(json.error ?? fallback)
  return json
}

export function createApiReelProvider(workspaceId: string): ReelRoundProvider {
  const base = `/api/w/${workspaceId}/brand-kit/reel-style-rounds`
  const read = async (roundId: string) => readJson<ReelRoundView>(await fetch(`${base}/${roundId}`), 'The reel round could not be read.')
  return {
    async startInfo() {
      return readJson<ReelRoundStartInfo>(await fetch(base), 'The reel round could not be read.')
    },
    async start(links) {
      const res = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'reel', links }) })
      const { id } = await readJson<{ id: string }>(res, 'The reel round could not be started.')
      return read(id)
    },
    read,
    async adopt(roundId, letter, input) {
      const res = await fetch(`${base}/${roundId}/variations/${letter}/adopt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
      return readJson<{ styleId: string }>(res, 'The reel style could not be saved.')
    },
    async revise(roundId, letter, note) {
      const res = await fetch(`${base}/${roundId}/variations/${letter}/note`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note }) })
      await readJson<{ version: number }>(res, 'That change could not be made.')
      return read(roundId)
    },
  }
}

// ─── Sample ───

const SAMPLE_DIR = '/style-sets/sample/reels'
const LETTERS: readonly StyleVariationLetter[] = ['A', 'B', 'C']
const SAMPLE_LOOKS: Record<StyleVariationLetter, { name: string; description: string; tall: string; wide: string; notes: string[] }> = {
  A: { name: 'Headline Card', description: 'Full-screen clip, the headline on a white card top left, the brand red on the key figure.', tall: 'Clip full screen; headline card top left.', wide: 'Wide clips fill the height, cropped to the middle.', notes: [] },
  B: { name: 'Dark Caption', description: 'The examples’ dark caption box, set in A47 News type, with a sports label.', tall: 'Clip full screen; dark headline box under the label.', wide: 'Wide clips fill the height, cropped to the middle.', notes: [] },
  C: { name: 'Framed Calendar', description: 'A charcoal page with the clip in a frame and the headline above it.', tall: 'Headline on the page; clip framed in the middle.', wide: 'Same frame: a wide clip fits it without cropping.', notes: [] },
  D: { name: 'Split Story', description: 'Clip on the top 70%, the headline on white below: the 70/30 trend.', tall: 'Clip on the top 70%; headline on the white band below.', wide: 'Wide clips sit in the top band, letterboxed.', notes: ['Wide version: the logo sits on the clip.'] },
  E: { name: 'Night Desk', description: 'A47 News at night: a short red rule, the headline low over the clip.', tall: 'Clip full screen, darkened; headline low with a red rule.', wide: 'Wide clips framed in the middle on charcoal.', notes: [] },
}
/** Seconds after the start: reading ends, planning ends, then one look lands every few seconds. */
const READ_S = 3
const PLAN_S = 6
const LOOK_EVERY_S = 3

export interface StoredSampleReelRound { id: string; links: string[]; startedAt: number; adopted: StyleVariationLetter | null; notes?: Partial<Record<StyleVariationLetter, string>> }
export interface SampleReelStore { read(): StoredSampleReelRound | null; write(round: StoredSampleReelRound | null): void }
const memory: { round: StoredSampleReelRound | null } = { round: null }
const STORAGE_KEY = 'a47.style-set-generator.sample-reel-round'

export function sessionSampleReelStore(): SampleReelStore {
  const storage = typeof window !== 'undefined' ? window.sessionStorage : null
  return {
    read() {
      if (!storage) return memory.round
      try {
        const raw = storage.getItem(STORAGE_KEY)
        return raw ? (JSON.parse(raw) as StoredSampleReelRound) : null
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
        // private mode: the in-memory copy serves this page
      }
    },
  }
}

export function sampleReelRoundView(stored: StoredSampleReelRound, now: number): ReelRoundView {
  const since = (now - stored.startedAt) / 1000
  const landed = since < PLAN_S ? 0 : Math.min(LETTERS.length, Math.floor((since - PLAN_S) / LOOK_EVERY_S) + 1)
  const stage: ReelRoundView['stage'] = since < READ_S ? 'reading' : since < PLAN_S ? 'planning' : landed < LETTERS.length ? 'rendering' : 'done'
  const looks: ReelLookView[] = LETTERS.map((letter, index) => {
    const look = SAMPLE_LOOKS[letter]
    const ready = index < landed
    const file = (role: string) => `${SAMPLE_DIR}/${letter.toLowerCase()}-${role}.jpg`
    return {
      letter,
      axis: REEL_LOOK_AXIS[letter],
      name: since < PLAN_S ? '' : look.name,
      description: since < PLAN_S ? '' : look.description,
      status: ready ? 'ready' : stage === 'rendering' && index === landed ? 'painting' : 'queued',
      layout: { tall: look.tall, wide: look.wide },
      // The sample has stills only; the engine renders an 8 s and a 6 s reel on the brand's own clip.
      sample: {
        tall: null,
        wide: null,
        stills: (['opening', 'middle', 'end'] as const).map((role) => ({ role, url: ready ? file(role) : null })),
      },
      checks: { safeZone: look.notes.length > 0 ? 'flagged' : 'pass', overlaps: 'pass', notes: ready ? look.notes : [] },
      chargeStatus: ready ? 'settled' : 'held',
      adoptedStyleId: stored.adopted === letter ? `sample-reel-style-${letter.toLowerCase()}` : null,
      error: null,
      version: stored.notes?.[letter] ? 2 : 1,
      note: stored.notes?.[letter] ?? null,
      notice: null,
    }
  })
  return {
    id: stored.id,
    kind: 'reel',
    status: stage === 'done' ? 'ready' : 'running',
    stage,
    error: null,
    // The sample "can't read" a private TikTok, so the skipped-example line can be seen.
    examples: stored.links.map((url) => ({ url, error: /tiktok\.com/.test(url) ? 'This reel is private, so it was skipped.' : null })),
    quote: { usageCents: styleRoundHoldCents(), minutes: 4, roundsLeftThisWeek: REEL_ROUNDS_PER_BRAND_PER_WEEK - 1 },
    eta: stage === 'done' ? null : { secondsLeft: Math.max(5, Math.round(PLAN_S + LETTERS.length * LOOK_EVERY_S - since)) },
    looks,
    learned: since < READ_S ? [] : ['Opens with: Title over the footage (4.0 s)', 'Main video screen: the speaker full screen, a small subtitle in the middle', 'End card: the show\'s name on white'],
    leftOut: since < READ_S ? [] : ['Another outlet\'s sponsor logos'],
    madeByUs: since < READ_S ? [] : ['reel_photo'],
    onStock: false,
  }
}

export function createSampleReelProvider(
  store: SampleReelStore = sessionSampleReelStore(),
  clock: { now(): number } = { now: () => Date.now() },
): ReelRoundProvider {
  const current = (roundId: string) => {
    const stored = store.read()
    if (!stored || stored.id !== roundId) throw new Error('That round is not here any more. Start a new one.')
    return stored
  }
  return {
    async startInfo() {
      return { active: null, quote: { usageCents: styleRoundHoldCents(), minutes: 4, roundsLeftThisWeek: REEL_ROUNDS_PER_BRAND_PER_WEEK - 1, resetsAt: new Date(clock.now() + 4 * 86_400_000).toISOString() }, blocked: null, hasSampleClip: true }
    },
    async start(links) {
      const stored: StoredSampleReelRound = { id: `sample-reel-${clock.now().toString(36)}`, links, startedAt: clock.now(), adopted: null }
      store.write(stored)
      return sampleReelRoundView(stored, clock.now())
    },
    async read(roundId) {
      return sampleReelRoundView(current(roundId), clock.now())
    },
    async adopt(roundId, letter) {
      const stored = current(roundId)
      store.write({ ...stored, adopted: letter })
      return { styleId: `sample-reel-style-${letter.toLowerCase()}` }
    },
    async revise(roundId, letter, note) {
      const stored = current(roundId)
      const next = { ...stored, notes: { ...stored.notes, [letter]: note } }
      store.write(next)
      return sampleReelRoundView(next, clock.now())
    },
  }
}

export function createReelRoundProvider(kind: StyleSetProviderKind, workspaceId: string): ReelRoundProvider {
  return kind === 'api' ? createApiReelProvider(workspaceId) : createSampleReelProvider()
}
