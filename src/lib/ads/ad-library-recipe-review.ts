import { z } from 'zod'
import { AD_VERDICTS, type AdVerdict } from './ad-review-view'

/**
 * ENG-1942 — approve recipes. Staff mark each competitor ad's recipe (ENG-1881 `ad_breakdowns`)
 * Keep, Fix or Drop, with a comment, in `ad_recipe_reviews` (append only; the newest row is the
 * verdict). Only a kept recipe goes to the ad planner (plan_ad).
 *
 * Fix in v1 = edit the recipe's "our version" lines (hook, problem, CTA, script, on-screen text) plus
 * a comment. Every review row stores the lines as they stand after it, so the newest row alone says
 * what was approved. Lines can only change with Fix; staff then press Keep to approve them.
 *
 * Pure: no I/O, so it is unit tested and safe to import from a client component's types.
 */

export const RECIPE_COMMENT_MAX = 4000
export const RECIPE_LINE_MAX = { hook: 200, problem: 200, cta: 120, script: 300, onScreen: 300 } as const

export interface TimedLine {
  startSec: number | null
  endSec: number | null
}
export interface RecipeLines {
  hook: string | null
  problem: string | null
  cta: string | null
  script: Array<TimedLine & { line: string }>
  onScreen: Array<TimedLine & { text: string }>
}

export interface RecipeReview {
  id: string
  adItemId: string
  verdict: AdVerdict
  comment: string
  lines: RecipeLines | null
  recipeUpdatedAt: string
  reviewerName: string | null
  createdAt: string
}

/** kept = approved for the ad planner. stale = kept, but the recipe was rebuilt after that Keep. */
export type RecipeApproval = 'kept' | 'fix' | 'drop' | 'stale' | 'none'

export const RECIPE_APPROVAL_LABELS: Record<RecipeApproval, string> = {
  kept: 'Kept',
  fix: 'Fix',
  drop: 'Drop',
  stale: 'Check again',
  none: 'Not checked',
}

type Obj = Record<string, unknown>
const asObj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const asText = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const asNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const asList = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x): x is Obj => Boolean(x) && typeof x === 'object') : [])

/** The recipe's own "our version" lines. */
export function recipeLines(recipe: Obj): RecipeLines {
  const ov = asObj(recipe.ourVersion)
  return {
    hook: asText(ov.hook),
    problem: asText(ov.problem),
    cta: asText(ov.cta),
    script: asList(ov.script).flatMap((l) =>
      asText(l.line) ? [{ startSec: asNum(l.startSec), endSec: asNum(l.endSec), line: String(l.line) }] : [],
    ),
    onScreen: asList(ov.onScreen).flatMap((l) =>
      asText(l.text) ? [{ startSec: asNum(l.startSec), endSec: asNum(l.endSec), text: String(l.text) }] : [],
    ),
  }
}

/** A stored `lines` value, or null when it isn't one. */
export function parseStoredLines(v: unknown): RecipeLines | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  return recipeLines({ ourVersion: v })
}

/** The lines in force now: the newest review's, else the recipe's own. */
export function currentLines(recipe: Obj, latest: RecipeReview | null): RecipeLines {
  return latest?.lines ?? recipeLines(recipe)
}

/** The recipe with its "our version" lines replaced. Every other field is kept. */
export function applyLines(recipe: Obj, lines: RecipeLines): Obj {
  const ov = asObj(recipe.ourVersion)
  return { ...recipe, ourVersion: { ...ov, hook: lines.hook, problem: lines.problem, cta: lines.cta, script: lines.script, onScreen: lines.onScreen } }
}

const sameLines = (a: RecipeLines, b: RecipeLines) =>
  a.hook === b.hook &&
  a.problem === b.problem &&
  a.cta === b.cta &&
  a.script.length === b.script.length &&
  a.script.every((l, i) => l.line === b.script[i].line) &&
  a.onScreen.length === b.onScreen.length &&
  a.onScreen.every((l, i) => l.text === b.onScreen[i].text)

/** Whether the recipe may go to the ad planner, from its newest review and its current `updated_at`. */
export function approvalOf(latest: RecipeReview | null, recipeUpdatedAt: string | null): RecipeApproval {
  if (!latest) return 'none'
  if (latest.verdict !== 'keep') return latest.verdict
  if (!recipeUpdatedAt) return 'stale'
  return new Date(latest.recipeUpdatedAt).getTime() === new Date(recipeUpdatedAt).getTime() ? 'kept' : 'stale'
}

/** Newest review per ad. Reviews must be newest first. */
export function latestRecipeReviewByAd(reviews: RecipeReview[]): Map<string, RecipeReview> {
  const out = new Map<string, RecipeReview>()
  for (const r of reviews) if (!out.has(r.adItemId)) out.set(r.adItemId, r)
  return out
}

const formSchema = z.object({
  adItemId: z.string().uuid(),
  verdict: z.enum(AD_VERDICTS),
  comment: z.string().max(RECIPE_COMMENT_MAX),
  basedOn: z.union([z.string().uuid(), z.literal('')]),
})

export type RecipeReviewForm = {
  adItemId: string
  verdict: AdVerdict
  comment: string
  /** The newest review id the form was shown with ('' when there was none). */
  basedOn: string
}

export type RecipeFormResult = { ok: true; value: RecipeReviewForm } | { ok: false; error: string }

/** Reads the choices. Who reviews and which recipe version comes from the server, never the form. */
export function parseRecipeReviewForm(form: FormData): RecipeFormResult {
  const parsed = formSchema.safeParse({
    adItemId: String(form.get('adItemId') ?? ''),
    verdict: String(form.get('verdict') ?? ''),
    comment: String(form.get('comment') ?? '').trim(),
    basedOn: String(form.get('basedOn') ?? ''),
  })
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0]
    if (field === 'verdict') return { ok: false, error: 'Pick Keep, Fix or Drop.' }
    if (field === 'comment') return { ok: false, error: `Keep the comment under ${RECIPE_COMMENT_MAX} characters.` }
    return { ok: false, error: 'This recipe could not be found.' }
  }
  const { verdict, comment } = parsed.data
  if (verdict !== 'keep' && !comment) return { ok: false, error: `Add a comment: say what to ${verdict === 'fix' ? 'fix' : 'drop it for'}.` }
  return { ok: true, value: { ...parsed.data, verdict } }
}

/**
 * The lines after this review: the current lines with any edits from the form. A field left out of
 * the form keeps its current text; an emptied hook, problem or CTA becomes null; an emptied script
 * or on-screen line is removed. v1 can't add lines or change their timing.
 */
export function editedLines(current: RecipeLines, form: FormData): { lines: RecipeLines; changed: boolean } | { error: string } {
  const field = (name: string, now: string | null, max: number): string | null | { error: string } => {
    const v = form.get(name)
    if (v == null) return now
    const t = String(v).replace(/\s+/g, ' ').trim()
    if (t.length > max) return { error: `Keep each line under ${max} characters.` }
    return t || null
  }
  const isErr = (v: unknown): v is { error: string } => Boolean(v) && typeof v === 'object'
  const hook = field('line.hook', current.hook, RECIPE_LINE_MAX.hook)
  const problem = field('line.problem', current.problem, RECIPE_LINE_MAX.problem)
  const cta = field('line.cta', current.cta, RECIPE_LINE_MAX.cta)
  for (const v of [hook, problem, cta]) if (isErr(v)) return v
  const script: RecipeLines['script'] = []
  for (const [i, l] of current.script.entries()) {
    const v = field(`line.script.${i}`, l.line, RECIPE_LINE_MAX.script)
    if (isErr(v)) return v
    if (v) script.push({ ...l, line: v })
  }
  const onScreen: RecipeLines['onScreen'] = []
  for (const [i, l] of current.onScreen.entries()) {
    const v = field(`line.onScreen.${i}`, l.text, RECIPE_LINE_MAX.onScreen)
    if (isErr(v)) return v
    if (v) onScreen.push({ ...l, text: v })
  }
  const lines: RecipeLines = { hook: hook as string | null, problem: problem as string | null, cta: cta as string | null, script, onScreen }
  return { lines, changed: !sameLines(lines, current) }
}
