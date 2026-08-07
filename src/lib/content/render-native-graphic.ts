/**
 * Native carousel graphics — the replacement for the A47 Figma-template compositor
 * (`render-figma-slides.ts`) on the agent/automation path.
 *
 * Each slide is generated NATIVELY: a full-bleed editorial image from Seedream, conditioned on the
 * client's brand palette + reference photos (`loadClientImageBranding`), then the slide's headline/
 * lettering is drawn INTO the image by the model (2026-07-26); no text layer is composed on top. No Figma
 * templates, no `composeSlideServer`. Output lands in `content_outputs.generated_image_urls` (a flat
 * `string[]`), which the feed, publishing, and editors all duck-type on.
 *
 * One single-slide renderer (`renderNativeSlide`) is shared by the full-run render (agent/cron) and
 * the per-slide regenerate route, with a small retry so a transient CDN/network blip doesn't drop a
 * slide.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { onContentEdited } from '@/lib/compliance/gate'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { generateGraphicImage } from '@/lib/ai/generate-graphic-image'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { buildLensVoiceBrief } from '@/lib/lens/lens-brief'
import { LensBudgetExceededError, type LensVersionForAssembly } from '@/lib/lens/lens-assembly'
import { reportBrandVoiceFailure } from '@/lib/ops/report-brand-voice-failure'
import { sanitizeAdHocReferencePaths } from '@/lib/workspace/workspace-references'
import sharp from 'sharp'
import { classifyImageRenderError, reportSlideRenderFailure } from '@/lib/content/image-render-telemetry'

/** Produces a TEXT-FREE editorial scene — the words are drawn by the overlay, never by the model. */
/**
 * The BAKED-IN-TEXT prompt (ENG-176 C2 / Option A, operator-directed 2026-07-26).
 *
 * The default path above is "AI background art + opaque brand-colour text boxes" — ENG-71's
 * deliberate choice, because a text layer we compose ourselves is ALWAYS legible. Against a
 * hand-drawn style reference that choice is the defect: the operator attached a doodle and got a
 * corporate infographic, because the reference could only reach the background while the red blocks
 * on top came from the brand palette. This prompt is the other architecture — ONE illustration with
 * the lettering drawn into it, in the reference's own hand — and it is used ONLY when the operator
 * actually supplied a style reference.
 *
 * The instruction is the exact inverse of the default's: there, "NEVER depict lettering"; here, the
 * lettering IS the artwork.
 */
const NATIVE_IMAGE_WITH_TEXT_SYSTEM = `You write image prompts for a single, complete social graphic that INCLUDES its own hand-lettered text.

ABSOLUTE RULE — NEVER REFUSE: always return a prompt. Any story, however sensitive, can be shown through abstract, symbolic, or atmospheric imagery — find that angle, never refuse.

Rules:
- Return ONLY the image prompt. No labels, no markdown, no quotes.
- The reference images define the STYLE: match their linework, palette, lettering, character, and composition closely. This is a style reproduction, not an interpretation.
- The headline text MUST appear in the image, drawn in the reference's own lettering style, spelled EXACTLY as given. Reproduce it verbatim, word for word.
- Compose the whole frame: the lettering and the illustration are one artwork, not a caption over a photo.
- Keep the wording SHORT and legible. Do not invent extra words, labels, or captions beyond the text supplied.
- Do NOT name real people — describe them by role or appearance. No weapons, gore, or graphic content.
- 1-3 sentences. No double quotes, em dashes, or smart quotes.`

/**
 * The pixel size every native slide is normalised to before upload.
 *
 * 9:16 — the aspect `renderNativeSlide` asks the model for. It is NOT `overlay-slide-text`'s
 * 1080x1350: that was the composed-overlay era's frame, and since the lettering is baked into the
 * illustration, scaling into 4:5 would crop the headline out of the artwork.
 */
const NATIVE_SLIDE_WIDTH = 1080
const NATIVE_SLIDE_HEIGHT = 1920

/** Wall-clock one slide's image may take. Slides run in sequence under a shared route budget, so a
 *  per-slide bound is what keeps a multi-slide carousel inside it. */
const PER_SLIDE_BUDGET_MS = 90_000

const SLIDE_RETRIES = 2 // total attempts = 1 + SLIDE_RETRIES; guards transient "fetch failed" CDN blips

export interface RenderNativeGraphicResult {
  ok: boolean
  skipped?: boolean
  rendered: number
  total: number
  imageUrls: string[]
  error?: string
}

interface Slide {
  position?: number
  content?: { headline?: string; body?: string; credit?: string } & Record<string, unknown>
}

/** The per-run context every slide render needs — resolved once, reused across slides. */
export interface NativeGraphicContext {
  contentOutputId: string
  /** The full carousel_copy object (mutated to stamp per-slide image_url, kept slide-aligned). */
  carouselCopy: { slides?: Slide[] } & Record<string, unknown>
  slides: Slide[]
  brandContext: string
  palette: string[]
  credit: string
  referenceImageUrls: string[]
}

function cleanPrompt(p: string): string {
  return p
    .replace(/\r?\n|\r/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/—/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .trim()
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Resolve the shared render context for a run: the slide copy, the brand-voice + palette directive,
 * the client's reference images, the palette hexes (text-layer accent) and the masthead credit.
 * Returns null when the run has no carousel copy to render.
 */
export async function loadNativeGraphicContext(
  runId: string,
  serviceClient: SupabaseClient,
  /** When set (the regenerate entry passes the AUTHORIZED `content_outputs.client_workspace_id`),
   *  refuse if the run's OWN `client_workspace_id` doesn't match. That column is client-writable
   *  (`runs_update_own` has no WITH CHECK), so a caller could PATCH their run to a victim workspace
   *  AFTER authz passed on the content_output; without this pin the render would load the victim's
   *  brand kit and sign a victim object into the caller's own slide. Omitted at generation time
   *  (fresh run, no divergence possible), so that path is unchanged. */
  expectedWorkspaceId?: string | null,
): Promise<NativeGraphicContext | null> {
  const { data: co } = await serviceClient
    .from('content_outputs')
    .select('id, carousel_copy')
    .eq('run_id', runId)
    .eq('is_current', true)
    .single()
  const carouselCopy = (co?.carousel_copy ?? {}) as { slides?: Slide[] } & Record<string, unknown>
  const slides = carouselCopy.slides ?? []
  if (!co || !slides.length) return null

  // Brand voice comes from the RUN's PINNED lens version — the exact lens the run was generated with.
  // (The unified Brand Identity is workspace-keyed and its lens query is unordered, so it could resolve
  // a different/draft version; the run's pinned version is the correct one for this piece.) Everything
  // else — palette directive + the client's reference photos, palette hexes, masthead credit — comes
  // from the shared Brand Identity, with image branding turned ON.
  //
  // `lens_type` is in this SELECT because the shared assembly under `buildLensVoiceBrief` THROWS
  // on a row that omits it (the full-document key is `<lens_type>_lens_md`) — a narrowed select
  // must fail loud here, never silently degrade to a payload reconstruction (U13 · ENG-257).
  const { data: runData } = await serviceClient
    .from('runs')
    .select('client_workspace_id, metadata, lens_versions!runs_lens_version_id_fkey ( lens_type, json_payload )')
    .eq('id', runId)
    .single()
  const clientWorkspaceId =
    (runData as { client_workspace_id?: string | null } | null)?.client_workspace_id ?? null

  // Anchor guard (defense-in-depth): the run's workspace must equal the one the caller was
  // authorized for. runs.client_workspace_id is client-writable, so a caller who PATCHes their run
  // to a victim would otherwise have the render load the victim's brand kit + sign a victim object.
  if (expectedWorkspaceId != null && clientWorkspaceId !== expectedWorkspaceId) {
    console.error(
      `[native-graphic] run ${runId} workspace mismatch (run=${clientWorkspaceId}, authorized=${expectedWorkspaceId}) — refusing render`,
    )
    return null
  }

  const runLensVersion =
    (runData as { lens_versions?: LensVersionForAssembly | null } | null)?.lens_versions ?? null

  // Plan 2026-07-22-004 (R10/KTD2): the ad-hoc reference arrives ON THE RUN (an in-memory tool
  // param would not survive this rebuild). Re-validate against the run's own workspace before it
  // reaches the signer — runs.metadata is client-writable under runs_update_own RLS, so a forged
  // sibling-workspace entry must degrade to brand-only, never sign a cross-workspace object.
  const adHocReferences = clientWorkspaceId
    ? sanitizeAdHocReferencePaths(
        (runData as { metadata?: { ad_hoc_references?: unknown } } | null)?.metadata
          ?.ad_hoc_references,
        clientWorkspaceId,
      )
    : []

  const brand = await loadBrandIdentity(clientWorkspaceId, serviceClient, {
    withImageBranding: true,
    adHocReferences,
  })
  // U13 (ENG-257 / D6): the voice half of the slide prompt is the shared assembly-derived brief,
  // not a hand-rolled four-field payload reconstruction. A lens whose payload lacks the old four
  // keys but carries an approved DOCUMENT (or any of the six R10 fields) now still ships a voice;
  // the brief is bounded by the derived LENS_BRIEF_MAX_CHARS and cut at a structure boundary.
  // The workspace kit's legacy `guidelines` free-text rides in as the LAST rung, so this surface
  // walks the same three-rung ladder as the storyboard path (round 2 — it was silently dropped).
  //
  // The budget throw is the ONE assembly failure this path catches, mirroring the sibling catch
  // in `loadBrandIdentity` for the same class: a run pinned to an over-budget lens version must
  // degrade to a palette-only prompt + ONE deduped ops alert, not 500 the regenerate route that
  // rendered fine pre-U13. The missing-`lens_type` throw stays LOUD — that is a programming
  // error in this file's SELECT, not a data state (see the fail-loud test).
  let voiceBrief: string | null = null
  try {
    voiceBrief = buildLensVoiceBrief(runLensVersion, { legacyGuidelines: brand.guidelines })
  } catch (err) {
    if (!(err instanceof LensBudgetExceededError)) throw err
    console.error(
      `[native-graphic] run ${runId}: pinned lens document is over budget — rendering palette-only`,
      err.message,
    )
    await reportBrandVoiceFailure(serviceClient, {
      dedupeKey: clientWorkspaceId ?? runId,
      message:
        'Pinned lens document is over budget; the graphic rendered with NO brand voice (palette only)',
      context: {
        runId,
        workspaceId: clientWorkspaceId,
        surface: 'loadNativeGraphicContext',
        overBudget: true,
        error: err.message,
      },
    }).catch(() => {})
  }
  let brandContext = voiceBrief ?? ''
  if (brand.paletteDirective) {
    brandContext = brandContext ? `${brandContext}\n${brand.paletteDirective}` : brand.paletteDirective
  }

  return {
    contentOutputId: co.id,
    carouselCopy,
    slides,
    brandContext,
    palette: brand.palette,
    credit: brand.name,
    referenceImageUrls: brand.referenceImageUrls,
  }
}


/**
 * Persist rendered slide URLs: the compacted `generated_image_urls` (downstream-safe, no gaps) AND
 * each slide's own `content.image_url` (slide-aligned, so a per-slide regenerate can target the right
 * one). `urls[i]` aligns to `slides[i]`; empty entries are failed slides.
 */
export async function saveNativeSlideUrls(
  contentOutputId: string,
  carouselCopy: { slides?: Slide[] } & Record<string, unknown>,
  urls: string[],
  serviceClient: SupabaseClient,
): Promise<void> {
  const slides = carouselCopy.slides ?? []
  for (let i = 0; i < slides.length; i++) {
    if (urls[i]) {
      slides[i].content = { ...(slides[i].content ?? {}), image_url: urls[i] }
    }
  }
  await serviceClient
    .from('content_outputs')
    .update({ generated_image_urls: urls.filter(Boolean), carousel_copy: carouselCopy })
    .eq('id', contentOutputId)
}

/**
 * Render ONE native slide: image prompt → Seedream (brand refs) → text overlay → upload. Retries a
 * transient failure a couple of times. `feedback` (optional) steers a regeneration away from what the
 * operator disliked. Returns the public URL, or null if every attempt failed.
 */
export async function renderNativeSlide(params: {
  runId: string
  slideIndex: number
  total: number
  slide: Slide
  ctx: Pick<
    NativeGraphicContext,
    'brandContext' | 'palette' | 'credit' | 'referenceImageUrls'
  >
  serviceClient: SupabaseClient
  feedback?: string
}): Promise<string | null> {
  const { runId, slideIndex, total, slide, ctx, serviceClient, feedback } = params
  const headline = (slide.content?.headline ?? '').toString()
  const body = (slide.content?.body ?? '').toString()
  const refs = ctx.referenceImageUrls.length ? ctx.referenceImageUrls : undefined
  const feedbackLine = feedback?.trim()
    ? `\n\nThe previous image was rejected for this reason — fix it: ${feedback.trim()}`
    : ''

  let lastError = ''
  let attemptsMade = 0
  for (let attempt = 0; attempt <= SLIDE_RETRIES; attempt++) {
    attemptsMade = attempt + 1
    try {
      const userMsg = `${ctx.brandContext ? ctx.brandContext + '\n\n' : ''}Slide ${slideIndex + 1} of ${total}. Make each slide visually DISTINCT.\nHeadline: ${headline}\nContext: ${body}${feedbackLine}`

      // 2026-07-26, operator-directed: EVERY slide is now one complete image with its lettering
      // drawn in, not background art with brand-coloured text boxes stamped over it. The branch that
      // did this only for a style reference, and the legibility gate that guarded it, are both gone:
      // the operator chose looks over the guarantee, explicitly and with the risk stated. An AI that
      // draws its own words can misspell them, and nothing now catches that before it ships.
      let bakedPrompt: string
      try {
        bakedPrompt = cleanPrompt(
          await callOpenRouter(
            NATIVE_IMAGE_WITH_TEXT_SYSTEM,
            `${userMsg}\n\nText to letter into the image, verbatim: ${headline}`,
            { temperature: 0.7, maxTokens: 200 },
          ),
        )
      } catch {
        bakedPrompt = cleanPrompt(`${headline}. ${body}. Bold editorial social graphic with the headline hand-lettered into the artwork.`)
      }

      const { bytes: composed } = await generateGraphicImage({
        prompt: bakedPrompt,
        aspectRatio: '9:16',
        seedreamSize: '2K',
        referenceImageUrls: refs,
        // Slides render in sequence, so each one gets a slice of the route rather than a full budget.
        budgetMs: PER_SLIDE_BUDGET_MS,
      })

      // Normalise to ONE pixel size before upload. The old overlay path resized every slide through
      // `overlaySlideText`; deleting the overlay deleted that normalisation with it, so slide
      // dimensions became whatever rung of the ladder answered — GPT Image 2, Nano Banana Pro and
      // Seedream do not agree — and a carousel could ship with slides of differing sizes.
      //
      // `fit: 'cover'` at the SAME aspect the prompt requested is a pure scale, so nothing is
      // cropped. That matters more than usual here: since 2026-07-26 the lettering is drawn INTO the
      // image, so a crop would cut the headline itself. (This is deliberately NOT the old 1080x1350:
      // these slides are generated 9:16, and re-imposing 4:5 would crop that text away.)
      const normalised = await sharp(composed)
        .resize(NATIVE_SLIDE_WIDTH, NATIVE_SLIDE_HEIGHT, { fit: 'cover', position: 'attention' })
        .png()
        .toBuffer()

      // Content-address by attempt so a regenerate/re-render doesn't collide with the prior file.
      const path = `Graphic/${runId}/native-slide-${slideIndex + 1}-${Date.now()}.png`
      const { error: upErr } = await serviceClient.storage.from('A47').upload(path, normalised, {
        contentType: 'image/png',
        upsert: true,
      })
      if (upErr) throw new Error(`upload failed: ${upErr.message}`)
      console.log(`[render-native-graphic] slide ${slideIndex + 1} done${attempt ? ` (attempt ${attempt + 1})` : ''}`)
      return serviceClient.storage.from('A47').getPublicUrl(path).data.publicUrl
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      lastError = msg
      const cls = classifyImageRenderError(msg)
      // Retry ONLY transient blips (CDN/network/storage, exhausted 429/5xx). A moderation refusal or
      // a permanent fault is deterministic — retrying it burns money and changes nothing (#347).
      if (cls === 'transient' && attempt < SLIDE_RETRIES) {
        console.warn(`[render-native-graphic] slide ${slideIndex + 1} attempt ${attempt + 1} failed (${msg}) — retrying (transient)`)
        await sleep(800 * (attempt + 1))
        continue
      }
      console.error(`[render-native-graphic] slide ${slideIndex + 1} failed (${cls}) after ${attempt + 1} attempt(s): ${msg}`)
      break
    }
  }

  // Final failure — a slide that vanishes from `generated_image_urls` is invisible without this.
  // Deduplicated staff alert (best-effort; never throws, never blocks the run). Both callers reach
  // here: the batch render (renderNativeGraphicForRun) and the per-slide regenerate route.
  await reportSlideRenderFailure(serviceClient, {
    dedupeKey: `${runId}:${slideIndex}`,
    label: `run ${runId} slide ${slideIndex + 1}`,
    attempts: attemptsMade,
    errorClass: classifyImageRenderError(lastError),
    message: lastError || 'unknown error',
    context: { runId, slideIndex },
  })
  return null
}

export async function renderNativeGraphicForRun(
  runId: string,
  serviceClient: SupabaseClient,
): Promise<RenderNativeGraphicResult> {
  if (!process.env.OPENROUTER_API_KEY) {
    return { ok: false, rendered: 0, total: 0, imageUrls: [], error: 'OpenRouter not configured' }
  }

  const ctx = await loadNativeGraphicContext(runId, serviceClient)
  if (!ctx) {
    return { ok: false, skipped: true, rendered: 0, total: 0, imageUrls: [], error: 'Not a carousel' }
  }
  const { contentOutputId, slides } = ctx
  console.log(`[render-native-graphic] Rendering ${slides.length} native slides for run ${runId}`)
  if (ctx.referenceImageUrls.length) {
    console.log(`[render-native-graphic] Client brand look: ${ctx.referenceImageUrls.length} reference image(s) + palette directive`)
  }

  const urls: string[] = new Array(slides.length).fill('')
  const BATCH = parseInt(process.env.FIGMA_IMAGE_BATCH_SIZE || '4')
  for (let start = 0; start < slides.length; start += BATCH) {
    const batch = Array.from({ length: Math.min(BATCH, slides.length - start) }, (_, k) => start + k)
    await Promise.allSettled(
      batch.map(async (i) => {
        const url = await renderNativeSlide({ runId, slideIndex: i, total: slides.length, slide: slides[i], ctx, serviceClient })
        if (url) urls[i] = url
      }),
    )
    // Progressive save so slides surface as they land (aligned per-slide + compacted list).
    if (urls.some(Boolean)) await saveNativeSlideUrls(contentOutputId, ctx.carouselCopy, urls, serviceClient)
  }

  const finalUrls = urls.filter(Boolean)
  const rendered = finalUrls.length
  console.log(`[render-native-graphic] ${rendered}/${slides.length} slides rendered`)

  try {
    await onContentEdited(serviceClient, contentOutputId, null)
  } catch (e) {
    console.error('[render-native-graphic] compliance onContentEdited failed:', (e as Error).message)
  }

  if (rendered === 0) {
    return {
      ok: false,
      rendered,
      total: slides.length,
      imageUrls: [],
      error: 'all slides failed to render — see the per-slide [render-native-graphic] errors (often an inactive image-provider API key)',
    }
  }
  return { ok: true, rendered, total: slides.length, imageUrls: finalUrls }
}
