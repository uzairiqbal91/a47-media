/**
 * ENG-2015 — the pure parts of an AI check trace: the plan pieces the checker is given, and reading
 * a saved run's "what it was given" back for the page. No database, network or Node code here.
 */

/** The parts of a `plan_ad` plan the checker is given. */
export interface AdReviewPlan {
  hookLine: string | null
  /** ENG-2261 — `line` is what the plan has said aloud in that shot, when it has a spoken line. */
  shots: Array<{ startSec: number; endSec: number; action: string | null; onScreen: string | null; line?: string | null }>
  captions: Array<{ startSec: number; endSec: number; text: string }>
  /** ENG-2261 — the brand's ad lessons in force when the video is checked. */
  lessons?: string[]
  /** ENG-2261 — the brand's bans in force, in plain words ("No emoji in on-screen text"). */
  bans?: string[]
}

/**
 * ENG-2379 — what each shot was meant to show, read back from the video prompt. A kept plan stores
 * each beat's job ("hook", "demo") but not its action; the prompt's timeline has it, one line per
 * shot: `0-3s: Close on her hands. She presses the cup onto her palm… They say: "…"`. The spoken
 * line and the image reference are left out (the beat keeps the line). The last shot stops at the
 * first of `stops` (what the prompt says after its timeline). Null for a shot not found.
 */
export function shotActionsFromPrompt(
  prompt: unknown,
  beats: ReadonlyArray<{ startSec: number; endSec: number }>,
  stops: readonly string[] = [],
): Array<string | null> {
  if (typeof prompt !== 'string' || !prompt) return beats.map(() => null)
  const marks = beats.map((b) => `${b.startSec}-${b.endSec}s: `)
  const starts = marks.map((mark) => prompt.indexOf(mark))
  return beats.map((_, i) => {
    const at = starts[i]
    if (at < 0) return null
    const from = at + marks[i].length
    const later = starts.filter((start) => start > at)
    let end = later.length ? Math.min(...later) : prompt.length
    for (const stop of stops) {
      const found = prompt.indexOf(stop, from)
      if (found >= 0 && found < end) end = found
    }
    const action = prompt
      .slice(from, end)
      .replace(/\s*They say: "[^"]*"/g, '')
      .replace(/\s*Uses @Image \d+\./g, '')
      .trim()
    return action || null
  })
}

/** What one run of the checker was given, as saved in `ad_check_runs.input`. */
export interface AdCheckRunInput {
  platform: string
  durationSeconds: number | null
  hasAudio: boolean | null
  brandBlock: string
  plan: AdReviewPlan | null
  /** Lessons in force (the plan's lessons, ENG-2261). Empty on runs saved before ENG-2264. */
  lessons: string[]
  /** Storage paths of the product photos it compared (ENG-2260). Empty on runs saved before ENG-2264. */
  productPhotos: string[]
  /** ENG-2264 — the shared "never" list in force (ENG-2006). Left out: none was given. */
  neverList?: string[]
  /** The exact user message sent with the video. */
  userText: string
  /** ENG-2015 — the close-together frames sent with the video for visual quality. Null: none. */
  motion?: { fps: number; sheets: number } | null
  /** ENG-2037 — which mode's question it was asked. Left out on runs saved before Reel mode: an ad. */
  mode?: 'ad' | 'reel'
}

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : null)
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const strings = (v: unknown[]): string[] => v.filter((s): s is string => typeof s === 'string')

/**
 * ENG-2261 — a source ad's shots keep the recipe's `{hook}`, `{product}`, `{offer}` and `{cta}` slots.
 * They are filled from the brief, so the checker reads what the ad was meant to say. A slot the brief
 * leaves empty stays as it was.
 */
export function fillPlanSlots(value: string | null, brief: Rec | null): string | null {
  if (!value) return value
  return value.replace(/\{(hook|product|offer|cta)\}/g, (slot, key: string) => text(brief?.[key]) ?? slot)
}

/**
 * The hook line, shots and captions from a saved `ad_test_videos.plan` (the ENG-1959 shape:
 * `{ brief: { hook, shots }, plan: { captions } }`). Null when none of them is there.
 */
export function planForReview(saved: unknown): AdReviewPlan | null {
  const root = rec(saved)
  if (!root) return null
  const brief = rec(root.brief)
  const plan = rec(root.plan)
  const hookLine = text(brief?.hook) ?? text(rec(plan?.beats && Array.isArray(plan.beats) ? plan.beats[0] : null)?.onScreen)
  const shots = (Array.isArray(brief?.shots) ? brief.shots : []).flatMap((s) => {
    const r = rec(s)
    const startSec = fin(r?.startSec)
    const endSec = fin(r?.endSec)
    if (!r || startSec == null || endSec == null) return []
    return [{ startSec, endSec, action: fillPlanSlots(text(r.action), brief), onScreen: fillPlanSlots(text(r.onScreen), brief) }]
  })
  const captions = (Array.isArray(plan?.captions) ? plan.captions : []).flatMap((c) => {
    const r = rec(c)
    const startSec = fin(r?.startSec)
    const endSec = fin(r?.endSec)
    const t = text(r?.text)
    if (startSec == null || endSec == null || !t) return []
    return [{ startSec, endSec, text: t }]
  })
  if (!hookLine && shots.length === 0 && captions.length === 0) return null
  return { hookLine, shots, captions }
}

/** The `ad_check_runs` row for one run. A new row every time: a re-run never replaces an old one. */
export function checkRunRow(params: {
  videoId: string
  workspaceId: string
  input: AdCheckRunInput
  /** The parsed `AdReview` (or any stored result with `v`, `promptHash`, `model`, `costUsd`, `attempts`). */
  result: { v: number; promptHash: string; model: string | null; costUsd: number | null; attempts: number }
  rawAnswers: string[]
}) {
  return {
    ad_test_video_id: params.videoId,
    client_workspace_id: params.workspaceId,
    check_version: params.result.v,
    prompt_hash: params.result.promptHash,
    model: params.result.model,
    input: params.input,
    result: params.result,
    raw_answers: params.rawAnswers,
    cost_usd: params.result.costUsd,
    attempts: params.result.attempts,
  }
}

/**
 * ENG-2265 — a table or column that doesn't exist yet (production before a migration). Only these
 * errors mean "not set up yet"; any other error is a real fault and is reported as one.
 */
export function isMissingSchema(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false
  if (error.code && ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error.code)) return true
  return /does not exist|could not find the .* (table|column)/i.test(error.message ?? '')
}

/** A saved run's input, read defensively. Missing parts read as not given. */
export function parseRunInput(value: unknown): AdCheckRunInput | null {
  const r = rec(value)
  if (!r) return null
  const plan = rec(r.plan)
  return {
    platform: text(r.platform) ?? 'unknown',
    durationSeconds: fin(r.durationSeconds),
    hasAudio: typeof r.hasAudio === 'boolean' ? r.hasAudio : null,
    brandBlock: text(r.brandBlock) ?? '',
    plan: plan
      ? {
          hookLine: text(plan.hookLine),
          shots: Array.isArray(plan.shots) ? (plan.shots as AdReviewPlan['shots']) : [],
          captions: Array.isArray(plan.captions) ? (plan.captions as AdReviewPlan['captions']) : [],
          ...(Array.isArray(plan.lessons) ? { lessons: strings(plan.lessons) } : {}),
          ...(Array.isArray(plan.bans) ? { bans: strings(plan.bans) } : {}),
        }
      : null,
    lessons: Array.isArray(r.lessons) ? strings(r.lessons) : [],
    productPhotos: Array.isArray(r.productPhotos) ? strings(r.productPhotos) : [],
    ...(Array.isArray(r.neverList) ? { neverList: strings(r.neverList) } : {}),
    userText: text(r.userText) ?? '',
    motion: motionOf(r.motion),
    ...(r.mode === 'reel' ? { mode: 'reel' as const } : {}),
  }
}

function motionOf(value: unknown): { fps: number; sheets: number } | null {
  const m = rec(value)
  const fps = fin(m?.fps)
  const sheets = fin(m?.sheets)
  return fps != null && sheets != null ? { fps, sheets } : null
}
