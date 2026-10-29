/**
 * ENG-1548 — a reel style round: read the example reels, plan five looks, render each as a real
 * sample on the brand's own clips, save the one that was chosen as a video style.
 *
 * The round is a `brand_style_generations` row of kind `reel` and its looks are `brand_style_variations`
 * (version 1 only), so a reel round and a picture round share one lock per brand and the three
 * rounds a week. Each look is held, then settled at its share of the round's real cost × 2.25, by
 * the picture sets' helpers (`runChargedPaint`). A look whose render fails is refunded.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'

import { callOpenRouterWithFinishReason, GEMINI_FLASH_LATEST_MODEL, parseAIResponse, type OpenRouterCompletion } from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { staffStillAuthorised } from '@/lib/brand/style-generation-access'
import { runChargedPaint } from '@/lib/brand/style-generation-charge'
import { STYLE_LETTERS, type StyleLetter } from '@/lib/brand/style-generation-contract'
import { alreadyRunning, ALREADY_RUNNING, releaseStaleRound, StyleRoundRefusal, type StyleGenerationJob } from '@/lib/brand/style-generation-run'
import { findRunningStyleGeneration } from '@/lib/brand/style-generation-store'
import {
  REEL_LOOK_AXIS,
  REEL_SAMPLE_SECONDS,
  reelRenderStateSchema,
  reelRoundInputsSchema,
  type ReelLookChecks,
  type ReelLookView,
  type ReelRenderState,
  type ReelRoundActive,
  type ReelRoundInputs,
  type ReelRoundStartInfo,
  type ReelRoundView,
  type ReelSampleClip,
  type StartReelRoundBody,
} from '@/lib/brand/reel-style-round-contract'
import {
  checkReelLook,
  compileReelLook,
  defaultRecipe,
  describeLayouts,
  layoutOfPage,
  learnedLook,
  reelLookRecipeSchema,
  REEL_LAYOUTS,
  REEL_WIDE_LAYOUTS,
  RECIPE_COLOURS,
  type ReelLayout,
  type ReelLookRecipe,
} from '@/lib/brand/reel-style-looks'
import { ffmpegBinaryPath, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { renderKitVideoPage, type KitVideoClip } from '@/lib/clip-reel/kit-video-page'
import { fetchKeptSource } from '@/lib/clip-reel/prepare-reel'
import { loadReelBranding } from '@/lib/clip-reel/reel-brand'
import type { SpokenWord } from '@/lib/clip-reel/reel-subtitles'
import { videoKitSchema, KIT_FONT_FAMILIES, type VideoKit } from '@/lib/clip-reel/video-kit'
import { ensureVideoKitFonts } from '@/lib/clip-reel/video-kit-fonts'
import { kitFromPages, luminance } from '@/lib/clip-reel/video-kit-learn'
import { readReel, VIDEO_STYLE_LEARN_OPERATION, type ExampleRead, type ExampleReadDeps } from '@/lib/clip-reel/video-kit-learn-links'
import { confirmVideoKit, saveLearnedVideoKit, setVideoKitDefault } from '@/lib/clip-reel/video-kit-store'
import { classifyReelSourceUrl } from '@/lib/ingest/social-post-media'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { quoteStyleRound, STYLE_SET_CHARGE_INDETERMINATE_KIND, styleSetDedupeKey } from '@/lib/usage/style-set-billing'

const execFileAsync = promisify(execFile)

/** The planner's call, in the cost ledger (its cost is in the looks' settle). */
export const REEL_ROUND_PLAN_OPERATION = 'reel_style_round_plan'
/** Shown before a round: reading 3 reels, then five looks one after another, took 3¾ min on staging (28 Oct). */
export const REEL_ROUND_MINUTES = 5
/** Where samples are kept: the kept clips' private bucket, read through signed links. */
const SAMPLE_BUCKET = 'ai_videos'
const SIGNED_SECONDS = 60 * 60
const PLACEHOLDER_HEADLINE = 'Your headline sits here, in this style'
/** The sample's subtitles show the look only: these words are never presented as said. */
const SAMPLE_SUBTITLE_WORDS = 'This is how spoken words show up in this style'
const NO_SAMPLE_CLIP = 'This brand has no kept clip to show the samples on yet. Make one morning reel first, then try again.'
const STAFF_ONLY = 'Only the A47 team can generate reel styles.'

type Service = SupabaseClient

// ── The round's rows ─────────────────────────────────────────────────────────────────────────────

export interface ReelRoundRow {
  id: string
  workspaceId: string
  brandKitId: string
  status: 'running' | 'ready' | 'failed'
  createdBy: string | null
  createdAt: string
  updatedAt: string
  inputs: ReelRoundInputs
}

const ROUND_COLUMNS = 'id, client_workspace_id, brand_kit_id, status, created_by, created_at, updated_at, inputs'

function roundFrom(db: Record<string, unknown>): ReelRoundRow {
  const inputs = reelRoundInputsSchema.safeParse(db.inputs)
  if (!inputs.success) throw new Error('reel style rounds: the round could not be read')
  return {
    id: db.id as string,
    workspaceId: db.client_workspace_id as string,
    brandKitId: db.brand_kit_id as string,
    status: db.status as ReelRoundRow['status'],
    createdBy: (db.created_by as string | null) ?? null,
    createdAt: db.created_at as string,
    updatedAt: db.updated_at as string,
    inputs: inputs.data,
  }
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export async function readReelRound(service: Service, workspaceId: string, roundId: string): Promise<ReelRoundRow | null> {
  if (!UUID.test(workspaceId) || !UUID.test(roundId)) return null
  const { data, error } = await service.from('brand_style_generations').select(ROUND_COLUMNS)
    .eq('id', roundId).eq('client_workspace_id', workspaceId).eq('kind', 'reel').maybeSingle()
  if (error) throw new Error(`reel style rounds: could not read the round: ${error.message}`)
  return data ? roundFrom(data as Record<string, unknown>) : null
}

export async function findRunningReelRound(service: Service, workspaceId: string): Promise<ReelRoundRow | null> {
  if (!UUID.test(workspaceId)) return null
  const { data, error } = await service.from('brand_style_generations').select(ROUND_COLUMNS)
    .eq('client_workspace_id', workspaceId).eq('kind', 'reel').eq('status', 'running')
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw new Error(`reel style rounds: could not look for a running round: ${error.message}`)
  return data ? roundFrom(data as Record<string, unknown>) : null
}

/** Writes only while the row still has `updatedAt` (when given). False: another write got there first. */
async function saveRound(service: Service, round: ReelRoundRow, inputs: ReelRoundInputs, status: ReelRoundRow['status'], ifUpdatedAt?: string): Promise<boolean> {
  let query = service.from('brand_style_generations')
    .update({ inputs: reelRoundInputsSchema.parse(inputs), status, updated_at: new Date().toISOString() })
    .eq('id', round.id).eq('client_workspace_id', round.workspaceId).eq('kind', 'reel')
  if (ifUpdatedAt) query = query.eq('updated_at', ifUpdatedAt)
  const { data, error } = await query.select('id').maybeSingle()
  if (error) throw new Error(`reel style rounds: could not update the round: ${error.message}`)
  return Boolean(data)
}

interface LookRow {
  id: string
  letter: StyleLetter
  version: number
  spec: { kind?: string; kit?: unknown; recipe?: unknown; name?: string; description?: string } | null
  paint_state: unknown
  charge_status: ReelLookView['chargeStatus']
  adopted_reel_style_id: string | null
}

async function listLooks(service: Service, roundId: string): Promise<LookRow[]> {
  const { data, error } = await service.from('brand_style_variations')
    .select('id, letter, version, spec, paint_state, charge_status, adopted_reel_style_id')
    .eq('generation_id', roundId).eq('version', 1).order('letter', { ascending: true })
  if (error) throw new Error(`reel style rounds: could not read the looks: ${error.message}`)
  return (data ?? []) as LookRow[]
}

function stateOf(row: LookRow | undefined): ReelRenderState | null {
  const parsed = reelRenderStateSchema.safeParse(row?.paint_state)
  return parsed.success ? parsed.data : null
}

/** The look row is this round's (the round was read in its workspace first). */
async function saveState(service: Service, roundId: string, lookId: string, state: ReelRenderState): Promise<void> {
  const { error } = await service.from('brand_style_variations')
    .update({ paint_state: reelRenderStateSchema.parse(state), updated_at: new Date().toISOString() })
    .eq('id', lookId).eq('generation_id', roundId)
  if (error) throw new Error(`reel style rounds: could not store the look's progress: ${error.message}`)
}

async function loadRound(service: Service, job: StyleGenerationJob): Promise<ReelRoundRow> {
  const round = await readReelRound(service, job.workspaceId, job.generationId)
  if (!round) throw new StyleRoundRefusal('That round was not found', 404)
  return round
}

async function failRound(service: Service, round: ReelRoundRow, error: string): Promise<void> {
  await saveRound(service, round, { ...round.inputs, stage: 'done', error }, 'failed')
}

// ── Starting a round ─────────────────────────────────────────────────────────────────────────────

/**
 * The brand's clips the samples are drawn on: its newest kept tall clip and wide clip. A brand with
 * only one shape shows the other sample on it too (a tall clip's middle band stands in for a wide one).
 */
export async function pickSampleClips(service: Service, workspaceId: string): Promise<ReelRoundInputs['samples'] | null> {
  const { data, error } = await service.from('editorial_video_candidates')
    .select('id, headline, source_storage_path, source_storage_provider, source_width, source_height, source_seconds, window_start, window_end')
    .eq('client_workspace_id', workspaceId)
    .not('source_storage_path', 'is', null)
    .not('source_width', 'is', null)
    .not('source_height', 'is', null)
    .order('created_at', { ascending: false })
    .limit(40)
  if (error) throw new Error(`reel style rounds: could not read the brand's clips: ${error.message}`)
  type Row = { id: string; headline: string | null; source_storage_path: string; source_storage_provider: string | null; source_width: number; source_height: number; source_seconds: number | string | null; window_start: number | string | null; window_end: number | string | null }
  const rows = ((data ?? []) as Row[]).filter((row) => row.source_width > 0 && row.source_height > 0)
  const num = (v: number | string | null) => (v == null ? null : Number(v))
  const sample = (row: Row, seconds: number): ReelSampleClip | null => {
    const start = Math.max(0, num(row.window_start) ?? 0)
    const last = num(row.window_end) ?? num(row.source_seconds) ?? start + seconds
    const end = Math.min(last, start + seconds)
    if (!(end - start >= 2)) return null
    return {
      candidateId: row.id,
      storagePath: row.source_storage_path,
      storageProvider: row.source_storage_provider ?? 'supabase',
      width: row.source_width,
      height: row.source_height,
      startSeconds: start,
      endSeconds: end,
    }
  }
  const tallRow = rows.find((row) => row.source_height > row.source_width && sample(row, REEL_SAMPLE_SECONDS.tall))
  const wideRow = rows.find((row) => row.source_width / row.source_height >= 1.2 && sample(row, REEL_SAMPLE_SECONDS.wide))
  const first = tallRow ?? wideRow
  if (!first) return null
  const tall = sample(first, REEL_SAMPLE_SECONDS.tall)!
  let wide: ReelSampleClip
  if (wideRow) wide = sample(wideRow, REEL_SAMPLE_SECONDS.wide)!
  else {
    // The middle 16:9 band of the tall clip, as wide footage.
    const height = Math.min(1, (first.source_width * 9) / 16 / first.source_height)
    wide = { ...sample(first, REEL_SAMPLE_SECONDS.wide)!, band: { y: (1 - height) / 2, height } }
  }
  return { tall, wide, headline: first.headline?.replace(/\s+/g, ' ').trim().slice(0, 160) || PLACEHOLDER_HEADLINE }
}

/** A running round of either kind blocks a new one, unless it is stuck: then it is closed. The blocker's id, else null. */
export async function blockingRound(service: Service, workspaceId: string, now: number): Promise<string | null> {
  const picture = await findRunningStyleGeneration(service, workspaceId)
  if (picture && !(await releaseStaleRound(service, picture, now))) return picture.id
  const reel = await findRunningReelRound(service, workspaceId)
  if (reel && !(await releaseStaleReelRound(service, reel, now))) return reel.id
  return null
}

async function brandKitIdOf(service: Service, workspaceId: string): Promise<string> {
  const { data, error } = await service.from('client_workspaces').select('brand_kit_id').eq('id', workspaceId).maybeSingle()
  if (error) throw new Error(`reel style rounds: could not read the brand kit: ${error.message}`)
  const id = (data as { brand_kit_id?: string | null } | null)?.brand_kit_id
  if (!id) throw new StyleRoundRefusal('The brand kit was not found', 404)
  return id
}

/** One link per post, as pasted: Instagram, TikTok or X video posts only. */
export function exampleLinks(links: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of links) {
    const url = raw.trim()
    const target = classifyReelSourceUrl(url)
    if (!target.ok || target.platform === 'youtube') throw new StyleRoundRefusal(`This link is not an Instagram, TikTok or X video post: ${url}`, 400)
    if (seen.has(url)) continue
    seen.add(url)
    out.push(url)
  }
  if (out.length < 2) throw new StyleRoundRefusal('Add at least 2 different example reels.', 400)
  return out
}

export async function openReelRound(
  service: Service,
  input: { workspaceId: string; actorUserId: string; body: StartReelRoundBody; now?: number },
): Promise<{ id: string; quote: ReelRoundInputs['quote'] }> {
  const now = input.now ?? Date.now()
  const blocking = await blockingRound(service, input.workspaceId, now)
  if (blocking) throw alreadyRunning(blocking)
  const links = exampleLinks(input.body.links)
  // The clips are checked before the round exists: a brand with none must not wait for a refusal.
  const samples = await pickSampleClips(service, input.workspaceId)
  if (!samples) throw new StyleRoundRefusal(NO_SAMPLE_CLIP, 400)
  const quote = await quoteStyleRound(service, { workspaceId: input.workspaceId, actorUserId: input.actorUserId, now, kind: 'reel' })
  if (quote.blocked) throw new StyleRoundRefusal(quote.blocked.message, 429)
  const brandKitId = await brandKitIdOf(service, input.workspaceId)
  const inputs: ReelRoundInputs = reelRoundInputsSchema.parse({
    version: 1,
    kind: 'reel',
    stage: 'reading',
    links,
    examples: links.map((url) => ({ url })),
    samples,
    learned: null,
    learnedNotes: [],
    quote: { usageCents: quote.usageCents, minutes: REEL_ROUND_MINUTES, roundsLeftThisWeek: Math.max(0, quote.roundsLeftThisWeek - 1) },
    runOnA47: input.body.runOnA47 === true,
    error: null,
  })
  const { data, error } = await service.from('brand_style_generations').insert({
    client_workspace_id: input.workspaceId,
    brand_kit_id: brandKitId,
    kind: 'reel',
    inputs,
    status: 'running',
    paid_by: quote.billing.paidBy,
    billing_publisher_id: quote.billing.billingPublisherId,
    a47_reason: quote.billing.paidBy === 'a47' ? quote.billing.a47Reason : null,
    created_by: input.actorUserId,
  }).select('id').single()
  // One running round per brand (`brand_style_generations_one_running_idx`): another started meanwhile.
  if (error?.code === '23505') {
    const other = await findRunningStyleGeneration(service, input.workspaceId) ?? await findRunningReelRound(service, input.workspaceId)
    throw other ? alreadyRunning(other.id) : new StyleRoundRefusal(ALREADY_RUNNING, 409)
  }
  if (error || !data) throw new Error(`reel style rounds: could not start the round: ${error?.message ?? 'no row'}`)
  return { id: (data as { id: string }).id, quote: inputs.quote }
}

/** The job did not start: the round closes at once, nothing charged. */
export async function closeUnstartedReelRound(service: Service, workspaceId: string, roundId: string): Promise<void> {
  const round = await readReelRound(service, workspaceId, roundId)
  if (round) await failRound(service, round, 'The job did not start. Nothing was charged.')
}

// ── Reading the examples ─────────────────────────────────────────────────────────────────────────

/** Read every example; learn look A from the readable ones. Free when it fails: nothing is held yet. */
export async function readReelExamples(service: Service, job: StyleGenerationJob, deps: ExampleReadDeps = {}): Promise<{ continue: boolean }> {
  const round = await loadRound(service, job)
  if (round.status !== 'running') return { continue: false }
  if (round.inputs.stage !== 'reading') return { continue: true }
  if (!(await staffStillAuthorised(service, round.workspaceId, job.actorUserId))) {
    await failRound(service, round, STAFF_ONLY)
    return { continue: false }
  }
  let costUsd = 0
  let complete = true
  const onCompletion = async (completion: OpenRouterCompletion) => {
    if (completion.costUsd == null) complete = false
    else costUsd += completion.costUsd
    await recordOpenRouterCost(service, { workspaceId: round.workspaceId, actorUserId: job.actorUserId, operation: VIDEO_STYLE_LEARN_OPERATION, completion }).catch(() => undefined)
  }
  // Apify's price for each download comes back through the sink.
  const sink = { service, workspaceId: round.workspaceId, actorUserId: job.actorUserId, onCost: (usd: number) => { costUsd += usd } }
  const reads: ExampleRead[] = await Promise.all(round.inputs.links.map((url) => readReel(url, sink, deps, onCompletion).catch(() => ({ error: 'could not be read' }))))
  const examples = round.inputs.links.map((url, i) => {
    const read = reads[i]
    return 'error' in read ? { url, error: `This example ${read.error}.` } : { url }
  })
  const good = reads.flatMap((read) => ('analysed' in read ? [read.analysed] : []))
  const base = { ...round.inputs, examples, readCostUsd: costUsd, readCostComplete: complete }
  const fail = async (reason: string) => {
    await saveRound(service, round, { ...base, stage: 'done', error: reason }, 'failed')
    return { continue: false }
  }
  if (good.length < 2) {
    return fail(reads.some((read) => 'busy' in read && read.busy)
      ? 'The examples could not be read just now. Nothing was charged. Try again in a minute.'
      : `Only ${good.length} of ${round.inputs.links.length} examples could be read. Nothing was charged. Add others and start again.`)
  }
  const grounds = good.flatMap((g) => g.grounds)
  // The middle page colour by brightness decides a light or a dark starting look.
  const ground = [...grounds].sort((a, b) => luminance(a) - luminance(b))[Math.floor(grounds.length / 2)]
  const learned = kitFromPages({ format: 'reel', ground, inside: good.flatMap((g) => g.inside) })
  if (!learned.ok) return fail(`${learned.reason} Nothing was charged.`)
  await saveRound(service, round, { ...base, stage: 'planning', learned: learned.kit, learnedNotes: learned.notes, error: null }, 'running')
  return { continue: true }
}

// ── Planning the five looks ──────────────────────────────────────────────────────────────────────

export const REEL_PLAN_SYSTEM = `You plan five looks for a news brand's Instagram reels, from look A (closest to the example reels the brand likes) to look E (most the brand's own).
Look A is already learned from the examples. You choose looks B, C, D and E, only from the named options.
B stays close to A's layout and type in the brand's colours; C is halfway; D is mostly the brand; E is the brand's own look.
B, C, D and E must differ from each other in layout or in how the headline is shown.
Return JSON only:
{"A":{"name":"","description":""},"B":{"name":"","description":"","recipe":{}},"C":{...},"D":{...},"E":{...}}
name: at most 40 characters. description: one sentence about colour, type and layout, at most 160 characters.
Never write a headline, a fact, a person's name or a news topic.`

export function reelPlanUserPrompt(input: { learnedLayout: ReelLayout; learnedNotes: string[]; learnedHeadline: string; brand: { name: string; accent: string; ground: string; ink: string; ownFont: boolean } }): string {
  return [
    `Look A (learned): layout "${input.learnedLayout}". Headline: ${input.learnedHeadline}. ${input.learnedNotes.join(' ')}`,
    `Brand: ${input.brand.name || 'the brand'}. Accent ${input.brand.accent}, page colour ${input.brand.ground}, text colour ${input.brand.ink}.${input.brand.ownFont ? ' It has its own headline font, used on every look.' : ''}`,
    'A recipe is:',
    `{"layout": one of ${JSON.stringify(REEL_LAYOUTS)} (full: the clip fills the screen; framed: the clip in a box under the headline; split: a headline card on top, the clip below),`,
    ` "wideLayout": one of ${JSON.stringify(REEL_WIDE_LAYOUTS)} (wide news clips are shown whole, full width, with the headline above or below),`,
    ` "page": one of ${JSON.stringify(RECIPE_COLOURS)} (the page colour around a framed, split or wide clip),`,
    ` "headline": {"family": one of ${JSON.stringify(KIT_FONT_FAMILIES)}, "weight": 400-900, "case": "as_written"|"upper", "align": "left"|"center", "colour": one of ${JSON.stringify(RECIPE_COLOURS)}, "highlight": true|false (key phrase in the accent), "card": "none"|"solid" (full layout only), "cardColour": one of ${JSON.stringify(RECIPE_COLOURS)}},`,
    ' "logo": {"corner": "left"|"right"|"center", "shape": "none"|"circle"|"tile", "brandName": true|false},',
    ' "subtitles": {"show": true|false, "style": "lines"|"word_highlight", "box": "none"|"box", "case": "as_written"|"upper"}}',
  ].join('\n')
}

interface PlannedLook { name: string; description: string; recipe: ReelLookRecipe | null }

/** The planner's reply, letter by letter; a letter it got wrong takes the fallback recipe. PURE. */
export function readReelPlan(raw: unknown, closest: ReelLayout): Record<StyleLetter, PlannedLook> {
  const reply = (raw && typeof raw === 'object' ? raw : {}) as Record<string, { name?: unknown; description?: unknown; recipe?: unknown } | undefined>
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')
  const out = {} as Record<StyleLetter, PlannedLook>
  for (const letter of STYLE_LETTERS) {
    const entry = reply[letter]
    const name = text(entry?.name, 40) || REEL_LOOK_AXIS[letter]
    const description = text(entry?.description, 160)
    if (letter === 'A') {
      out.A = { name, description: description || 'The layout, type and colours of your examples.', recipe: null }
      continue
    }
    const recipe = reelLookRecipeSchema.safeParse(entry?.recipe)
    out[letter] = recipe.success
      ? { name, description, recipe: recipe.data }
      : { name: REEL_LOOK_AXIS[letter], description: '', recipe: defaultRecipe(letter, closest) }
  }
  return out
}

function samplePaths(round: ReelRoundRow, letter: StyleLetter) {
  const base = `style-sets/${round.workspaceId}/${round.id}/${letter}/v1`
  return { tall: `${base}/tall.mp4`, wide: `${base}/wide.mp4`, stills: (['opening', 'middle', 'end'] as const).map((role) => ({ role, path: `${base}/${role}.jpg` })) }
}

function queuedState(round: ReelRoundRow, letter: StyleLetter, look: PlannedLook, checks: ReelLookChecks): ReelRenderState {
  const paths = samplePaths(round, letter)
  return {
    status: 'queued',
    name: look.name,
    description: look.description,
    tall: { path: paths.tall, ready: false },
    wide: { path: paths.wide, ready: false },
    stills: paths.stills.map((still) => ({ ...still, ready: false })),
    checks,
    error: null,
  }
}

async function brandNameOf(service: Service, workspaceId: string): Promise<string> {
  const { data } = await service.from('client_workspaces').select('name').eq('id', workspaceId).maybeSingle()
  return ((data as { name?: string | null } | null)?.name ?? '').trim()
}

/** Plan B–E, compile all five looks, check them, and queue them. Safe to run again: a look already queued is kept. */
export async function planReelLooks(
  service: Service,
  job: StyleGenerationJob,
  call: typeof callOpenRouterWithFinishReason = callOpenRouterWithFinishReason,
): Promise<{ ok: boolean }> {
  const round = await loadRound(service, job)
  if (round.status !== 'running') return { ok: false }
  if (round.inputs.stage === 'rendering') return { ok: true }
  if (round.inputs.stage !== 'planning') return { ok: false }
  const learned = videoKitSchema.safeParse(round.inputs.learned)
  if (!learned.success || learned.data.format !== 'reel') {
    await failRound(service, round, 'The look learned from the examples could not be read. Nothing was charged.')
    return { ok: false }
  }
  const lookA = learnedLook(learned.data)
  const closest = layoutOfPage(lookA.pages.reel!)
  const branding = await loadReelBranding(service, round.workspaceId)
  const brand = { accent: branding.colors.accentHex, ground: branding.colors.groundHex, ink: branding.colors.inkHex }
  const headline = lookA.pages.reel!.texts.find((t) => t.content === 'headline')
  // A retry after the looks were queued only moves the round on: the plan is not bought twice.
  if ((await listLooks(service, round.id)).length === STYLE_LETTERS.length) {
    await saveRound(service, round, { ...round.inputs, stage: 'rendering' }, 'running')
    return { ok: true }
  }
  let costUsd = 0
  let complete = true
  let raw: unknown = null
  try {
    const completion = await call(REEL_PLAN_SYSTEM, reelPlanUserPrompt({
      learnedLayout: closest,
      learnedNotes: round.inputs.learnedNotes,
      learnedHeadline: headline ? `${headline.family}, weight ${headline.weight}, ${headline.case === 'upper' ? 'capitals' : 'as written'}` : 'none',
      brand: { name: await brandNameOf(service, round.workspaceId), ...brand, ownFont: Boolean(branding.fontFamily) },
    }), { model: GEMINI_FLASH_LATEST_MODEL, temperature: 0.4, maxTokens: 2500, responseFormat: { type: 'json_object' }, timeout: 60_000, maxRetries: 1, tag: 'brand.reel_style_plan', workspaceId: round.workspaceId })
    if (completion.costUsd == null) complete = false
    else costUsd = completion.costUsd
    await recordOpenRouterCost(service, { workspaceId: round.workspaceId, actorUserId: job.actorUserId, operation: REEL_ROUND_PLAN_OPERATION, completion }).catch(() => undefined)
    raw = parseAIResponse(completion.content)
  } catch {
    // No plan: every letter takes its fallback recipe. A call that may have been billed is not complete.
    complete = false
  }
  // Kept before the looks are queued, and added to: a retry's call adds its own cost to the first's.
  const planned = { ...round.inputs, planCostUsd: round.inputs.planCostUsd + costUsd, planCostComplete: round.inputs.planCostComplete && complete }
  await saveRound(service, round, planned, 'running')
  const plan = readReelPlan(raw, closest)
  for (const letter of STYLE_LETTERS) {
    const look = plan[letter]
    const kit: VideoKit = letter === 'A' ? lookA : compileReelLook(look.recipe!, brand)
    const checks = checkReelLook(kit)
    const state = queuedState(round, letter, look, checks)
    const { error } = await service.from('brand_style_variations').insert({
      generation_id: round.id,
      letter,
      version: 1,
      parent_variation_id: null,
      spec: { kind: 'reel', kit, recipe: look.recipe, name: look.name, description: look.description },
      // The opening still is the look's cover (a picture, for galleries); the samples follow.
      preview_paths: [...state.stills.map((s) => ({ path: s.path, label: s.role === 'opening' ? 'cover' : s.role })), { path: state.tall.path, label: 'Tall sample' }, { path: state.wide.path, label: 'Wide sample' }],
      paint_state: state,
    })
    // Already queued by an earlier attempt of this step: kept as it is.
    if (error && error.code !== '23505') throw new Error(`reel style rounds: could not queue look ${letter}: ${error.message}`)
  }
  await saveRound(service, round, { ...planned, stage: 'rendering' }, 'running')
  return { ok: true }
}

// ── Rendering one look ───────────────────────────────────────────────────────────────────────────

/** Evenly timed sample words for the subtitle look (never transcribed: a sample costs no speech-to-text). PURE. */
export function sampleSubtitleWords(seconds: number): SpokenWord[] {
  const words = SAMPLE_SUBTITLE_WORDS.split(' ')
  const from = Math.min(1, seconds * 0.15)
  const span = Math.max(1, seconds * 0.8 - from)
  const step = span / words.length
  return words.map((text, i) => ({ text, start: from + i * step, end: from + (i + 1) * step - 0.02 }))
}

/** The kept clip as the page's clip: whole frame, or a tall clip's middle band standing in for wide footage. PURE. */
export function sampleClip(sample: ReelSampleClip, path: string, probed: { width: number; height: number; durationSeconds: number | null; hasAudio: boolean }, seconds: number): KitVideoClip {
  const { width: w, height: h } = probed
  const end = Math.min(sample.endSeconds, sample.startSeconds + seconds, probed.durationSeconds ?? Infinity)
  const area = sample.band
    ? { x: 0, y: Math.round(sample.band.y * h), width: w, height: Math.round(sample.band.height * h) }
    : { x: 0, y: 0, width: w, height: h }
  return {
    path,
    startSeconds: sample.startSeconds,
    endSeconds: end,
    clean: area,
    focus: { x: area.x + area.width / 2, y: area.y + area.height / 2 },
    // A band is all there is to show: never cropped further.
    ...(sample.band ? { content: area } : {}),
    hasAudio: probed.hasAudio,
  }
}

async function frameAt(video: string, seconds: number, out: string): Promise<Buffer> {
  const ffmpeg = ffmpegBinaryPath()
  if (!ffmpeg) throw new Error('ffmpeg is not available')
  await execFileAsync(ffmpeg, ['-y', '-ss', seconds.toFixed(2), '-i', video, '-frames:v', '1', '-q:v', '3', out], { timeout: 30_000 })
  return readFile(out)
}

async function upload(service: Service, path: string, body: Buffer, contentType: string): Promise<void> {
  const { error } = await service.storage.from(SAMPLE_BUCKET).upload(path, body, { contentType, upsert: true })
  if (error) throw new Error(`the sample could not be stored: ${error.message}`)
}

/** Render one look's samples and store them. Throws on anything that would leave a sample wrong. */
async function renderSamples(service: Service, round: ReelRoundRow, kit: VideoKit, state: ReelRenderState, deps: RenderDeps): Promise<ReelRenderState> {
  await ensureVideoKitFonts()
  const branding = await loadReelBranding(service, round.workspaceId)
  const brandName = await brandNameOf(service, round.workspaceId)
  const workDir = await mkdtemp(join(tmpdir(), 'reel-look-'))
  try {
    const { tall, wide, headline } = round.inputs.samples
    const fetched = new Map<string, string>()
    const local = async (sample: ReelSampleClip, name: string) => {
      const known = fetched.get(sample.storagePath)
      if (known) return known
      const got = await (deps.fetchKept ?? fetchKeptSource)(service, { source_storage_path: sample.storagePath, source_storage_provider: sample.storageProvider as never, source_video_url: null }, join(workDir, name))
      if (!got) throw new Error('the brand\'s clip could not be read back')
      fetched.set(sample.storagePath, got.path)
      return got.path
    }
    const render = async (sample: ReelSampleClip, which: 'tall' | 'wide') => {
      const path = await local(sample, `${which}-source.mp4`)
      const probed = await probeMedia(path)
      if (!probed.width || !probed.height) throw new Error('the brand\'s clip could not be opened')
      const clip = sampleClip(sample, path, { width: probed.width, height: probed.height, durationSeconds: probed.durationSeconds, hasAudio: probed.hasAudio }, REEL_SAMPLE_SECONDS[which])
      const outPath = join(workDir, `${which}.mp4`)
      const page = which === 'wide' ? kit.pages.reel_wide ?? kit.pages.reel! : kit.pages.reel!
      const { seconds } = await renderKitVideoPage({
        page,
        format: 'reel',
        colours: { accent: branding.colors.accentHex, ground: branding.colors.groundHex, ink: branding.colors.inkHex },
        text: { brandName, headline, page: { index: 1, total: 1 } },
        logo: branding.logo?.png ?? null,
        brandHeadingFont: branding.fontFamily,
        still: null,
        clips: [clip],
        subtitles: kit.subtitles.show ? { kit: kit.subtitles, colours: branding.colors, wordsFor: async (c) => sampleSubtitleWords(c.endSeconds - c.startSeconds) } : null,
        outPath,
        workDir,
        timeoutMs: () => 240_000,
        label: `${which} sample`,
      })
      return { outPath, seconds }
    }
    const tallOut = await render(tall, 'tall')
    const wideOut = await render(wide, 'wide')
    await upload(service, state.tall.path, await readFile(tallOut.outPath), 'video/mp4')
    await upload(service, state.wide.path, await readFile(wideOut.outPath), 'video/mp4')
    const at = { opening: 0.15, middle: 0.5, end: 0.85 } as const
    for (const still of state.stills) {
      const jpeg = await frameAt(tallOut.outPath, tallOut.seconds * at[still.role], join(workDir, `${still.role}.jpg`))
      await upload(service, still.path, jpeg, 'image/jpeg')
    }
    return {
      ...state,
      tall: { ...state.tall, ready: true, seconds: tallOut.seconds },
      wide: { ...state.wide, ready: true, seconds: wideOut.seconds },
      stills: state.stills.map((still) => ({ ...still, ready: true })),
    }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

export interface RenderDeps {
  fetchKept?: typeof fetchKeptSource
  render?: typeof renderSamples
}

/** The look's share of the round's cost: reading and planning, split over the five looks. PURE. */
export function lookShareUsd(inputs: Pick<ReelRoundInputs, 'readCostUsd' | 'planCostUsd' | 'readCostComplete' | 'planCostComplete'>): { costUsd: number; complete: boolean } {
  return { costUsd: (inputs.readCostUsd + inputs.planCostUsd) / STYLE_LETTERS.length, complete: inputs.readCostComplete && inputs.planCostComplete }
}

/**
 * Hold, render, settle one look. A render that fails is refunded (the renders run on our own servers:
 * no vendor call can have been billed without answering). Safe to run again: a finished look is left.
 */
export async function renderReelLook(service: Service, job: StyleGenerationJob, letter: StyleLetter, deps: RenderDeps = {}): Promise<void> {
  const round = await loadRound(service, job)
  if (round.status !== 'running') return
  const row = (await listLooks(service, round.id)).find((look) => look.letter === letter)
  const state = stateOf(row)
  if (!row || !state || state.status === 'ready' || state.status === 'failed') return
  const share = lookShareUsd(round.inputs)
  // An earlier attempt finished the charge and then died: the look follows its charge. Settled means
  // every file was stored first (the files sit at fixed paths); never charged again.
  if (row.charge_status === 'settled' || row.charge_status === 'settling') {
    return saveState(service, round.id, row.id, readyState(state, share))
  }
  if (row.charge_status === 'refunded' || row.charge_status === 'refunding') {
    return saveState(service, round.id, row.id, { ...state, status: 'failed', error: 'This look could not be rendered. Its hold was refunded.' })
  }
  if (row.charge_status === 'indeterminate') {
    return saveState(service, round.id, row.id, { ...state, status: 'failed', error: 'This look stopped midway. The A47 team will check its charge.' })
  }
  /** Marks the look failed; a hold still standing is never left unseen: ops are told and it is kept. */
  const failed = async (error: string) => {
    const { data } = await service.from('brand_style_variations').select('charge_status').eq('id', row.id).eq('generation_id', round.id).maybeSingle()
    const held = (data as { charge_status?: string | null } | null)?.charge_status === 'held'
    if (held) {
      await reportOpsAlert(service, {
        kind: STYLE_SET_CHARGE_INDETERMINATE_KIND,
        dedupeKey: styleSetDedupeKey(row.id),
        message: `Reel look ${letter} of round ${round.id} stopped with its hold still held. Check the client's usage.`,
        context: { generationId: round.id, variationId: row.id, error },
      }).catch(() => undefined)
    }
    await saveState(service, round.id, row.id, { ...state, status: 'failed', error: held ? `${error} Its hold is kept until the A47 team checks it.` : error })
  }
  if (!(await staffStillAuthorised(service, round.workspaceId, job.actorUserId))) return failed(STAFF_ONLY)
  const kit = videoKitSchema.safeParse(row.spec?.kit)
  if (!kit.success) return failed('This look could not be read.')
  await saveState(service, round.id, row.id, { ...state, status: 'painting', error: null })
  const out: { state: ReelRenderState | null; error: string | null } = { state: null, error: null }
  const result = await runChargedPaint(service, {
    workspaceId: round.workspaceId,
    actorUserId: job.actorUserId,
    generationId: round.id,
    variationId: row.id,
    letter,
    version: 1,
    runOnA47: round.inputs.runOnA47,
  }, async () => {
    try {
      out.state = await (deps.render ?? renderSamples)(service, round, kit.data, state, deps)
      return { outcome: 'painted' as const, costUsd: share.costUsd, costComplete: share.complete }
    } catch (error) {
      out.error = error instanceof Error ? error.message : String(error)
      console.error('[reel-style-round] render failed:', out.error)
      return { outcome: 'failed' as const }
    }
  })
  if ('ok' in result) {
    // The hold did not go through: the weekly cap, usage used up, or an error. Nothing was rendered.
    return failed(result.ok ? 'This look could not be held. Nothing was charged.' : result.message)
  }
  if (result.outcome === 'settled' && out.state) {
    await saveState(service, round.id, row.id, readyState(out.state, share))
    return
  }
  if (result.outcome === 'refunded') {
    return failed(result.refunded
      ? `This look could not be rendered${out.error ? ` (${out.error})` : ''}. Its hold was refunded.`
      : 'This look could not be rendered, and its refund did not go through. The A47 team has been told.')
  }
  if (result.outcome === 'indeterminate') return failed('This look stopped midway. The A47 team will check its charge.')
}

function readyState(state: ReelRenderState, share: { costUsd: number; complete: boolean }): ReelRenderState {
  return {
    ...state,
    status: 'ready',
    tall: { ...state.tall, ready: true },
    wide: { ...state.wide, ready: true },
    stills: state.stills.map((still) => ({ ...still, ready: true })),
    costUsd: share.costUsd,
    costComplete: share.complete,
    error: null,
  }
}

// ── Finishing ────────────────────────────────────────────────────────────────────────────────────

export async function finishReelRound(service: Service, job: StyleGenerationJob): Promise<void> {
  const round = await readReelRound(service, job.workspaceId, job.generationId)
  if (!round || round.status !== 'running') return
  const rows = await listLooks(service, round.id)
  const ready = rows.filter((row) => stateOf(row)?.status === 'ready').length
  // A round that kept any money (a hold standing, settled, or not known) still counts toward the
  // week, so it ends ready even with no look to show; only a round that kept nothing gives its place back.
  const kept = rows.filter((row) => row.charge_status === 'held' || row.charge_status === 'settling' || row.charge_status === 'settled' || row.charge_status === 'indeterminate').length
  await saveRound(service, round, {
    ...round.inputs,
    stage: 'done',
    error: ready ? null : kept ? `No look could be rendered. The A47 team is checking ${kept} look charge${kept === 1 ? '' : 's'}.` : 'No look could be rendered. Nothing was taken from your usage.',
  }, ready || kept ? 'ready' : 'failed')
}

/** The workflow's last word when a step it cannot recover from throws: no look is left running. */
export async function stopReelRound(service: Service, job: StyleGenerationJob): Promise<void> {
  const round = await readReelRound(service, job.workspaceId, job.generationId)
  if (!round || round.status !== 'running') return
  const rows = await listLooks(service, round.id)
  if (!rows.length) {
    await failRound(service, round, 'This round stopped before rendering. Nothing was charged.')
    return
  }
  const open = rows.filter((row) => row.charge_status === 'held' || row.charge_status === 'settling' || row.charge_status === 'refunding')
  for (const row of rows) {
    const state = stateOf(row)
    if (!state || state.status === 'ready' || state.status === 'failed') continue
    await saveState(service, round.id, row.id, {
      ...state,
      status: 'failed',
      error: row.charge_status ? 'This look stopped midway. The A47 team will check its charge.' : 'This look stopped before it was charged.',
    })
  }
  if (open.length) {
    await reportOpsAlert(service, {
      kind: STYLE_SET_CHARGE_INDETERMINATE_KIND,
      dedupeKey: `reel-style-round-stopped:${round.id}`,
      message: `Reel style round ${round.id} stopped with ${open.length} look charge(s) not finished. Check the client's usage.`,
      context: { generationId: round.id, variationIds: open.map((row) => row.id) },
    }).catch(() => undefined)
  }
  await finishReelRound(service, job)
}

/** How long each stage may sit without a write before the round counts as stuck. */
const STALE_AFTER_MS: Record<ReelRoundInputs['stage'], number> = {
  reading: 20 * 60_000,
  planning: 20 * 60_000,
  rendering: 2 * 3_600_000,
  done: 20 * 60_000,
}

/** A running round whose job died blocks the brand: it is closed before a new round is refused. True when it was. */
/** A running reel round that stopped moving: the next start releases it. */
export function reelRoundIsStale(round: ReelRoundRow, now: number): boolean {
  return now - Date.parse(round.updatedAt) > STALE_AFTER_MS[round.inputs.stage]
}

export async function releaseStaleReelRound(service: Service, round: ReelRoundRow, now: number): Promise<boolean> {
  if (!reelRoundIsStale(round, now)) return false
  await stopReelRound(service, { generationId: round.id, workspaceId: round.workspaceId, actorUserId: round.createdBy ?? '' })
  const after = await readReelRound(service, round.workspaceId, round.id)
  return after?.status !== 'running'
}

// ── What the screens read ────────────────────────────────────────────────────────────────────────

async function signAll(service: Service, paths: string[]): Promise<Map<string, string | null>> {
  const signed = new Map<string, string | null>()
  if (!paths.length) return signed
  const { data } = await service.storage.from(SAMPLE_BUCKET).createSignedUrls(paths, SIGNED_SECONDS)
  for (const item of data ?? []) if (item.path) signed.set(item.path, item.signedUrl ?? null)
  return signed
}

function etaOf(round: ReelRoundRow, states: Array<ReelRenderState | null>): { secondsLeft: number } | null {
  if (round.status !== 'running') return null
  switch (round.inputs.stage) {
    case 'reading': return { secondsLeft: 150 }
    case 'planning': return { secondsLeft: 120 }
    // The looks render one after another (ENG-1741): each took 32–42 s on staging.
    case 'rendering': return { secondsLeft: 45 * Math.max(1, states.filter((s) => s && s.status !== 'ready' && s.status !== 'failed').length) }
    default: return null
  }
}

/** The round for the comparison screen, every finished file signed for an hour. */
export async function presentReelRound(service: Service, workspaceId: string, roundId: string): Promise<ReelRoundView | null> {
  const round = await readReelRound(service, workspaceId, roundId)
  if (!round) return null
  const rows = await listLooks(service, round.id)
  const states = rows.map(stateOf)
  const paths = states.flatMap((state) => (state ? [state.tall, state.wide, ...state.stills].filter((file) => file.ready).map((file) => file.path) : []))
  const signed = await signAll(service, paths)
  const url = (file: { path: string; ready: boolean }) => (file.ready ? signed.get(file.path) ?? null : null)
  const looks: ReelLookView[] = rows.flatMap((row, i) => {
    const state = states[i]
    const kit = videoKitSchema.safeParse(row.spec?.kit)
    if (!state) return []
    return [{
      letter: row.letter,
      axis: REEL_LOOK_AXIS[row.letter],
      name: state.name,
      description: state.description,
      status: state.status,
      layout: kit.success ? describeLayouts(kit.data) : { tall: '', wide: '' },
      sample: { tall: url(state.tall), wide: url(state.wide), stills: state.stills.map((still) => ({ role: still.role, url: url(still) })) },
      checks: state.checks,
      chargeStatus: row.charge_status,
      adoptedStyleId: row.adopted_reel_style_id,
      error: state.status === 'failed' ? state.error ?? null : null,
    }]
  })
  return {
    id: round.id,
    kind: 'reel',
    status: round.status,
    stage: round.inputs.stage,
    error: round.inputs.error ?? null,
    examples: round.inputs.examples.map((example) => ({ url: example.url, error: example.error ?? null })),
    quote: round.inputs.quote,
    eta: etaOf(round, states),
    looks,
  }
}

/** How long a finished reel round with nothing saved from it is offered again. */
const UNSAVED_ROUND_DAYS = 7

/** What the start screen shows: the running round (either kind), or an unsaved reel round, and the price. */
export async function reelRoundStartInfo(service: Service, workspaceId: string, actorUserId: string): Promise<ReelRoundStartInfo> {
  let active: ReelRoundActive | null = null
  const picture = await findRunningStyleGeneration(service, workspaceId)
  if (picture) active = { id: picture.id, kind: 'image_carousel', stage: picture.inputs.stage, readyCount: 0, total: 5 }
  if (!active) {
    const since = new Date(Date.now() - UNSAVED_ROUND_DAYS * 86_400_000).toISOString()
    const { data, error } = await service.from('brand_style_generations').select(ROUND_COLUMNS)
      .eq('client_workspace_id', workspaceId).eq('kind', 'reel').in('status', ['running', 'ready']).gte('created_at', since)
      .order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (error) throw new Error(`reel style rounds: could not look for a round: ${error.message}`)
    const round = data ? roundFrom(data as Record<string, unknown>) : null
    if (round) {
      const rows = await listLooks(service, round.id)
      const saved = rows.some((row) => row.adopted_reel_style_id)
      if (round.status === 'running' || !saved) {
        active = { id: round.id, kind: 'reel', stage: round.inputs.stage, readyCount: rows.filter((row) => stateOf(row)?.status === 'ready').length, total: 5 }
      }
    }
  }
  const quote = await quoteStyleRound(service, { workspaceId, actorUserId, kind: 'reel' })
  return {
    active,
    quote: { usageCents: quote.usageCents, minutes: REEL_ROUND_MINUTES, roundsLeftThisWeek: quote.roundsLeftThisWeek, resetsAt: quote.resetsAt },
    blocked: quote.blocked?.message ?? null,
    hasSampleClip: Boolean(await pickSampleClips(service, workspaceId)),
  }
}

// ── Saving a look ────────────────────────────────────────────────────────────────────────────────

/**
 * Save a rendered look as a video style the brand can use (confirmed: staff watched it on the brand's
 * own clip). `useNow` makes it the brand's reel style. Saving the same look twice returns the first save.
 */
export async function adoptReelLook(service: Service, job: StyleGenerationJob, letter: StyleLetter, name: string, useNow: boolean): Promise<{ styleId: string }> {
  const round = await loadRound(service, job)
  if (!(await staffStillAuthorised(service, round.workspaceId, job.actorUserId))) throw new StyleRoundRefusal(STAFF_ONLY, 403)
  const row = (await listLooks(service, round.id)).find((look) => look.letter === letter)
  const state = stateOf(row)
  if (!row || !state) throw new StyleRoundRefusal('That look was not found', 404)
  if (state.status !== 'ready') throw new StyleRoundRefusal('That look is not ready to save yet.', 400)
  const useIt = async (styleId: string) => {
    if (!useNow) return
    const made = await setVideoKitDefault(service, round.workspaceId, { styleId })
    if (!made.ok) throw new StyleRoundRefusal(made.error, made.status === 404 ? 404 : 409)
  }
  if (row.adopted_reel_style_id) {
    await useIt(row.adopted_reel_style_id)
    return { styleId: row.adopted_reel_style_id }
  }
  const kit = videoKitSchema.safeParse(row.spec?.kit)
  if (!kit.success) throw new StyleRoundRefusal('That look could not be read.', 400)
  const saved = await saveLearnedVideoKit(service, round.workspaceId, { name, kit: kit.data, origin: 'generated', description: state.description || state.name })
  if (!saved.ok) {
    if (saved.status === 409) throw new StyleRoundRefusal(saved.error, 409)
    throw new Error(`reel style rounds: ${saved.error}`)
  }
  if (!saved.styleId) throw new Error('reel style rounds: the style was saved without an id')
  const styleId = saved.styleId
  const confirmed = await confirmVideoKit(service, round.workspaceId, styleId)
  if (!confirmed.ok) throw new StyleRoundRefusal(confirmed.error, 409)
  await service.from('brand_reel_styles').update({ generated_variation_id: row.id }).eq('id', styleId).eq('client_workspace_id', round.workspaceId)
  // Two saves at once: the first to link the look wins, the other's copy goes.
  const { data: linked, error } = await service.from('brand_style_variations')
    .update({ adopted_reel_style_id: styleId, updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('generation_id', round.id).is('adopted_reel_style_id', null)
    .select('id').maybeSingle()
  if (error) throw new Error(`reel style rounds: could not link the saved style: ${error.message}`)
  if (!linked) {
    await service.from('brand_reel_styles').delete().eq('id', styleId).eq('client_workspace_id', round.workspaceId).eq('is_kit_default', false)
    const { data: winner } = await service.from('brand_style_variations').select('adopted_reel_style_id').eq('id', row.id).maybeSingle()
    const other = (winner as { adopted_reel_style_id?: string | null } | null)?.adopted_reel_style_id
    if (!other) throw new StyleRoundRefusal('The style could not be saved. Try again.', 409)
    await useIt(other)
    return { styleId: other }
  }
  await useIt(styleId)
  return { styleId }
}

export function reelLookLetter(value: string): StyleLetter {
  const letter = value.toUpperCase()
  if (!(STYLE_LETTERS as readonly string[]).includes(letter)) throw new StyleRoundRefusal('A look is a letter from A to E.', 400)
  return letter as StyleLetter
}
