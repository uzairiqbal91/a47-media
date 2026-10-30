import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, callOpenRouterVision, GEMINI_FLASH_MODEL } from '@/lib/ai/openrouter'
import { VIDEO_ENHANCE_CREDIT_COST, VIDEO_PROMPT_ENHANCER_MODEL } from '@/lib/ai/text-models'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { buildHappyHorseEnhanceSystemPrompt } from '@/lib/ai/happyhorse-enhance-prompt'
import { buildKlingEnhanceSystemPrompt } from '@/lib/ai/kling-enhance-prompt'
import { buildSeedanceEnhanceSystemPrompt } from '@/lib/ai/seedance-enhance-prompt'
import { buildWanEnhanceSystemPrompt } from '@/lib/ai/wan-enhance-prompt'
import { buildMinimaxH3EnhanceSystemPrompt, minimaxH3EnhanceMode } from '@/lib/ai/minimax-h3-enhance-prompt'
import { AI_VIDEO_MODELS, getModelProvider, getModelAudioDefault, isValidModelId, isHiddenVideoModel, HIDDEN_VIDEO_MODEL_UNAVAILABLE, type ModelId } from '@/lib/ai/ai-video-models'
import { condensePromptIfNeeded } from '@/lib/ai/condense-prompt'
import { needsWebSearch } from '@/lib/ai/topic-classifier'
import { searchTopicContext } from '@/lib/ai/search-topic-context'
import { isOwnSupabaseUpload } from '@/lib/ai/upload-url-guard'
import { refToken } from '@/lib/ai/seedance-prompt-kit'
import { previewVendorsMustMock } from '@/lib/ops/preview-vendor-safety'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'
import { measureAiCost, type MeasuredCost } from '@/lib/usage/cost-scope'
import { formatUsageDollars } from '@/lib/usage/prices'
import { settleExactCost } from '@/lib/usage/settle-exact-cost'
import { dedupeUsageRef } from '@/lib/usage/usage-ref'
import { enforceEnhanceRateLimit } from '@/lib/ai/enhance-rate-limit'

export const maxDuration = 60

const INSUFFICIENT_CREDITS_ERROR = 'Insufficient credits'

async function refundVideoEnhanceCredit(
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>,
  userId: string,
  dedupeId: string,
): Promise<void> {
  try { // rpc-trycatch-ok: best-effort refund — { error } checked below; try guards a network throw
    const { error: refundError } = await serviceClient.rpc('refund_credits', {
      p_publisher_id: userId,
      p_amount: VIDEO_ENHANCE_CREDIT_COST,
      p_description: `Video Enhance refund — rewrite failed — ${VIDEO_ENHANCE_CREDIT_COST} cents`,
      p_related_id: undefined,
      p_video_gen_id: undefined,
      p_media_request_id: undefined,
      p_usage_ref: dedupeUsageRef(dedupeId),
    })
    if (refundError) {
      console.error('[enhance-video] refund failed:', refundError)
      await reportRefundFailure(serviceClient, {
        dedupeKey: dedupeId,
        message: `Video Enhance refund of ${VIDEO_ENHANCE_CREDIT_COST} cents FAILED`,
        context: { rpc: 'refund_credits', publisherId: userId, amount: VIDEO_ENHANCE_CREDIT_COST, error: refundError.message },
      })
    }
  } catch (refundErr) {
    console.error('[enhance-video] refund threw:', refundErr)
    await reportRefundFailure(serviceClient, {
      dedupeKey: dedupeId,
      message: `Video Enhance refund of ${VIDEO_ENHANCE_CREDIT_COST} cents THREW`,
      context: {
        rpc: 'refund_credits',
        publisherId: userId,
        amount: VIDEO_ENHANCE_CREDIT_COST,
        error: refundErr instanceof Error ? refundErr.message : String(refundErr),
      },
    })
  }
}

function isValidImageUrl(url: string | undefined, userId: string): boolean {
  return !url || isOwnSupabaseUpload(url, userId)
}

function buildGenericVideoEnhanceSystemPrompt(model: string, charLimit: number, i2v = false): string {
  const target = isValidModelId(model)
    ? `${AI_VIDEO_MODELS[model].label} by ${AI_VIDEO_MODELS[model].provider}`
    : 'the video model that Auto will select after enhancement'
  const i2vRule = i2v
    ? ' A first frame is attached. Write MOTION only — what should move, one camera movement, and pacing. Do not re-describe the picture. This is a starter the person will edit.'
    : ''
  return `You are an expert video prompt engineer for ${target}.

Enhance the user's idea into a clear, production-quality video prompt. Preserve the original intent. Describe the subject, motion, setting, lighting, shot size, and at most one purposeful camera movement. Keep the action achievable within the requested duration, include sound only when the request enables it, and avoid contradictory styles or unnecessary complexity.${i2vRule}

Return ONLY the enhanced prompt text, under ${charLimit} characters. No explanations, markdown, or quotes.`
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const externalDenial = await forbidExternalUser(user.id)
  if (externalDenial) return externalDenial

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const { prompt, model, generateAudio, duration, firstFrameUrl, lastFrameUrl, referenceImageUrl, references, motionImageUrl, referenceImageUrls, animateFromImage } = body as Record<string, unknown>
  if (typeof model === 'string' && isValidModelId(model) && isHiddenVideoModel(model)) {
    return NextResponse.json({ error: HIDDEN_VIDEO_MODEL_UNAVAILABLE }, { status: 400 })
  }
  const modelStr = typeof model === 'string' ? model : 'seedance-2-0'
  const isWanModel = modelStr.startsWith('wan')
  const isHappyHorseModel = modelStr.startsWith('happyhorse')
  const isSeedanceModel = modelStr.startsWith('seedance')
  const isSeedance25 = modelStr === 'seedance-2-5'
  const isSeedance2 = modelStr.startsWith('seedance-2-0')
  const isSeedanceMultimodal = isSeedance2 || isSeedance25
  const isKlingModel = getModelProvider(modelStr) === 'kling'
  const isMinimaxH3 = modelStr.startsWith('minimax-h3')
  const h3References = Array.isArray(references)
    ? (references as Array<{ role?: unknown }>)
    : []
  const h3Mode = isMinimaxH3 ? minimaxH3EnhanceMode({ model: modelStr, references: h3References }) : null
  const isKlingMotion = isKlingModel && isValidModelId(modelStr)
    && 'motionControl' in AI_VIDEO_MODELS[modelStr] && (AI_VIDEO_MODELS[modelStr] as { motionControl?: boolean }).motionControl === true
  const videoDuration = typeof duration === 'number' && duration >= 2 && duration <= 30 ? duration : 5
  // The model's real prompt-char budget (matches ai-video-models maxPromptChars).
  // Used for BOTH input acceptance and output condensing, so enhance never refuses
  // a prompt the model itself would accept (the old hardcoded 2000 cap rejected
  // valid 2000-5000 char prompts on Seedance 2.0 / Wan / HappyHorse, and dead-ended
  // re-enhancing because enhance could OUTPUT up to 5000 but only ACCEPT 2000).
  // Kling: 2500 (its hard cap is 3072 and the negative tail folds in after validation) —
  // before the Kling arm existed, Kling fell through to the Seedance guide at 1500.
  const charLimit = modelStr === 'auto'
    ? 5000
    : isValidModelId(modelStr)
      ? AI_VIDEO_MODELS[modelStr].maxPromptChars
      : 1500

  // SSRF validation: image URLs must point to user's own Supabase uploads
  const ffu = typeof firstFrameUrl === 'string' ? firstFrameUrl : undefined
  const lfu = typeof lastFrameUrl === 'string' ? lastFrameUrl : undefined
  const riu = typeof referenceImageUrl === 'string' ? referenceImageUrl : undefined
  const miu = typeof motionImageUrl === 'string' ? motionImageUrl : undefined // Kling MC appearance image
  const klingRefUrls = Array.isArray(referenceImageUrls)
    ? (referenceImageUrls as unknown[]).filter((u): u is string => typeof u === 'string').slice(0, 7)
    : []
  const hasFirstFrameRef = Array.isArray(references)
    && (references as Array<{ role?: unknown; type?: unknown; url?: unknown }>).some(
      (ref) => ref?.role === 'first_frame' && ref.type === 'image' && typeof ref.url === 'string',
    )
  const i2v = animateFromImage === true || Boolean(ffu) || hasFirstFrameRef
  const rawPrompt = typeof prompt === 'string' ? prompt.trim() : ''
  if (!rawPrompt && !i2v) {
    return NextResponse.json({ error: 'Prompt is required' }, { status: 400 })
  }

  // Accept up to the model's limit (+100 textarea buffer); condense if somehow over.
  if (rawPrompt.length > charLimit + 100) {
    return NextResponse.json({ error: 'Prompt too long' }, { status: 400 })
  }
  if (!isValidImageUrl(ffu, user.id) || !isValidImageUrl(lfu, user.id) || !isValidImageUrl(riu, user.id)
    || !isValidImageUrl(miu, user.id) || klingRefUrls.some(u => !isValidImageUrl(u, user.id))) {
    return NextResponse.json({ error: 'Image URLs must be uploaded through the upload endpoint' }, { status: 400 })
  }
  if (previewVendorsMustMock()) {
    return NextResponse.json({ enhancedPrompt: rawPrompt.slice(0, charLimit) })
  }

  // ENG-1781: checked before the hold, so a limited call takes no credits and calls no model.
  const rateLimited = await enforceEnhanceRateLimit(user.id, 'video')
  if (rateLimited) return rateLimited

  const serviceClient = await createServiceClient()
  const dedupeId = crypto.randomUUID()
  const { error: deductError } = await serviceClient.rpc('deduct_credits', {
    p_publisher_id: user.id,
    p_amount: VIDEO_ENHANCE_CREDIT_COST,
    p_description: `Video Enhance — ${VIDEO_ENHANCE_CREDIT_COST} cents held, settled to the exact cost`,
    p_related_id: undefined,
    p_dedupe_id: dedupeId,
    p_media_request_id: undefined,
  })
  if (deductError) {
    if (deductError.message?.includes(INSUFFICIENT_CREDITS_ERROR)) {
      return NextResponse.json({ error: `Insufficient credits. Enhance holds ${formatUsageDollars(VIDEO_ENHANCE_CREDIT_COST)} of usage and keeps only what the rewrite costs.` }, { status: 402 })
    }
    console.error('[enhance-video] deduct failed:', deductError)
    return NextResponse.json({ error: 'Credit deduction failed' }, { status: 500 })
  }

  // ENG-1142: Enhance is charged at its EXACT OpenRouter cost × 2.25. The hold above is the
  // ceiling; every model call below (condense, vision, search, rewrite) is measured, and the
  // unused part of the hold comes back once. A failure refunds the whole hold.
  let measured: MeasuredCost<string>
  try {
    measured = await measureAiCost(async (): Promise<string> => {
      const inputPrompt = rawPrompt ? await condensePromptIfNeeded(rawPrompt, charLimit) : ''
      const systemPrompt = isMinimaxH3
        ? buildMinimaxH3EnhanceSystemPrompt(modelStr, charLimit, h3Mode ?? 'text')
        : isKlingModel
        ? buildKlingEnhanceSystemPrompt(modelStr, charLimit)
        : isWanModel
          ? buildWanEnhanceSystemPrompt(modelStr, charLimit)
          : isSeedanceModel
            ? buildSeedanceEnhanceSystemPrompt(isSeedance25 ? '2.5' : isSeedance2 ? '2.0' : '1.5', { i2v })
            : isHappyHorseModel
              ? buildHappyHorseEnhanceSystemPrompt(modelStr, charLimit, i2v)
              : buildGenericVideoEnhanceSystemPrompt(modelStr, charLimit, i2v)

      // Wan models: off-the-shelf — just pass the raw prompt, no pre-passes
      let userPrompt: string
      if (isWanModel) {
        userPrompt = `User's video idea:\n${inputPrompt}\n\nVideo duration: ${videoDuration}s. Keep the action inside that length.`
      } else {
        // Kling contexts diverge from Seedance's: we submit multi_shot:false, so "multi-shot
        // structure OK" would coach the exact grammar the submission disables; Turbo's audio
        // is always on regardless of the toggle; and Motion Control prompts carry no audio or
        // duration content at all (the motion video owns both).
        const klingAlwaysAudio = isKlingModel && !isKlingMotion && isValidModelId(modelStr)
          && getModelAudioDefault(modelStr as ModelId) === undefined // Turbo: no toggle, native audio always on
        const audioContext = isMinimaxH3
          ? 'Native audio is always on. Fill overall_soundscape and non_diegetic_music. Use N/A only when the person asked for silence or no music.'
          : isKlingMotion
          ? 'Do not write dialogue, voiceover, or sound cues — Motion Control audio is the motion video\'s own soundtrack (kept or dropped by a setting, not the prompt).'
          : (generateAudio || klingAlwaysAudio)
            ? isKlingModel
              ? 'The video will have native audio. Dialogue uses speaker-plus-tone tags — e.g. `Mom (softly, surprised): line` — and BGM/ambient sound can be described directly. Supported languages: Chinese, English, Japanese, Korean, Spanish (others get translated to English).'
              : 'The video will have audio enabled, so include sound design elements (dialogue, SFX, BGM) where appropriate.'
            : 'The video will be silent (no audio), so focus only on visual descriptions — no dialogue, voiceover, or sound cues.'

        // MC camera handling is orientation-dependent (per Kling's Motion Control guide):
        // video-orientation ignores prompt camera language entirely; image-orientation
        // supports exactly zoom in/out, camera up/down, and fixed position.
        const mcOrientation = (body as Record<string, unknown>).characterOrientation === 'image' ? 'image' : 'video'
        const durationContext = isMinimaxH3
          ? `Video duration: ${videoDuration}s. Keep the shot list inside that length. fal will not rewrite this prompt.`
          : isKlingMotion
          ? `Output duration follows the motion video — do not mention duration or pacing. ${
              mcOrientation === 'image'
                ? 'Camera moves ARE allowed here (image orientation), limited to: zoom in, zoom out, camera up, camera down, or fixed position.'
                : 'REMOVE any camera instructions from the prompt — in video orientation the camera follows the motion video and prompt camera language is ignored.'
            }`
          : isKlingModel
            ? `Video duration: ${videoDuration}s as ONE continuous single take — never shots, cuts, or transitions. ${videoDuration <= 5 ? 'Keep it to one clear action and at most one camera move.' : 'The action can develop through the take, but it stays one unbroken shot.'}`
            : videoDuration <= 5
              ? `Video duration: ${videoDuration}s — keep it SIMPLE. One clear action, one camera movement max, NO multi-shot structure.`
              : videoDuration <= 8
                ? `Video duration: ${videoDuration}s — moderate complexity. 1-2 actions, one camera movement, 2 shots max.`
                : `Video duration: ${videoDuration}s — can handle more complexity. 2-3 actions, multi-shot structure OK.`

        // Vision pre-pass + web search pre-pass run in parallel (Seedance only)
        const imageInputs: Array<{ url: string; label: string }> = []
        if (ffu) imageInputs.push({ url: ffu, label: 'first frame (starting frame)' })
        if (lfu) imageInputs.push({ url: lfu, label: 'last frame (ending frame)' })
        if (riu) imageInputs.push({ url: riu, label: 'reference image (style/subject reference)' })
        // Kling MC: the character whose outfit the prompt must restate
        if (miu) imageInputs.push({ url: miu, label: 'appearance image (the character to describe)' })
        // Kling Omni: scene/style references
        klingRefUrls.forEach((url, i) => imageInputs.push({ url, label: `style reference ${i + 1}` }))

        // Seedance 2.0: add references from the multimodal array. Video/audio refs
        // carry the canonical @Video N / @Audio N token (see seedance-prompt-kit) plus
        // an optional filename note, kept separate so the token can be reused cleanly.
        const videoRefs: Array<{ token: string; note: string }> = []
        const audioRefs: Array<{ token: string; note: string }> = []
        const h3MediaNotes: string[] = []
        if (isSeedanceMultimodal && Array.isArray(references)) {
          let imgIdx = 1, vidIdx = 1, audIdx = 1
          for (const ref of references as Array<{ type?: string; url?: string; role?: string; fileName?: string }>) {
            if (ref.type === 'image' && typeof ref.url === 'string' && isValidImageUrl(ref.url, user.id)) {
              const roleLabel = ref.role === 'first_frame' ? 'first frame'
                : ref.role === 'last_frame' ? 'last frame'
                : `reference image ${imgIdx++}`
              imageInputs.push({ url: ref.url, label: roleLabel })
            } else if (ref.type === 'video') {
              videoRefs.push({ token: refToken('Video', vidIdx++), note: ref.fileName ? ` (${ref.fileName})` : '' })
            } else if (ref.type === 'audio') {
              audioRefs.push({ token: refToken('Audio', audIdx++), note: ref.fileName ? ` (${ref.fileName})` : '' })
            }
          }
        }
        if (isMinimaxH3 && Array.isArray(references)) {
          let pic = 1
          let vid = 1
          let aud = 1
          for (const ref of references as Array<{ type?: string; url?: string; role?: string }>) {
            if (ref.type === 'image' && typeof ref.url === 'string' && isValidImageUrl(ref.url, user.id)) {
              const label = ref.role === 'first_frame' ? 'first frame (Picture 1)'
                : ref.role === 'last_frame' ? 'last frame'
                : `reference image (Picture ${pic++})`
              imageInputs.push({ url: ref.url, label })
            } else if (ref.type === 'video') {
              h3MediaNotes.push(`Video ${vid++} is an attached reference clip`)
            } else if (ref.type === 'audio') {
              h3MediaNotes.push(`Audio ${aud++} is an attached reference audio file`)
            }
          }
        }

        const [imageContext, webSearchContext] = await Promise.all([
          // Vision pre-pass: describe attached images so the text LLM has context
          (async () => {
            if (imageInputs.length === 0) return ''
            try {
              // Uploads sit in a private bucket: a saved public-shaped link must be signed first.
              const visionImages = await Promise.all(imageInputs.map(async i => ({ url: await studioUrlForVendorFetch(i.url) })))
              const labelList = imageInputs.map((i, idx) => `Image ${idx + 1}: ${i.label}`).join('\n')
              const visionDescription = await callOpenRouterVision(
                'You describe images concisely for a video generation AI. Focus on: subject appearance (gender, age, clothing, hairstyle, expression), setting/environment, lighting, color palette, and composition. Be factual and brief — max 200 words total.',
                visionImages,
                `Describe these images briefly:\n${labelList}`,
                { temperature: 0.2, maxTokens: 1024, timeout: 10_000, model: GEMINI_FLASH_MODEL, tag: 'utility.enhance-video-prompt-vision' }
              )
              // Motion Control inverts the usual instruction: its prompt SHOULD restate the
              // character's wardrobe (the official pattern) and must NOT describe motion.
              const tail = isKlingMotion
                ? 'Use the appearance description to restate the character\'s wardrobe and look concretely (colours, garments). Do NOT describe motion or actions — the motion video owns those.'
                : 'The prompt should describe MOTION and ACTION for what\'s visible — don\'t re-describe the subject in detail since the image already defines it.'
              return `The user attached images. Here's what's in them:\n${visionDescription.trim()}\n${tail}`
            } catch (err) {
              console.error('[Enhance] Vision pre-pass failed, continuing without image context:', err)
              return isKlingMotion
                ? `The user has attached ${imageInputs.map(i => i.label).join(' and ')}. Describe the character's wardrobe and the scene; never motion.`
                : `The user has attached ${imageInputs.map(i => i.label).join(' and ')}. Focus the prompt on MOTION and ACTION rather than re-describing the subject.`
            }
          })(),
          // Web search pre-pass: get visual context for topic-specific prompts
          (async () => {
            if (!inputPrompt) return ''
            const shouldSearch = await needsWebSearch(inputPrompt)
            if (!shouldSearch) return ''
            const context = await searchTopicContext(inputPrompt)
            if (!context) return ''
            return `\n<research_context>\n${context}\n</research_context>\nUse the specific visual details from the research context above to make the prompt authentic — don't use generic descriptions when specific ones are available.`
          })(),
        ])

        // Build context about non-analyzable references (video/audio)
        let mediaContext = ''
        if (videoRefs.length > 0) {
          mediaContext += `\nThe user has uploaded reference videos: ${videoRefs.map(v => v.token + v.note).join(', ')}. Use ${videoRefs.map(v => v.token).join(', ')} in the prompt to reference them (e.g. camera style, motion, framing).`
        }
        if (audioRefs.length > 0) {
          mediaContext += `\nThe user has uploaded reference audio: ${audioRefs.map(a => a.token + a.note).join(', ')}. Use ${audioRefs.map(a => a.token).join(', ')} in the prompt as background music or sound reference.`
        }
        if (h3MediaNotes.length > 0) {
          mediaContext += `\nAttached reference media: ${h3MediaNotes.join('; ')}. Cite them as Video N and Audio N.`
        }

        const idea = inputPrompt
          ? `User's video idea:\n${inputPrompt}`
          : 'Write a motion-only starter the person can edit. What should move, one camera move, pacing. Do not re-describe the first frame.'
        userPrompt = `${audioContext}\n${durationContext}${imageContext ? '\n' + imageContext : ''}${mediaContext}${webSearchContext}\n\n${idea}`
      }
      let enhanced = await callOpenRouter(systemPrompt, userPrompt, {
        temperature: 0.7,
        // 600 cut Opus off mid-sentence on 15 of 20 real ideas (2026-09-28). 2,000 leaves room
        // for its short thinking pass and a finished shot list. Over-long text is condensed below.
        maxTokens: 2_000,
        timeout: 45_000,
        tag: 'utility.enhance-video-prompt',
        model: VIDEO_PROMPT_ENHANCER_MODEL,
      })

      // Condense if the AI overshot the model's char limit (charLimit hoisted above).
      enhanced = await condensePromptIfNeeded(enhanced.trim(), charLimit)
      if (!enhanced.trim()) throw new Error('Empty enhance result')

      return enhanced
    })
  } catch (error) {
    console.error('Enhance prompt error:', error)
    await refundVideoEnhanceCredit(serviceClient, user.id, dedupeId)
    return NextResponse.json(
      { error: 'Failed to enhance prompt. The usage was returned when possible.' },
      { status: 500 }
    )
  }

  const settled = await settleExactCost(serviceClient, {
    publisherId: user.id,
    dedupeKey: dedupeId,
    holdCents: VIDEO_ENHANCE_CREDIT_COST,
    costUsd: measured.costUsd,
    // No metered call seen means the cost is unknown, not zero: keep the hold.
    complete: measured.complete && measured.calls > 0,
    description: 'Video Enhance — unused hold returned (exact cost)',
  })
  return NextResponse.json({ enhancedPrompt: measured.value, creditsCharged: settled.chargedCents })
}
