/**
 * ENG-1174 (A5) — learn a reel style from a brand's example reels.
 *
 * Each example is downloaded (a link) or read back (an upload) and WATCHED once by the video model,
 * which reports the PUBLISHER'S added layer in the recipe's vocabulary (`reel-style-recipe.ts`):
 * where the video sits, the headline's box, colour, case, position and timing, the logo's corner,
 * an end card. Measured 8 Oct on the team's 16 example reels: with the "publisher layer, not the
 * footage" framing the read matched the frames 16 of 16 times; without it, 2 of 4 copied the
 * footage's own captions into the style.
 *
 * Then only what REPEATS is kept: a per-field vote across the examples (a value at least half of
 * them share; numbers by their median). A field with no majority falls back to the built-in default.
 * No second model call: the merge is code, so a person can see why a field came out as it did.
 *
 * At least two examples must be read (three or more recommended). A person then confirms a drawn
 * sample before the style is used. Costs are recorded (`reel_style_learn`) and paid by A47 — this is
 * Brand Setup, not a piece of content.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  GEMINI_VIDEO_MODEL,
  OPENROUTER_PROVIDER_GOOGLE_VERTEX,
  callOpenRouterVideoDetailed,
  parseAIResponse,
} from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { isHdrVideo, prepareVideoForAnalysis } from '@/lib/agent/prepare-video'
import { MAX_SOURCE_VIDEO_BYTES, decideVideoTransport } from '@/lib/agent/watch-video'
import { parseUploadObjectPath } from '@/lib/agent/chat-video-upload'
import { acquireSocialVideo, classifyReelSourceUrl } from '@/lib/ingest/social-post-media'
import { TRANSIENT_VIDEO_BUCKET } from '@/lib/workspace/workspace-references'

import { probeMedia } from './compose-seventy-thirty'
import { z } from 'zod'

import { BUILT_IN_RECIPES, NO_SUBTITLES, RECIPE_COLOURS, describeRecipe, reelStyleRecipeSchema, type ReelStyleRecipe } from './reel-style-recipe'

export const STYLE_LEARN_LEDGER_OPERATION = 'reel_style_learn'
export const STYLE_LEARN_TAG = 'reel.style_learn'
export const STYLE_EXAMPLES_MIN = 2
export const STYLE_EXAMPLES_MAX = 6
/** After this, no second round of examples starts (a round is a download plus a 90 s read). */
const SECOND_ROUND_LATEST_MS = 120_000

export interface StyleExample {
  kind: 'link' | 'upload'
  url?: string
  storage_path?: string
  /** What the model read from this example (recipe vocabulary), when it could be read. */
  read?: ReelStyleRecipe
  error?: string
}

const READ_EXAMPLE = BUILT_IN_RECIPES.headline_top

export const STYLE_READ_SYSTEM = [
  "You study ONE example reel from a news brand's Instagram to copy its LOOK onto other videos.",
  "Report only the PUBLISHER'S added layer: the headline box and text the brand put on top, its colour,",
  'shape and position, when it shows, the brand logo, and an end card. IGNORE the footage itself: text that',
  'is part of the filmed scene, the original creator\'s captions, and other accounts\' logos. Subtitles are the',
  'one exception: report them under subtitles when the BRAND adds them in its own style (the same look as its',
  'headline layer), never when they came with the creator\'s footage.',
  '',
  'Answer in exactly this vocabulary (anything else is dropped):',
  '- layout: "full" (the video fills the screen), "boxed" (the video sits in a box on a plain colour), "framed" (a coloured frame around the video)',
  '- headline.show: is there a headline the brand added?',
  '- headline.position: "top", "bottom" or "auto" (it moves to wherever the picture is clear)',
  '- headline.timing: "whole" (stays on) or "first_seconds" (shown at the start, then gone); headline.seconds: how long, if first_seconds',
  '- headline.box.shape: "square", "rounded" or "none"; headline.box.fill: "accent" (the brand\'s strong colour), "ground" (its',
  '  dark or base colour), "white" or "black"; headline.box.opacity: 0.3 to 1; headline.box.bar: a coloured bar down the left edge, or "none"',
  '- headline.text.colour: "accent", "ground", "ink", "white", "black" or "auto"; headline.text.case: "upper" or "as_written"',
  '- logo.show, logo.corner: "top_left", "top_right", "bottom_left", "bottom_right" or "auto"',
  '- endCard.show: a closing card in the brand colour; endCard.seconds',
  '- pacing.maxSeconds: how long the reel runs',
  '- seenOnScreenSourceTag: does the brand print a "Source:" or "Video:" credit on screen?',
  '- subtitles.show: does the brand add subtitles of what people say? subtitles.style: "lines" (a few words at a time) or',
  '  "word_highlight" (the word being spoken lights up); subtitles.box: "box" (on a dark box) or "none" (bare text with an',
  '  outline); subtitles.highlight: the lit-up word\'s colour, in the colour words above; subtitles.case: "upper" or "as_written"',
  '',
  'Reply with JSON only, exactly this shape:',
  JSON.stringify(READ_EXAMPLE),
].join('\n')

/** One example's read, or null when the model gave nothing usable. PURE. */
const coreReplySchema = z.object({
  layout: z.enum(['full', 'boxed', 'framed']),
  headline: z.union([
    // No headline the brand added: nothing more to say about its box.
    z.object({ show: z.literal(false) }).loose(),
    z.object({
      show: z.literal(true),
      // Bare text has no fill to name.
      box: z.union([
        z.object({ shape: z.literal('none') }).loose(),
        z.object({ shape: z.enum(['square', 'rounded']), fill: z.enum(RECIPE_COLOURS) }).loose(),
      ]),
    }).loose(),
  ]),
}).loose()

export function readStyleReply(raw: unknown): ReelStyleRecipe | null {
  if (!raw || typeof raw !== 'object') return null
  // Every recipe field has a default, so the CORE of the answer is read strictly: a reply that does
  // not say, in the vocabulary, where the video sits and what the headline's box is, is no read.
  if (!coreReplySchema.safeParse(raw).success) return null
  const parsed = reelStyleRecipeSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

/**
 * The value MORE than half of the reads share — and at least two of them — else null. A tie, or one
 * example against one, is not something that repeats (review of ENG-1174).
 */
function majority<T>(values: readonly T[]): T | null {
  const counts = new Map<string, { value: T; n: number }>()
  for (const value of values) {
    const key = JSON.stringify(value)
    counts.set(key, { value, n: (counts.get(key)?.n ?? 0) + 1 })
  }
  const best = [...counts.values()].sort((a, b) => b.n - a.n)[0]
  return best && best.n >= 2 && best.n * 2 > values.length ? best.value : null
}

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

/** Keep only what repeats across the examples; a field with no majority keeps the built-in default. PURE. */
export function mergeStyleReads(reads: readonly ReelStyleRecipe[]): ReelStyleRecipe {
  const base = BUILT_IN_RECIPES.headline_top
  const pick = <T>(get: (r: ReelStyleRecipe) => T, fallback: T): T => majority(reads.map(get)) ?? fallback
  const headlineShows = pick((r) => r.headline.show, base.headline.show)
  // Only the reads that HAVE a headline say anything about how it looks.
  const withHeadline = reads.filter((r) => r.headline.show)
  const h = <T>(get: (r: ReelStyleRecipe) => T, fallback: T): T => (withHeadline.length > 0 ? majority(withHeadline.map(get)) ?? fallback : fallback)
  const timing = h((r) => r.headline.timing, base.headline.timing)
  const firstSeconds = withHeadline.filter((r) => r.headline.timing === 'first_seconds').map((r) => r.headline.seconds)
  const withEndCard = reads.filter((r) => r.endCard.show)
  return reelStyleRecipeSchema.parse({
    layout: pick((r) => r.layout, base.layout),
    headline: {
      show: headlineShows,
      // No agreement on WHERE: wherever the picture is clear, never a position nobody showed us
      // (staging, 9 Oct: three outlets' reels, bottom / auto / top).
      position: h((r) => r.headline.position, 'auto'),
      timing,
      seconds: timing === 'first_seconds' && firstSeconds.length > 0 ? median(firstSeconds) : base.headline.seconds,
      box: {
        shape: h((r) => r.headline.box.shape, base.headline.box.shape),
        fill: h((r) => r.headline.box.fill, base.headline.box.fill),
        opacity: withHeadline.length > 0 ? median(withHeadline.map((r) => r.headline.box.opacity)) : base.headline.box.opacity,
        bar: h((r) => r.headline.box.bar, base.headline.box.bar),
      },
      text: {
        colour: h((r) => r.headline.text.colour, base.headline.text.colour),
        case: h((r) => r.headline.text.case, base.headline.text.case),
      },
    },
    logo: {
      show: pick((r) => r.logo.show, base.logo.show),
      corner: majority(reads.filter((r) => r.logo.show).map((r) => r.logo.corner)) ?? 'auto',
    },
    endCard: { show: pick((r) => r.endCard.show, false), seconds: withEndCard.length > 0 ? median(withEndCard.map((r) => r.endCard.seconds)) : 2 },
    pacing: { maxSeconds: median(reads.map((r) => r.pacing.maxSeconds)) },
    seenOnScreenSourceTag: pick((r) => r.seenOnScreenSourceTag, false),
    // ENG-1180 — only a majority showing the brand's own subtitles turns them on.
    subtitles: subtitlesFrom(reads),
  })
}

function subtitlesFrom(reads: readonly ReelStyleRecipe[]): ReelStyleRecipe['subtitles'] {
  if (majority(reads.map((r) => r.subtitles.show)) !== true) return NO_SUBTITLES
  const shown = reads.filter((r) => r.subtitles.show)
  const s = <T>(get: (r: ReelStyleRecipe['subtitles']) => T, fallback: T): T => majority(shown.map((r) => get(r.subtitles))) ?? fallback
  return {
    show: true,
    style: s((x) => x.style, NO_SUBTITLES.style),
    box: s((x) => x.box, NO_SUBTITLES.box),
    highlight: s((x) => x.highlight, NO_SUBTITLES.highlight),
    case: s((x) => x.case, NO_SUBTITLES.case),
  }
}

export interface LearnDeps {
  acquire?: typeof acquireSocialVideo
  callModel?: typeof callOpenRouterVideoDetailed
}

/**
 * Learn the style row `styleId` from its examples. Ends `ready` (with a recipe and a description) or
 * `failed` (with the reason). Never throws.
 */
export async function learnReelStyle(service: SupabaseClient, styleId: string, actorUserId: string | null, deps: LearnDeps = {}): Promise<'ready' | 'failed'> {
  const { data: row } = await service.from('brand_reel_styles').select('id, client_workspace_id, examples, status').eq('id', styleId).maybeSingle()
  const style = row as { id: string; client_workspace_id: string; examples: StyleExample[]; status: string } | null
  if (!style || style.status !== 'learning') return 'failed'
  const costRefs: Array<{ provider: string; external_id: string | null; cost_usd: number | null; recorded: boolean }> = []
  const workDir = await mkdtemp(join(tmpdir(), `style-${styleId.slice(0, 8)}-`))
  try {
    // Three at a time: six 200 MB downloads at once would not fit the function's memory.
    const learnOne = async (example: StyleExample, index: number): Promise<StyleExample> => {
      try {
        const dir = await mkdtemp(join(workDir, `ex${index}-`))
        const file = await fetchExample(service, style.client_workspace_id, actorUserId, example, dir, costRefs, deps)
        if ('error' in file) return { ...example, error: file.error }
        const read = await readExample(service, style.client_workspace_id, actorUserId, file, costRefs, deps)
        return read ? { ...example, read } : { ...example, error: 'The example could not be watched.' }
      } catch {
        return { ...example, error: 'The example could not be read.' }
      }
    }
    const all = style.examples.slice(0, STYLE_EXAMPLES_MAX)
    const examples: StyleExample[] = []
    const started = Date.now()
    for (let i = 0; i < all.length; i += 3) {
      // A second round starts only with room for it (downloads + one 90 s read) inside the function's
      // 300 s; what was read so far is merged if it is enough.
      if (i > 0 && Date.now() - started > SECOND_ROUND_LATEST_MS) {
        examples.push(...all.slice(i).map((e) => ({ ...e, error: 'Not read: there was not time for every example.' })))
        break
      }
      examples.push(...await Promise.all(all.slice(i, i + 3).map((e, j) => learnOne(e, i + j))))
    }
    const reads = examples.flatMap((e) => (e.read ? [e.read] : []))
    if (reads.length < STYLE_EXAMPLES_MIN) {
      await service.from('brand_reel_styles').update({
        status: 'failed',
        examples,
        error: `Only ${reads.length} of ${examples.length} examples could be read; at least ${STYLE_EXAMPLES_MIN} are needed. Try other links, or upload the videos.`,
        cost_refs: costRefs,
        updated_at: new Date().toISOString(),
      }).eq('id', styleId)
      return 'failed'
    }
    const recipe = mergeStyleReads(reads)
    await service.from('brand_reel_styles').update({
      status: 'ready',
      recipe,
      description: describeRecipe(recipe),
      examples,
      error: null,
      cost_refs: costRefs,
      updated_at: new Date().toISOString(),
    }).eq('id', styleId)
    return 'ready'
  } catch (error) {
    await service.from('brand_reel_styles').update({ status: 'failed', error: 'The style could not be learned. Try again.', cost_refs: costRefs, updated_at: new Date().toISOString() }).eq('id', styleId)
    console.error('[reel-style-learn] failed', { styleId, error: (error as Error).message })
    return 'failed'
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function fetchExample(
  service: SupabaseClient,
  workspaceId: string,
  actorUserId: string | null,
  example: StyleExample,
  dir: string,
  costRefs: Array<{ provider: string; external_id: string | null; cost_usd: number | null; recorded: boolean }>,
  deps: LearnDeps,
): Promise<{ path: string; bytes: number } | { error: string }> {
  if (example.kind === 'upload' && example.storage_path) {
    const prefix = `${TRANSIENT_VIDEO_BUCKET}/`
    const objectPath = example.storage_path.startsWith(prefix) ? parseUploadObjectPath(example.storage_path.slice(prefix.length), workspaceId) : null
    if (!objectPath) return { error: 'That upload could not be matched to this workspace.' }
    const { data, error } = await service.storage.from(TRANSIENT_VIDEO_BUCKET).download(objectPath)
    if (error || !data) return { error: 'The uploaded video could not be read back.' }
    const buffer = Buffer.from(await data.arrayBuffer())
    if (buffer.length === 0 || buffer.length > MAX_SOURCE_VIDEO_BYTES) return { error: 'The uploaded video is empty or too large.' }
    const path = join(dir, 'source.mp4')
    await writeFile(path, buffer)
    return { path, bytes: buffer.length }
  }
  const target = classifyReelSourceUrl(example.url ?? '')
  if (!target.ok || target.platform === 'youtube') return { error: 'That link is not an Instagram, TikTok or X video post.' }
  // The download is on the ledger under its own operation, attributed to the workspace.
  const sink = { service, workspaceId, actorUserId }
  const got = await (deps.acquire ?? acquireSocialVideo)(target, { destDir: dir, maxBytes: MAX_SOURCE_VIDEO_BYTES, sink })
  const run = got as { runId?: string; costUsd?: number | null }
  if (target.platform !== 'x') costRefs.push({ provider: 'apify', external_id: run.runId ?? null, cost_usd: run.costUsd ?? null, recorded: Boolean(run.runId) })
  if (!got.ok) return { error: 'That post could not be downloaded. Upload the video instead.' }
  return { path: got.path, bytes: got.bytes }
}

async function readExample(
  service: SupabaseClient,
  workspaceId: string,
  actorUserId: string | null,
  file: { path: string; bytes: number },
  costRefs: Array<{ provider: string; external_id: string | null; cost_usd: number | null; recorded: boolean }>,
  deps: LearnDeps,
): Promise<ReelStyleRecipe | null> {
  const probed = await probeMedia(file.path)
  if (!probed.durationSeconds) return null
  let transport = decideVideoTransport(file.bytes, probed.durationSeconds)
  if (transport.kind === 'refuse') return null
  if (transport.kind === 'inline' && (await isHdrVideo(file.path))) transport = decideVideoTransport(file.bytes, probed.durationSeconds, true)
  const video = transport.kind === 'shrink' ? (await prepareVideoForAnalysis(file.path)).bytes : await readFile(file.path)
  try {
    const completion = await (deps.callModel ?? callOpenRouterVideoDetailed)(STYLE_READ_SYSTEM, { base64: video.toString('base64'), mimeType: 'video/mp4' }, `The reel is ${probed.durationSeconds.toFixed(1)} seconds long.`, {
      model: GEMINI_VIDEO_MODEL,
      provider: { only: [OPENROUTER_PROVIDER_GOOGLE_VERTEX], allow_fallbacks: false },
      maxTokens: 2_000,
      reasoning: { effort: 'low' },
      // Inside the 300 s function with room for two rounds of three: one attempt, 90 s.
      timeout: 90_000,
      maxRetries: 1,
      tag: STYLE_LEARN_TAG,
      workspaceId,
    })
    const recorded = await recordOpenRouterCost(service, { workspaceId, actorUserId, operation: STYLE_LEARN_LEDGER_OPERATION, completion })
    costRefs.push({ provider: 'openrouter', external_id: completion.requestId ?? null, cost_usd: completion.costUsd ?? null, recorded: recorded.recorded })
    if (completion.finishReason !== 'stop') return null
    return readStyleReply(parseAIResponse(completion.content))
  } catch {
    costRefs.push({ provider: 'openrouter', external_id: null, cost_usd: null, recorded: false })
    return null
  }
}
