/**
 * Native carousel graphics — the replacement for the A47 Figma-template compositor
 * (`render-figma-slides.ts`) on the agent/automation path.
 *
 * Each slide is generated NATIVELY: a full-bleed editorial image from Seedream, conditioned on the
 * client's brand palette + reference photos (`loadClientImageBranding`), then the slide's headline/
 * body/credit are drawn on top by a minimal brand-derived text layer (`overlaySlideText`). No Figma
 * templates, no `composeSlideServer`. Output lands in `content_outputs.generated_image_urls` (a flat
 * `string[]`), which the feed, publishing, and editors all duck-type on.
 *
 * One single-slide renderer (`renderNativeSlide`) is shared by the full-run render (agent/cron) and
 * the per-slide regenerate route, with a small retry so a transient CDN/network blip doesn't drop a
 * slide.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { onContentEdited } from '@/lib/compliance/gate'
import { callOpenRouter, callOpenRouterVision } from '@/lib/ai/openrouter'
import { generateGraphicImage } from '@/lib/ai/generate-graphic-image'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { sanitizeAdHocReferencePaths } from '@/lib/workspace/workspace-references'
import { overlaySlideText, NATIVE_SLIDE_WIDTH, NATIVE_SLIDE_HEIGHT } from '@/lib/content/overlay-slide-text'
import { classifyImageRenderError, reportSlideRenderFailure } from '@/lib/content/image-render-telemetry'

/** Produces a TEXT-FREE editorial scene — the words are drawn by the overlay, never by the model. */
const NATIVE_IMAGE_SYSTEM = `You are an image prompt generator for Seedream, a text-to-image model. You are given a news slide's headline, some context, and a brand's visual identity. Return ONE image prompt for a FULL-BLEED editorial background image that represents the story and matches the brand's look.

ABSOLUTE RULE — NEVER REFUSE: always return a prompt. Any story, however sensitive, can be shown through abstract, symbolic, or atmospheric imagery — find that angle, never refuse.

Rules:
- Return ONLY the image prompt. No labels, no markdown, no quotes.
- Describe a specific, full-frame scene: setting, lighting, composition, perspective, mood, colour grade.
- Use the brand inputs (palette, photography style, mood) to shape the look.
- NO TEXT WHATSOEVER. The image must be completely free of any letters, words, numbers, signage, labels, captions, typography, logos, watermarks, UI, screens showing text, or written characters of any kind. If a scene element would normally carry text (a newspaper, a sign, a banner, a phone, a document), render it blank, abstract, blurred, or turned away. Never depict lettering — the words are added by a separate layout layer, and ANY baked-in text ruins the slide.
- IGNORE any text or lettering that appears in the reference images: reproduce their colour, lighting, texture, and composition ONLY, never their letterforms or any writing.
- Do NOT name real people — describe them by role or appearance. No weapons, gore, or graphic content; for sensitive topics use symbolic/environmental imagery (courthouse, skyline, candles, empty street).
- End with: editorial photography, high resolution, photojournalistic.
- 1-3 sentences. No double quotes, em dashes, or smart quotes.`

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

/** The system prompt for the legibility gate below. Answers with one word. */
const LEGIBILITY_SYSTEM = `You are a proofreader checking whether text rendered inside an image is usable. Answer with exactly one word: PASS or FAIL. Answer FAIL if any required text is misspelled, garbled, cut off, overlapping, or unreadable. Answer PASS only if every required word appears correctly spelled and clearly readable.`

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
  /** The operator attached a style reference to THIS run — take the baked-in-text path (C2). */
  styleReference?: boolean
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

function buildBrandVoice(lensPayload: Record<string, unknown> | null | undefined): string {
  if (!lensPayload) return ''
  const parts: string[] = []
  const p = lensPayload as Record<string, string>
  if (p.tone_style) parts.push(`Tone style: ${p.tone_style}`)
  if (p.brand_voice) parts.push(`Brand voice: ${p.brand_voice}`)
  if (p.target_audience) parts.push(`Target audience: ${p.target_audience}`)
  if (p.editorial_perspective) parts.push(`Editorial perspective: ${p.editorial_perspective}`)
  return parts.join('\n')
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
  const { data: runData } = await serviceClient
    .from('runs')
    .select('client_workspace_id, metadata, lens_versions!runs_lens_version_id_fkey ( json_payload )')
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

  const runLensPayload = (runData as { lens_versions?: { json_payload?: Record<string, unknown> } } | null)
    ?.lens_versions?.json_payload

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
  let brandContext = buildBrandVoice(runLensPayload)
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
    // ENG-176 C2: an AD-HOC reference means the operator attached a style to match on THIS run.
    // Brand references alone do not take the baked-in path — they are the client's standing look,
    // which the overlay composition is already built around.
    styleReference: adHocReferences.length > 0,
  }
}

/**
 * Is the required text actually readable in the generated image?
 *
 * The honest cost of Option A. Diffusion models garble lettering, and trading a corporate-looking
 * graphic for an UNUSABLE one is not an improvement — so the baked-in path is gated on a check and
 * falls back to the always-legible overlay when it fails. Failing OPEN here would defeat the point;
 * any error or unparseable answer counts as a failure and takes the safe path.
 */
async function textIsLegible(bytes: Buffer, mimeType: string, requiredText: string): Promise<boolean> {
  try {
    const verdict = await callOpenRouterVision(
      LEGIBILITY_SYSTEM,
      [{ base64: bytes.toString('base64'), mimeType }],
      `Required text: "${requiredText}"\n\nDoes this image contain that text, correctly spelled and clearly readable?`,
      { maxTokens: 8, temperature: 0, timeout: 60_000 },
    )
    return /\bPASS\b/i.test(verdict)
  } catch {
    return false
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
    'brandContext' | 'palette' | 'credit' | 'referenceImageUrls' | 'styleReference'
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

      // ENG-176 C2 (Option A): when the operator attached a STYLE REFERENCE, draw the lettering into
      // the illustration instead of composing brand-coloured text boxes over it. Gated on legibility
      // — diffusion models garble text, and an unreadable graphic is worse than a corporate one — so
      // a failed check falls back to the always-legible overlay below.
      let composed: Buffer | null = null
      if (ctx.styleReference) {
        try {
          const bakedPrompt = cleanPrompt(
            await callOpenRouter(NATIVE_IMAGE_WITH_TEXT_SYSTEM, `${userMsg}\n\nText to letter into the image, verbatim: ${headline}`, {
              temperature: 0.7,
              maxTokens: 200,
            }),
          )
          const baked = await generateGraphicImage({
            prompt: bakedPrompt,
            aspectRatio: '9:16',
            seedreamSize: '2K',
            referenceImageUrls: refs,
          })
          if (await textIsLegible(baked.bytes, baked.contentType, headline)) {
            composed = baked.bytes
          } else {
            console.warn('[native-graphic] baked-in text failed the legibility check — using the overlay', {
              runId,
              slideIndex,
            })
          }
        } catch (err) {
          // A failure on this path is never fatal: the overlay path below is the guaranteed output.
          console.warn('[native-graphic] baked-in text path failed — using the overlay', {
            runId,
            slideIndex,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      }

      if (!composed) {
        let imagePrompt: string
        try {
          imagePrompt = cleanPrompt(await callOpenRouter(NATIVE_IMAGE_SYSTEM, userMsg, { temperature: 0.85, maxTokens: 200 }))
        } catch {
          imagePrompt = cleanPrompt(`${headline}. ${body}. Editorial photography, high resolution, photojournalistic, no text.`)
        }

        // ENG-176 C1 — the graphics ladder. `refs` still carries the client's brand references plus
        // any ad-hoc style reference the run supplied.
        const { bytes: raw } = await generateGraphicImage({
          prompt: imagePrompt,
          aspectRatio: '9:16',
          seedreamSize: '2K',
          referenceImageUrls: refs,
        })
        composed = await overlaySlideText(raw, {
          headline,
          body,
          credit: ctx.credit,
          palette: ctx.palette,
          width: NATIVE_SLIDE_WIDTH,
          height: NATIVE_SLIDE_HEIGHT,
        })
      }

      // Content-address by attempt so a regenerate/re-render doesn't collide with the prior file.
      const path = `Graphic/${runId}/native-slide-${slideIndex + 1}-${Date.now()}.png`
      const { error: upErr } = await serviceClient.storage.from('A47').upload(path, composed, {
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
