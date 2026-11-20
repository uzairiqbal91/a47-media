/**
 * ENG-1959 — "How it was made" on one Ad review video: the prompt sent, the settings, the reference
 * images, the cost, the shots and captions. Built from the clean clip (the captioned file's
 * `parent_video_id`), the saved plan, and the captioned file's own caption record. Pure: no database
 * or network. Every part is read defensively and shows "Not recorded" rather than a guess.
 */
import { stripCaptionEmoji } from '@/lib/ads/ad-caption-look'

/** One `ai_video_generations` row, as the page needs it. */
export interface MadeClip {
  id: string
  model: string | null
  provider: string | null
  prompt: string | null
  negativePrompt: string | null
  options: unknown
  creditCost: number | null
}

export interface HowItWasMadeInput {
  /** The clean clip, or the saved file itself when it has no parent. Null when neither was found. */
  clip: MadeClip | null
  /** True when `clip` is the saved file's parent (the clean clip before captions). */
  fromParent: boolean
  /** True when the saved file names a parent that couldn't be read. */
  parentMissing: boolean
  /** The saved (captioned) file's options: its burned-in captions and end card. */
  captionedOptions: unknown
  plan: unknown
  /** The clip's vendor cost from `workspace_cost_ledger`; null when not recorded. */
  vendorCostUsd: number | null
  vendorProvider: string | null
  /** Display links for the clip's `options.references`, in order: a signed link, or null. */
  referenceUrls: Array<string | null>
  /** The stored AI check, for its own cost. */
  aiCheck: unknown
}

export interface MadeTimed {
  fromSec: number
  toSec: number
}

export interface HowItWasMade {
  source: 'clean clip' | 'this file' | null
  parentMissing: boolean
  promptSent: string | null
  planPrompt: string | null
  settings: Array<{ label: string; value: string }>
  references: Array<{ label: string; role: string; url: string | null }>
  cost: {
    quoteCents: number | null
    usageCents: number | null
    vendorUsd: number | null
    vendorProvider: string | null
    checkUsd: number | null
    captionsUsd: number | null
  }
  /** Shot times are fitted to the clip's length when the shots were measured on a longer ad. */
  shots: Array<MadeTimed & { action: string; camera: string | null; onScreen: string | null }>
  captions: Array<MadeTimed & { text: string }>
  captionsSource: 'burned in' | 'plan' | null
  spokenLines: Array<MadeTimed & { line: string }>
  offer: string | null
  cta: string | null
  endCard: (MadeTimed & { offer: string | null; cta: string | null }) | null
}

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const fin = (v: unknown): number | null => {
  if (v == null || v === '' || typeof v === 'boolean') return null
  const x = Number(v)
  return Number.isFinite(x) ? x : null
}
const list = (v: unknown): Rec[] => (Array.isArray(v) ? v.map(rec).filter((r): r is Rec => r !== null) : [])
const present = <T>(v: T | null): v is T => v !== null
const round1 = (n: number) => Math.round(n * 10) / 10

function timed(r: Rec): MadeTimed | null {
  const fromSec = fin(r.fromSec ?? r.startSec)
  const toSec = fin(r.toSec ?? r.endSec)
  return fromSec == null || toSec == null ? null : { fromSec, toSec }
}

function timedText<K extends string>(rows: unknown, key: K): Array<MadeTimed & Record<K, string>> {
  return list(rows)
    .map((r) => {
      const t = timed(r)
      const text = str(r[key])
      return t && text ? ({ ...t, [key]: text } as MadeTimed & Record<K, string>) : null
    })
    .filter(present)
}

export const REFERENCE_ROLE_LABELS: Record<string, string> = {
  reference_image: 'Reference image',
  first_frame: 'First frame',
  last_frame: 'Last frame',
}

const onOff = (v: unknown): string => (v === true ? 'On' : v === false ? 'Off' : 'Not recorded')

export function fmtSec(n: number): string {
  return `${round1(n)} s`
}

/** Usage is stored in cents. */
export function fmtCents(n: number | null): string {
  return n == null ? 'Not recorded' : `$${(n / 100).toFixed(2)}`
}

export function buildHowItWasMade(input: HowItWasMadeInput): HowItWasMade {
  const clip = input.clip
  const opts = rec(clip?.options) ?? {}
  const root = rec(input.plan) ?? {}
  const brief = rec(root.brief) ?? {}
  const plan = rec(root.plan) ?? {}
  const prompts = rec(root.prompts) ?? {}
  const adCaptions = rec(rec(input.captionedOptions)?.adCaptions)

  const duration = fin(opts.duration)
  const settings = [
    { label: 'Model', value: str(clip?.model) ?? 'Not recorded' },
    { label: 'Provider', value: str(clip?.provider) ?? input.vendorProvider ?? 'Not recorded' },
    { label: 'Length', value: duration == null ? 'Not recorded' : fmtSec(duration) },
    { label: 'Shape (ratio)', value: str(opts.ratio) ?? str(opts.aspectRatio) ?? 'Not recorded' },
    { label: 'Quality (resolution)', value: str(opts.resolution) ?? 'Not recorded' },
    { label: 'Sound', value: onOff(opts.generate_audio ?? opts.generateAudio) },
    { label: 'Watermark', value: onOff(opts.watermark) },
    { label: 'Negative prompt', value: str(clip?.negativePrompt) ?? str(opts.negative_prompt) ?? 'None' },
  ]

  let imageN = 0
  const references = list(opts.references).map((r, i) => {
    const role = str(r.role)
    return {
      label: (str(r.type) ?? 'image') === 'image' ? `@Image ${++imageN}` : `Reference ${i + 1}`,
      role: role ? (REFERENCE_ROLE_LABELS[role] ?? role) : 'Not recorded',
      url: input.referenceUrls[i] ?? null,
    }
  })

  // Shots measured on the source ad can run longer than the clip; plan_ad fits them to its length.
  const rawShots = list(brief.shots)
    .map((s) => {
      const t = timed(s)
      const action = str(s.action)
      return t && action ? { ...t, action, camera: str(s.camera), onScreen: str(s.onScreen) } : null
    })
    .filter(present)
  const target = fin(plan.durationSec) ?? fin(brief.durationSec)
  const lastEnd = rawShots.reduce((m, s) => Math.max(m, s.toSec), 0)
  const scale = target && lastEnd > target ? target / lastEnd : 1
  const fill = (text: string | null): string | null =>
    text == null
      ? null
      : text
          .replaceAll('{product}', str(brief.product) ?? 'the product')
          .replaceAll('{hook}', str(brief.hook) ?? 'the hook')
          .replaceAll('{cta}', str(brief.cta) ?? 'the call to action')
  // ENG-2007 part 2: a plan_ad plan with no measured shots lists its own beats: the beat's job, then its on-screen line.
  const beatShots = rawShots.length
    ? []
    : list(plan.beats)
        .map((b) => {
          const t = timed(b)
          const job = str(b.job)
          return t && job ? { ...t, action: job, camera: null, onScreen: str(b.onScreen) } : null
        })
        .filter(present)
  const shots = [...rawShots, ...beatShots].map((s) => ({
    fromSec: round1(s.fromSec * scale),
    toSec: round1(s.toSec * scale),
    action: fill(s.action) ?? s.action,
    camera: s.camera,
    onScreen: fill(s.onScreen),
  }))

  // What the viewer sees (the burned-in captions) wins over what the plan asked for.
  // The burn saves `beats` (ENG-2007) and draws them only once its status is `ready`; emoji are left out.
  const burnedBeats =
    adCaptions?.status === 'ready'
      ? list(adCaptions.beats).map((b) => ({ ...b, text: typeof b.text === 'string' ? stripCaptionEmoji(b.text) : b.text }))
      : []
  const burned = timedText(adCaptions?.captions ?? burnedBeats, 'text')
  const planned = timedText(plan.captions, 'text')

  const end = rec(adCaptions?.endCard)
  const endTimes = end ? timed(end) : null
  const endCard = end && endTimes ? { ...endTimes, offer: str(end.offer), cta: str(end.cta) } : null

  return {
    source: clip ? (input.fromParent ? 'clean clip' : 'this file') : null,
    parentMissing: input.parentMissing,
    promptSent: str(clip?.prompt) ?? str(prompts.enhanced),
    planPrompt: str(prompts.plan) ?? str(plan.prompt),
    settings,
    references,
    cost: {
      quoteCents: fin(opts.heldUsageCents),
      usageCents: clip?.creditCost ?? null,
      vendorUsd: input.vendorCostUsd,
      vendorProvider: input.vendorProvider,
      checkUsd: fin(rec(input.aiCheck)?.costUsd),
      captionsUsd: fin(adCaptions?.costUsd),
    },
    shots,
    captions: burned.length ? burned : planned,
    captionsSource: burned.length ? 'burned in' : planned.length ? 'plan' : null,
    // A plan_ad plan keeps its spoken lines on the beats (`line`).
    spokenLines: timedText(Array.isArray(plan.spokenLines) ? plan.spokenLines : plan.beats, 'line'),
    offer: str(brief.offer) ?? str(plan.offer) ?? endCard?.offer ?? null,
    cta: str(brief.cta) ?? str(plan.cta) ?? endCard?.cta ?? null,
    endCard,
  }
}
