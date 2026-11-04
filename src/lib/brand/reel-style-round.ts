/**
 * ENG-1548 — a reel style round, rebuilt by ENG-1855 around ONE example reel: read it with the reel
 * reader (ENG-1851), make three looks from it (A as in the example, B with landscape clips fitted the
 * other way, C framed on the brand's page colour), render each as a real template reel (ENG-1852) on
 * one of the brand's kept clips (stock footage when it has none), let staff fix a look with a typed
 * note (versions 2 and 3), and save the chosen one to the shared template gallery and the brand.
 *
 * The round is a `brand_style_generations` row of kind `reel` and its looks are `brand_style_variations`,
 * so a reel round and a picture round share one lock per brand and the rounds a week. Each look is held,
 * then settled at its share of the round's real cost × 2.25 (a note's version: the note's own edit), by
 * the picture sets' helpers (`runChargedPaint`). A look whose render fails is refunded.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
  REEL_LOOK_LETTERS,
  REEL_LOOK_MAX_VERSION,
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
import { checkReelLook, describeLayouts } from '@/lib/brand/reel-style-looks'
import { ffmpegBinaryPath, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { renderKitReelSequence } from '@/lib/clip-reel/kit-reel-sequence'
import type { KitVideoClip } from '@/lib/clip-reel/kit-video-page'
import { fetchKeptSource } from '@/lib/clip-reel/prepare-reel'
import { loadReelBranding } from '@/lib/clip-reel/reel-brand'
import type { SpokenWord } from '@/lib/clip-reel/reel-subtitles'
import { kitFromTemplateRead } from '@/lib/clip-reel/reel-template-kit'
import type { ReelTemplateRead } from '@/lib/clip-reel/reel-template-read-contract'
import { appSiteUrl } from '@/lib/clip-reel/reel-template-preview'
import { readReelTemplateFromLink, REEL_TEMPLATE_READ_OPERATION } from '@/lib/clip-reel/reel-template-reader'
import { archiveReelTemplate, saveReelTemplate, useTemplateForBrand } from '@/lib/clip-reel/reel-template-store'
import { videoKitSchema, type KitPage, type VideoKit } from '@/lib/clip-reel/video-kit'
import { ensureVideoKitFonts } from '@/lib/clip-reel/video-kit-fonts'
import { setVideoKitDefault } from '@/lib/clip-reel/video-kit-store'
import { classifyReelSourceUrl } from '@/lib/ingest/social-post-media'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { quoteStyleRound, STYLE_SET_CHARGE_INDETERMINATE_KIND, styleSetDedupeKey } from '@/lib/usage/style-set-billing'

const execFileAsync = promisify(execFile)

/** A note's edit, in the cost ledger (its cost is in the new version's settle). */
export const REEL_NOTE_OPERATION = 'reel_style_round_note'
/** Shown before a round: reading one reel (about a minute), then three looks one after another. */
export const REEL_ROUND_MINUTES = 4
/** Where samples are kept: the kept clips' private bucket, read through signed links. */
const SAMPLE_BUCKET = 'ai_videos'
const SIGNED_SECONDS = 60 * 60
const PLACEHOLDER_HEADLINE = 'Your headline sits here, in this style'
/** The sample's subtitles show the look only: these words are never presented as said. */
const SAMPLE_SUBTITLE_WORDS = 'This is how spoken words show up in this style'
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
  newerFailed?: LookRow
  id: string
  letter: StyleLetter
  version: number
  spec: { kind?: string; kit?: unknown; recipe?: unknown; name?: string; description?: string; note?: string; noteCostUsd?: number; noteCostComplete?: boolean } | null
  paint_state: unknown
  charge_status: ReelLookView['chargeStatus']
  adopted_reel_style_id: string | null
}

/** Each letter's latest version (a note makes a new one, ENG-1855), in letter order. */
/** Every version of every look (charges are counted over all of them). */
async function listAllLooks(service: Service, roundId: string): Promise<LookRow[]> {
  const { data, error } = await service.from('brand_style_variations')
    .select('id, letter, version, spec, paint_state, charge_status, adopted_reel_style_id')
    .eq('generation_id', roundId).order('letter', { ascending: true }).order('version', { ascending: true })
  if (error) throw new Error(`reel style rounds: could not read the looks: ${error.message}`)
  return (data ?? []) as LookRow[]
}

/** Each letter's look: its newest version that did not fail (a failed note keeps the version before it). */
async function listLooks(service: Service, roundId: string): Promise<LookRow[]> {
  return latestLooks(await listAllLooks(service, roundId), (row) => stateOf(row)?.status === 'failed')
}

/**
 * The newest version of each letter that did not fail; a letter whose every version failed shows its
 * newest. A newer failed version is remembered on the one shown (`newerFailed`). PURE.
 */
export function latestLooks<T extends { letter: string; version: number }>(rows: readonly T[], failed: (row: T) => boolean = () => false): Array<T & { newerFailed?: T }> {
  const byLetter = new Map<string, T[]>()
  for (const row of rows) byLetter.set(row.letter, [...(byLetter.get(row.letter) ?? []), row])
  return [...byLetter.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, versions]) => {
    const sorted = [...versions].sort((a, b) => b.version - a.version)
    const shown = sorted.find((row) => !failed(row)) ?? sorted[0]
    const newer = sorted.find((row) => row.version > shown.version && failed(row))
    return newer ? { ...shown, newerFailed: newer } : shown
  })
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
  if (out.length !== 1) throw new StyleRoundRefusal('Add one example reel: it is copied as the template.', 400)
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
  // A brand with no kept clip gets its samples on stock footage (ENG-1855: never a stuck button).
  const samples = await pickSampleClips(service, input.workspaceId)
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

// ── Reading the example ──────────────────────────────────────────────────────────────────────────

/** "What we learned", in plain words for the staff list. PURE. */
export function describeRead(read: ReelTemplateRead): string[] {
  const SCREEN: Record<string, string> = { title: 'Title over the footage', name_card: 'Name card', video: 'Main video screen', two_up: 'Two clips at once', photo: 'Photo page', end_card: 'End card', other: 'Other screen' }
  const lines: string[] = []
  const opening = read.pace.opening.map((o) => `${SCREEN[o.kind] ?? o.kind} (${o.seconds.toFixed(1)} s)`).join(' → ')
  if (opening) lines.push(`Opens with: ${opening}`)
  for (const s of read.screens) {
    if (s.kind === 'title' || s.kind === 'name_card') continue
    lines.push(`${SCREEN[s.kind] ?? s.kind}: ${s.summary || 'as in the example'}`)
  }
  if (read.subtitles) lines.push(`Subtitles: ${read.subtitles.case === 'upper' ? 'capitals' : 'as spoken'}, ${read.subtitles.onBox ? 'on a box' : 'no box'}, ${Math.round(read.subtitles.box.y * 100)}% down the screen`)
  lines.push(`Pace: a cut every ${read.pace.averageShotSeconds.toFixed(1)} s${read.pace.endCardSeconds ? `, end card ${read.pace.endCardSeconds.toFixed(1)} s` : ''}`)
  if (read.wideFit.note) lines.push(`Landscape footage: ${read.wideFit.note}`)
  return lines.slice(0, 10).map((l) => l.slice(0, 240))
}

/** Read the one example; learn look A from it. Free when it fails: nothing is held yet. */
export async function readReelExamples(service: Service, job: StyleGenerationJob, deps: ReaderDeps = {}): Promise<{ continue: boolean }> {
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
    await recordOpenRouterCost(service, { workspaceId: round.workspaceId, actorUserId: job.actorUserId, operation: REEL_TEMPLATE_READ_OPERATION, completion }).catch(() => undefined)
  }
  // Apify's price for the download comes back through the sink.
  const sink = { service, workspaceId: round.workspaceId, actorUserId: job.actorUserId, onCost: (usd: number) => { costUsd += usd } }
  const url = round.inputs.links[0]
  const result: Awaited<ReturnType<typeof readReelTemplateFromLink>> = await (deps.read ?? readReelTemplateFromLink)(url, sink, {}, onCompletion, () => { complete = false }).catch(() => ({ ok: false as const, error: 'could not be read' }))
  const base = { ...round.inputs, readCostUsd: costUsd, readCostComplete: complete }
  const fail = async (reason: string) => {
    await saveRound(service, round, { ...base, examples: [{ url, error: `This example ${result.ok ? 'could not be used' : result.error}.` }], stage: 'done', error: reason }, 'failed')
    return { continue: false }
  }
  if (!result.ok) {
    return fail(result.busy
      ? 'The example could not be read just now. Nothing was charged. Try again in a minute.'
      : `The example ${result.error}. Nothing was charged. Try another reel.`)
  }
  let kit: VideoKit
  try {
    kit = kitFromTemplateRead(result.read)
  } catch {
    return fail('The example has no screen that footage could play on. Nothing was charged. Try another reel.')
  }
  await saveRound(service, round, {
    ...base,
    examples: [{ url }],
    stage: 'planning',
    learned: kit,
    read: result.read,
    learnedNotes: describeRead(result.read),
    leftOut: result.read.leftOut,
    madeByUs: kit.sequence?.madeByUs ?? [],
    error: null,
  }, 'running')
  return { continue: true }
}

// ── The three looks ──────────────────────────────────────────────────────────────────────────────

export interface PlannedLook { letter: StyleLetter; kit: VideoKit; name: string; description: string }

/**
 * A framed main page: the footage boxed on the brand's page colour, the example's words kept. ENG-1879
 * (staging, 4 Nov: Khaleej Times' headline at 31–41% landed on the box at 20–76%) — the box starts under
 * the words the example set in the top half of the frame, so a headline never sits on the clip. PURE.
 */
export function framedPage(page: KitPage): KitPage {
  const header = page.texts.filter((t) => t.box.y < 0.5).reduce((bottom, t) => Math.max(bottom, t.box.y + t.box.height), 0)
  const y = Math.round(Math.max(0.2, header + 0.03) * 1000) / 1000
  const height = Math.round(Math.min(0.56, 0.95 - y) * 1000) / 1000
  return { ...page, background: { kind: 'solid', colours: ['ground'] }, media: { box: { x: 0.06, y, width: 0.88, height }, radiusPx: 24 }, scrims: [] }
}

/**
 * A, B and C from the learned look (ENG-1855, Andre: one faithful copy and two that each change one
 * thing). B fits landscape footage the other way (followed ↔ boxed); C frames the main page on the
 * brand's page colour. No model call: the reader already paid for what the look is. PURE.
 */
export function threeLooks(learned: VideoKit): PlannedLook[] {
  const following = learned.wideFit === 'crop_follow' || !learned.wideFit
  const b: VideoKit = { ...learned, wideFit: following ? 'boxed_blur' : 'crop_follow' }
  const main = learned.pages.reel as KitPage
  const c: VideoKit = { ...learned, pages: { ...learned.pages, reel: framedPage(main), reel_photo: learned.pages.reel_photo ? framedPage(learned.pages.reel_photo) : learned.pages.reel_photo } }
  return [
    { letter: 'A', kit: learned, name: 'As in the example', description: 'The example\'s screens, timing and layout, in your colours, fonts and logo.' },
    { letter: 'B', kit: b, name: following ? 'Landscape clips boxed' : 'Landscape clips followed', description: following ? 'As A, but landscape clips are shown whole over a blurred copy instead of cropped.' : 'As A, but landscape clips are cropped to follow the person speaking.' },
    { letter: 'C', kit: c, name: 'Framed on your page colour', description: 'As A, with the footage in a rounded box on your page colour.' },
  ]
}

function samplePaths(round: ReelRoundRow, letter: StyleLetter, version: number) {
  const base = `style-sets/${round.workspaceId}/${round.id}/${letter}/v${version}`
  return { tall: `${base}/tall.mp4`, wide: `${base}/wide.mp4`, stills: (['opening', 'middle', 'end'] as const).map((role) => ({ role, path: `${base}/${role}.jpg` })) }
}

function queuedState(round: ReelRoundRow, letter: StyleLetter, version: number, look: { name: string; description: string }, checks: ReelLookChecks): ReelRenderState {
  const paths = samplePaths(round, letter, version)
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

function previewPathsOf(state: ReelRenderState) {
  // The opening still is the look's cover (a picture, for galleries); the samples follow.
  return [...state.stills.map((s) => ({ path: s.path, label: s.role === 'opening' ? 'cover' : s.role })), { path: state.tall.path, label: 'Tall sample' }, { path: state.wide.path, label: 'Wide sample' }]
}

async function brandNameOf(service: Service, workspaceId: string): Promise<string> {
  const { data } = await service.from('client_workspaces').select('name').eq('id', workspaceId).maybeSingle()
  return ((data as { name?: string | null } | null)?.name ?? '').trim()
}

/** Queue A, B and C. Safe to run again: a look already queued is kept. */
export async function planReelLooks(service: Service, job: StyleGenerationJob): Promise<{ ok: boolean }> {
  const round = await loadRound(service, job)
  if (round.status !== 'running') return { ok: false }
  if (round.inputs.stage === 'rendering') return { ok: true }
  if (round.inputs.stage !== 'planning') return { ok: false }
  const learned = videoKitSchema.safeParse(round.inputs.learned)
  if (!learned.success || learned.data.format !== 'reel') {
    await failRound(service, round, 'The look learned from the example could not be read. Nothing was charged.')
    return { ok: false }
  }
  for (const look of threeLooks(learned.data)) {
    const state = queuedState(round, look.letter, 1, look, checkReelLook(look.kit))
    const { error } = await service.from('brand_style_variations').insert({
      generation_id: round.id,
      letter: look.letter,
      version: 1,
      parent_variation_id: null,
      spec: { kind: 'reel', kit: look.kit, name: look.name, description: look.description },
      preview_paths: previewPathsOf(state),
      paint_state: state,
    })
    // Already queued by an earlier attempt of this step: kept as it is.
    if (error && error.code !== '23505') throw new Error(`reel style rounds: could not queue look ${look.letter}: ${error.message}`)
  }
  await saveRound(service, round, { ...round.inputs, stage: 'rendering', planCostUsd: 0, planCostComplete: true }, 'running')
  return { ok: true }
}

// ── Fixing a look with a note ────────────────────────────────────────────────────────────────────

export const REEL_NOTE_SYSTEM = `You edit a news brand's reel template, given as JSON, to do what the editor's note asks.
Change only what the note asks: boxes (x, y, width, height are fractions of the 9:16 frame), sizePx, case, align, weight, family, colour, the subtitles' position and size, wideFit, and the sequence's seconds.
Keep every box inside the frame (x + width <= 1, y + height <= 1). Never add words, names, facts or headlines; never remove a page.
Return the whole template as JSON only, with the same keys, and nothing else.`

/**
 * A new version of a look from a typed note (ENG-1855): the model edits the template, the result is
 * checked, and the version is queued for rendering. Its hold is a redo's (outside the weekly cap) and
 * settles at the edit's real cost × 2.25. Throws a refusal a person can read.
 */
export async function reviseReelLook(
  service: Service,
  job: StyleGenerationJob,
  letter: StyleLetter,
  note: string,
  call: typeof callOpenRouterWithFinishReason = callOpenRouterWithFinishReason,
): Promise<{ version: number }> {
  const round = await loadRound(service, job)
  if (!(await staffStillAuthorised(service, round.workspaceId, job.actorUserId))) throw new StyleRoundRefusal(STAFF_ONLY, 403)
  // One render at a time per brand (ENG-1741): a note waits for the round, and for any picture round.
  if (round.status !== 'ready') throw new StyleRoundRefusal('Wait for the round to finish before fixing a look.', 409)
  const picture = await findRunningStyleGeneration(service, round.workspaceId)
  if (picture) throw alreadyRunning(picture.id)
  const row = (await listLooks(service, round.id)).find((look) => look.letter === letter)
  const state = stateOf(row)
  if (!row || !state) throw new StyleRoundRefusal('That look was not found', 404)
  if (state.status !== 'ready') throw new StyleRoundRefusal('Only a finished look can be fixed with a note.', 400)
  if (row.version >= REEL_LOOK_MAX_VERSION) throw new StyleRoundRefusal(`A look can be fixed twice. Save version ${row.version}, or start a new round.`, 400)
  const current = videoKitSchema.safeParse(row.spec?.kit)
  if (!current.success) throw new StyleRoundRefusal('That look could not be read.', 400)
  // The round is claimed BEFORE the edit is paid for (review): only the note that turns ready into
  // running goes on; a second note, or a round that moved, is refused here, free.
  let claimed = false
  try {
    claimed = await saveRound(service, round, { ...round.inputs, stage: 'rendering', error: null }, 'running', round.updatedAt)
  } catch {
    claimed = false
  }
  if (!claimed) throw new StyleRoundRefusal('Another change is already being made for this brand. Try again in a minute.', 409)
  const release = async () => {
    const now = await readReelRound(service, round.workspaceId, round.id)
    if (now?.status === 'running') await saveRound(service, now, { ...now.inputs, stage: 'done' }, 'ready').catch(() => undefined)
  }
  let costUsd = 0
  let complete = true
  let edited: VideoKit | null = null
  try {
    const completion = await call(REEL_NOTE_SYSTEM, `Note: ${note.trim()}\n\nTemplate:\n${JSON.stringify(current.data)}`, {
      model: GEMINI_FLASH_LATEST_MODEL, temperature: 0.1, maxTokens: 12_000, responseFormat: { type: 'json_object' }, timeout: 90_000, maxRetries: 1, tag: 'brand.reel_look_note', workspaceId: round.workspaceId,
    })
    if (completion.costUsd == null) complete = false
    else costUsd = completion.costUsd
    await recordOpenRouterCost(service, { workspaceId: round.workspaceId, actorUserId: job.actorUserId, operation: REEL_NOTE_OPERATION, completion }).catch(() => undefined)
    const parsed = completion.finishReason === 'stop' ? videoKitSchema.safeParse(parseAIResponse(completion.content)) : null
    // The edit may not change what the template IS: its format, its pages, its words' sources.
    if (parsed?.success && parsed.data.format === 'reel' && sameShape(current.data, parsed.data)) edited = parsed.data
  } catch {
    complete = false
  }
  if (!edited) {
    await release()
    throw new StyleRoundRefusal('That note could not be turned into a change. Nothing was charged. Try saying it another way.', 400)
  }
  const version = row.version + 1
  const look = { name: state.name, description: `${state.description} Fixed: ${note.trim()}`.slice(0, 300) }
  const next = queuedState(round, letter, version, look, checkReelLook(edited))
  const { error } = await service.from('brand_style_variations').insert({
    generation_id: round.id,
    letter,
    version,
    parent_variation_id: row.id,
    spec: { kind: 'reel', kit: edited, name: look.name, description: look.description, note: note.trim(), noteCostUsd: costUsd, noteCostComplete: complete },
    preview_paths: previewPathsOf(next),
    paint_state: next,
  })
  if (error) {
    await release()
    throw new Error(`reel style rounds: could not queue the new version: ${error.message}`)
  }
  return { version }
}

/** The edit kept every page and every text slot's source: only places and looks moved. PURE. */
export function sameShape(before: VideoKit, after: VideoKit): boolean {
  const pages = (k: VideoKit) => Object.keys(k.pages).sort().join(',')
  if (pages(before) !== pages(after)) return false
  return Object.entries(before.pages).every(([key, page]) => {
    const other = after.pages[key as keyof VideoKit['pages']]
    const words = (p: KitPage | undefined) => (p?.texts ?? []).map((t) => `${t.content}:${t.text ?? ''}`).sort().join('|')
    return Boolean(other) && words(page as KitPage) === words(other)
  })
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

/** The stock clips samples play on when the brand has no kept clip (ENG-1855): the app's own files. */
export const STOCK_SAMPLE_CLIPS = { tall: '/landing/spicesouk.mp4', wide: '/landing/marinadusk.mp4' } as const

/**
 * The sample's version of a template: its title and name card shortened together to fit inside a
 * sample of `footageSeconds` (the renderer drops openers past 40% of the footage, and a sample must show
 * what the template has: review), the end card at most 2 s. PURE.
 */
export function sampleKit(kit: VideoKit, footageSeconds: number = REEL_SAMPLE_SECONDS.tall): VideoKit {
  if (!kit.sequence) return kit
  const title = Math.min(kit.sequence.titleSeconds, 2.5)
  const name = Math.min(kit.sequence.nameCardSeconds, 2)
  const room = Math.max(0, footageSeconds * 0.38)
  const scale = title + name > room && title + name > 0 ? room / (title + name) : 1
  const round = (n: number) => Math.round(n * 100) / 100
  return { ...kit, sequence: { ...kit.sequence, titleSeconds: round(title * scale), nameCardSeconds: round(name * scale), endCardSeconds: Math.min(kit.sequence.endCardSeconds, 2) } }
}

/** Render one look's samples and store them. Throws on anything that would leave a sample wrong. */
async function renderSamples(service: Service, round: ReelRoundRow, kit: VideoKit, state: ReelRenderState, deps: RenderDeps): Promise<ReelRenderState> {
  await ensureVideoKitFonts()
  const branding = await loadReelBranding(service, round.workspaceId)
  const brandName = await brandNameOf(service, round.workspaceId)
  const workDir = await mkdtemp(join(tmpdir(), 'reel-look-'))
  try {
    const samples = round.inputs.samples
    const fetched = new Map<string, string>()
    const local = async (sample: ReelSampleClip, name: string) => {
      const known = fetched.get(sample.storagePath)
      if (known) return known
      const got = await (deps.fetchKept ?? fetchKeptSource)(service, { source_storage_path: sample.storagePath, source_storage_provider: sample.storageProvider as never, source_video_url: null }, join(workDir, name))
      if (!got) throw new Error('the brand\'s clip could not be read back')
      fetched.set(sample.storagePath, got.path)
      return got.path
    }
    const stock = async (which: 'tall' | 'wide') => {
      const path = join(workDir, `stock-${which}.mp4`)
      const res = await (deps.fetchStock ?? ((url: string) => fetch(url, { signal: AbortSignal.timeout(30_000) })))(`${appSiteUrl()}${STOCK_SAMPLE_CLIPS[which]}`)
      if (!res.ok) throw new Error(`the stock clip could not be read (${res.status})`)
      await writeFile(path, Buffer.from(await res.arrayBuffer()))
      return path
    }
    const colours = { accent: branding.colors.accentHex, ground: branding.colors.groundHex, ink: branding.colors.inkHex }
    const render = async (which: 'tall' | 'wide') => {
      const sample = samples ? samples[which] : null
      const path = sample ? await local(sample, `${which}-source.mp4`) : await stock(which)
      const probed = await probeMedia(path)
      if (!probed.width || !probed.height) throw new Error('the clip could not be opened')
      const seconds = REEL_SAMPLE_SECONDS[which]
      const clip = sample
        ? sampleClip(sample, path, { width: probed.width, height: probed.height, durationSeconds: probed.durationSeconds, hasAudio: probed.hasAudio }, seconds)
        : { path, startSeconds: 0, endSeconds: Math.min(seconds, probed.durationSeconds ?? seconds), clean: { x: 0, y: 0, width: probed.width, height: probed.height }, focus: { x: probed.width / 2, y: probed.height * 0.4 }, hasAudio: probed.hasAudio }
      const outPath = join(workDir, `${which}.mp4`)
      // The tall sample is the template reel; the wide one shows how landscape footage fits.
      const look = which === 'tall' ? sampleKit(kit, clip.endSeconds - clip.startSeconds) : { ...kit, sequence: undefined }
      const done = await renderKitReelSequence({
        kit: look,
        format: 'reel',
        colours,
        text: { brandName, headline: samples?.headline ?? PLACEHOLDER_HEADLINE, speakerName: 'Speaker Name', speakerRole: 'Their role', sourceCredit: 'Video: Source', page: { index: 1, total: 1 } },
        logo: branding.logo?.png ?? null,
        brandHeadingFont: branding.fontFamily,
        still: null,
        clips: [clip],
        clipShape: { width: probed.width, height: probed.height },
        words: kit.subtitles.show ? sampleSubtitleWords(clip.endSeconds - clip.startSeconds) : null,
        subtitleColours: branding.colors,
        // The sample's subject look is charged to the round's brand like its read.
        // The person who started the round, as every other cost of the round (review: not the workspace id).
        publisherId: round.createdBy ?? undefined,
        ...(deps.trackSubject ? { trackSubject: deps.trackSubject } : {}),
        outPath,
        workDir: join(workDir, which),
        timeoutMs: () => 240_000,
      })
      return { outPath, seconds: done.seconds }
    }
    const tallOut = await render('tall')
    const wideOut = await render('wide')
    await upload(service, state.tall.path, await readFile(tallOut.outPath), 'video/mp4')
    await upload(service, state.wide.path, await readFile(wideOut.outPath), 'video/mp4')
    const at = { opening: 0.08, middle: 0.5, end: 0.93 } as const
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
  /** A test passes its own: the stock clips' fetch and the subject look. */
  fetchStock?: (url: string) => Promise<Response>
  trackSubject?: (clip: KitVideoClip) => Promise<Array<{ t: number; x: number; y: number }> | null>
}

export interface ReaderDeps {
  read?: typeof readReelTemplateFromLink
}

/** The look's share of the round's cost: reading and planning, split over the five looks. PURE. */
export function lookShareUsd(inputs: Pick<ReelRoundInputs, 'readCostUsd' | 'planCostUsd' | 'readCostComplete' | 'planCostComplete'>): { costUsd: number; complete: boolean } {
  return { costUsd: (inputs.readCostUsd + inputs.planCostUsd) / REEL_LOOK_LETTERS.length, complete: inputs.readCostComplete && inputs.planCostComplete }
}

/** A first version shares the round's reading; a note's version costs its own edit. PURE. */
export function lookShareFor(inputs: Parameters<typeof lookShareUsd>[0], row: { version: number; spec: LookRow['spec'] }): { costUsd: number; complete: boolean } {
  if (row.version <= 1) return lookShareUsd(inputs)
  return { costUsd: Number(row.spec?.noteCostUsd ?? 0), complete: row.spec?.noteCostComplete !== false }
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
  const share = lookShareFor(round.inputs, row)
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
    version: row.version,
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
  // Every version counts (review: a failed note must not hide the version 1 that was charged).
  const kept = (await listAllLooks(service, round.id)).filter((row) => row.charge_status === 'held' || row.charge_status === 'settling' || row.charge_status === 'settled' || row.charge_status === 'indeterminate').length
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
      version: row.version,
      note: row.spec?.note ?? null,
      notice: row.newerFailed ? `Version ${row.newerFailed.version} could not be made${stateOf(row.newerFailed)?.error ? ` (${stateOf(row.newerFailed)!.error})` : ''}. Version ${row.version} is kept.` : null,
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
    learned: round.inputs.learnedNotes,
    leftOut: round.inputs.leftOut,
    madeByUs: round.inputs.madeByUs,
    onStock: !round.inputs.samples,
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
      const saved = (await listAllLooks(service, round.id)).some((row) => row.adopted_reel_style_id)
      if (round.status === 'running' || !saved) {
        active = { id: round.id, kind: 'reel', stage: round.inputs.stage, readyCount: rows.filter((row) => stateOf(row)?.status === 'ready').length, total: rows.length || REEL_LOOK_LETTERS.length }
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
 * Save a rendered look (its latest version): it joins the shared template gallery (ENG-1854) and
 * becomes one of this brand's video styles, matched to stories by `tags`; `useNow` makes it the
 * brand's reel default. Saving the same look twice returns the first save.
 */
export async function adoptReelLook(
  service: Service,
  job: StyleGenerationJob,
  letter: StyleLetter,
  name: string,
  useNow: boolean,
  tags: readonly string[] = [],
): Promise<{ styleId: string; templateRef: string | null }> {
  const round = await loadRound(service, job)
  if (!(await staffStillAuthorised(service, round.workspaceId, job.actorUserId))) throw new StyleRoundRefusal(STAFF_ONLY, 403)
  const row = (await listLooks(service, round.id)).find((look) => look.letter === letter)
  const state = stateOf(row)
  if (!row || !state) throw new StyleRoundRefusal('That look was not found', 404)
  if (state.status !== 'ready') throw new StyleRoundRefusal('That look is not ready to save yet.', 400)
  if (row.adopted_reel_style_id) {
    if (useNow) {
      const made = await setVideoKitDefault(service, round.workspaceId, { styleId: row.adopted_reel_style_id })
      if (!made.ok) throw new StyleRoundRefusal(made.error, made.status === 404 ? 404 : 409)
    }
    return { styleId: row.adopted_reel_style_id, templateRef: null }
  }
  const kit = videoKitSchema.safeParse(row.spec?.kit)
  if (!kit.success) throw new StyleRoundRefusal('That look could not be read.', 400)
  const shared = await saveReelTemplate(service, {
    name,
    kit: kit.data,
    description: state.description || state.name,
    sourceUrl: round.inputs.links[0] ?? null,
    leftOut: round.inputs.leftOut,
    madeByUs: kit.data.sequence?.madeByUs ?? [],
    createdBy: job.actorUserId,
    createdIn: round.workspaceId,
  })
  if (!shared.ok) throw new Error(`reel style rounds: ${shared.error}`)
  const used = await useTemplateForBrand(service, round.workspaceId, { ref: shared.ref, tags, makeDefault: useNow, name })
  if (!used.ok) {
    if (used.status === 409 || used.status === 400) throw new StyleRoundRefusal(used.error, used.status)
    throw new Error(`reel style rounds: ${used.error}`)
  }
  if (!used.styleId) throw new Error('reel style rounds: the style was saved without an id')
  const styleId = used.styleId
  await service.from('brand_reel_styles').update({ generated_variation_id: row.id }).eq('id', styleId).eq('client_workspace_id', round.workspaceId)
  // Two saves at once: the first to link the look wins, the other's copy goes (the shared template stays: harmless).
  const { data: linked, error } = await service.from('brand_style_variations')
    .update({ adopted_reel_style_id: styleId, updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('generation_id', round.id).is('adopted_reel_style_id', null)
    .select('id').maybeSingle()
  if (error) throw new Error(`reel style rounds: could not link the saved style: ${error.message}`)
  if (!linked) {
    await service.from('brand_reel_styles').delete().eq('id', styleId).eq('client_workspace_id', round.workspaceId).eq('is_kit_default', false)
    // Its gallery copy goes too: a race must not leave a second template for every brand (review).
    await archiveReelTemplate(service, shared.ref).catch(() => false)
    const { data: winner } = await service.from('brand_style_variations').select('adopted_reel_style_id').eq('id', row.id).maybeSingle()
    const other = (winner as { adopted_reel_style_id?: string | null } | null)?.adopted_reel_style_id
    if (!other) throw new StyleRoundRefusal('The style could not be saved. Try again.', 409)
    return { styleId: other, templateRef: shared.ref }
  }
  return { styleId, templateRef: shared.ref }
}

export function reelLookLetter(value: string): StyleLetter {
  const letter = value.toUpperCase()
  // Rounds before ENG-1855 had five looks: their D and E can still be saved.
  if (!(STYLE_LETTERS as readonly string[]).includes(letter)) throw new StyleRoundRefusal('A look is a letter from A to C.', 400)
  return letter as StyleLetter
}
