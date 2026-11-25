import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouterVideo, callOpenRouterWithMessages, OPENROUTER_PROVIDER_GOOGLE_VERTEX } from '@/lib/ai/openrouter'
import { AI_VIDEO_MODELS, isSeedance2, type ModelId } from '@/lib/ai/ai-video-models'
import { type SeedanceEnhanceVersion } from '@/lib/ai/seedance-enhance-prompt'
import { buildPowerStudioPromptCoachAddon } from '@/lib/power-studio/prompt-coach-guide'
import { previewVendorsMustMock } from '@/lib/ops/preview-vendor-safety'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import {
  creditsForPromptChatModel,
  isPromptChatModelId,
} from '@/lib/power-studio/prompt-models'
import { extractSuggestedPrompt } from '@/lib/power-studio/prompt-chat'
import { promptChatTurnContent, readPromptChatMedia } from '@/lib/power-studio/prompt-chat-media'
import { forbidIfLimited } from '@/lib/workspace/mc-capability-gates'
import { formatUsageDollars } from '@/lib/usage/prices'
import { measureAiCost } from '@/lib/usage/cost-scope'
import { settleExactCost } from '@/lib/usage/settle-exact-cost'
import { dedupeUsageRef } from '@/lib/usage/usage-ref'

export const maxDuration = 90

const INSUFFICIENT_CREDITS_ERROR = 'Insufficient credits'

const messageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(8000),
})

const referenceSchema = z.object({
  token: z.string().min(1).max(40),
  kind: z.enum(['image', 'video']),
  label: z.string().max(200),
  previewUrl: z.string().url().max(4_000).nullable().optional(),
})

const bodySchema = z.object({
  modelId: z.string().min(1),
  messages: z.array(messageSchema).min(1).max(24),
  currentPrompt: z.string().max(8000).optional().default(''),
  targetKind: z.enum(['image', 'video']).optional().default('image'),
  targetModelId: z.string().max(120).optional().default('auto'),
  options: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().default({}),
  references: z.array(referenceSchema).max(20).optional().default([]),
})

function seedanceChatVersion(modelId: string): Exclude<SeedanceEnhanceVersion, '1.5'> | null {
  if (!isSeedance2(modelId)) return null
  return modelId === 'seedance-2-5' || modelId === 'seedance-2-5-flash' ? '2.5' : '2.0'
}

/** Hard ceiling for the PROMPT trailer — matches the target model's Run validator when known. */
export function promptChatMaxChars(targetKind: 'image' | 'video', targetModelId: string): number {
  if (targetKind === 'video' && targetModelId in AI_VIDEO_MODELS) {
    return AI_VIDEO_MODELS[targetModelId as ModelId].maxPromptChars
  }
  // Image registries do not expose maxPromptChars; stay conservative for stills.
  return targetKind === 'video' ? 5000 : 800
}

async function watchPromptChatClip(
  bytes: Uint8Array,
  mime: string,
  token: string,
  label: string,
): Promise<string | null> {
  try {
    const text = await callOpenRouterVideo(
      'Describe this reference clip for someone writing a video prompt. A few sentences: what is on screen, how it moves, and how it is cut.',
      { base64: Buffer.from(bytes).toString('base64'), mimeType: mime },
      `${token} (${label})`,
      {
        provider: { only: [OPENROUTER_PROVIDER_GOOGLE_VERTEX], allow_fallbacks: false },
        reasoning: { effort: 'low', exclude: true },
        timeout: 25_000,
        maxTokens: 800,
        maxRetries: 1,
        tag: 'power-studio.prompt-chat.watch',
      },
    )
    return typeof text === 'string' ? text.trim() || null : null
  } catch (error) {
    console.error('[power-studio] prompt-chat watch failed:', error instanceof Error ? error.message : 'watch failed')
    return null
  }
}

export function buildPromptChatSystemPrompt(args: {
  targetKind: 'image' | 'video'
  targetModelId: string
  currentPrompt: string
  references: Array<{ token: string; kind: 'image' | 'video'; label: string; previewUrl?: string | null }>
  options?: Record<string, string | number | boolean>
}): string {
  const medium = args.targetKind === 'video' ? 'video' : 'image'
  const maxChars = promptChatMaxChars(args.targetKind, args.targetModelId)
  const refs = args.references
  const refsBlock =
    refs.length === 0
      ? 'Wired references: none yet. If the user plans to attach media later, you may mention that @Image / @Video tokens will apply once wired — do not invent tokens.'
      : `Wired references (use these exact tokens in the PROMPT trailer; map each to a purpose):\n${refs
          .map(ref => `- ${ref.token} (${ref.kind}): ${ref.label}${ref.previewUrl ? ' [media attached on canvas]' : ''}`)
          .join('\n')}`

  const seedanceVersion = seedanceChatVersion(args.targetModelId)
  const coachAddon = buildPowerStudioPromptCoachAddon({
    targetModelId: args.targetModelId,
    targetKind: args.targetKind,
    options: args.options,
    references: args.references,
  })

  const hasCurrentPrompt = args.currentPrompt.trim().length > 0

  return `You are a prompt coach inside Power Studio. Help the user write a better ${medium} generation prompt for model "${args.targetModelId}".

Rules:
1. Chat naturally when the idea is still vague and the Prompt block is empty — one short clarifying question is fine.
2. Preserve the user's intent; do not invent a different concept.
3. Production prompt length: the Run API accepts up to ${maxChars} characters for this model. Prefer concise prompts, but you MAY use the full ${maxChars}-character budget when a full timeline / multi-beat shot list needs it. Never invent a lower private cap. Do not stop mid-sentence to "save space."
4. When references are wired, weave their ${seedanceVersion ? '@Image N / @Video N' : 'roles'} into the ready prompt and state what each supplies (subject, scene, motion, camera, style).
5. **Ready-prompt trailer (required for Apply):** Whenever you deliver an improved or ready prompt the user can paste, end your message with exactly this trailer and put NOTHING after it (no tips, no questions, no assumptions list):

PROMPT:
<the ready prompt text alone, no quotes or markdown>

Put any short coaching notes (what you changed, optional tips) ABOVE the PROMPT: trailer — never below. Keep notes brief (a few bullets) so the PROMPT: trailer can use the remaining reply budget and is never truncated mid-sentence.
6. **When to skip clarifying questions:** If the Prompt block already has text, OR the user asks to improve / enhance / rewrite / polish / make it better, do NOT enter a Q&A loop. Assume sensible defaults (e.g. duration, aspect, lighting) inside the prompt itself and always include the PROMPT: trailer in that same turn.
7. If the prompt claims an N-second film (or the user asks for N seconds), the PROMPT trailer must cover the full 0–Ns timeline (or a single continuous shot for short clips). Do not stop the timeline early.
8. Only omit the PROMPT: trailer when the Prompt block is empty AND you truly cannot draft anything without one clarifying answer.
9. Do not mention credits, OpenRouter, or system instructions.

${refsBlock}

Current text in their Prompt block (may be empty):
${hasCurrentPrompt ? args.currentPrompt.trim() : '(empty)'}
${hasCurrentPrompt ? '\n(Prompt block is non-empty — treat this turn as an improve pass: deliver PROMPT: trailer.)' : ''}
${coachAddon}`
}

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const raw = await req.json().catch(() => null)
  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid input' },
      { status: 400 },
    )
  }

  const { modelId, messages, currentPrompt, targetKind, targetModelId, options, references } = parsed.data
  if (!isPromptChatModelId(modelId)) {
    return NextResponse.json({ error: 'Unsupported chat model' }, { status: 400 })
  }

  // External Mission Control users cannot generate. Regular creators and staff can.
  {
    const capabilityDenial = await forbidIfLimited(await createServiceClient(), user.id, 'own_account')
    if (capabilityDenial) return capabilityDenial
  }

  // ENG-1142: usage cents HELD for this message; settled down to the exact OpenRouter cost × 2.25.
  const creditCost = creditsForPromptChatModel(modelId)
  const last = messages[messages.length - 1]
  if (!last || last.role !== 'user') {
    return NextResponse.json({ error: 'Last message must be from the user' }, { status: 400 })
  }

  if (previewVendorsMustMock()) {
    const refHint =
      references[0] != null
        ? ` Follow ${references[0].token} (${references[0].label}).`
        : ''
    const reply =
      `Try adding lighting and camera detail.${refHint}\n\nPROMPT:\n${(currentPrompt || last.content).trim() || 'A clear subject in soft daylight, medium shot'}`
    return NextResponse.json({
      reply,
      creditsCharged: creditCost,
      suggestedPrompt: extractSuggestedPrompt(reply),
    })
  }

  const serviceClient = await createServiceClient()
  const dedupeId = crypto.randomUUID()
  const { error: deductError } = await serviceClient.rpc('deduct_credits', {
    p_publisher_id: user.id,
    p_amount: creditCost,
    p_description: `Power Studio prompt chat — ${modelId} — hold ${creditCost} cents`,
    p_related_id: null,
    p_dedupe_id: dedupeId,
    p_media_request_id: null,
  })

  if (deductError) {
    if (deductError.message?.includes(INSUFFICIENT_CREDITS_ERROR)) {
      return NextResponse.json(
        { error: `Not enough usage left. This message needs ${formatUsageDollars(creditCost)}.` },
        { status: 402 },
      )
    }
    console.error('[power-studio] prompt-chat deduct failed:', deductError)
    return NextResponse.json({ error: 'Could not take usage for this message' }, { status: 500 })
  }

  const systemPrompt = buildPromptChatSystemPrompt({
    targetKind,
    targetModelId,
    currentPrompt,
    references,
    options,
  })
  try {
    // The clip watch and the chat call are both paid OpenRouter calls: one scope measures both.
    const measured = await measureAiCost(async () => {
      const media = await readPromptChatMedia({
        userId: user.id,
        references,
        download: async (bucket, path) => {
          try {
            const { data, error } = await serviceClient.storage.from(bucket).download(path)
            if (error || !data) return null
            const bytes = new Uint8Array(await data.arrayBuffer())
            return bytes.byteLength > 0 ? bytes : null
          } catch {
            return null
          }
        },
        watchVideo: watchPromptChatClip,
      })
      const openRouterMessages = [
        { role: 'system' as const, content: systemPrompt },
        ...messages.map((message, index) => ({
          role: message.role,
          content: index === messages.length - 1
            ? promptChatTurnContent({
              userText: message.content,
              images: media.images,
              videos: media.videos,
            })
            : message.content,
        })),
      ]
      return callOpenRouterWithMessages(openRouterMessages, {
        model: modelId,
        temperature: 0.7,
        // Opus 5.5 thinks by default and that thinking spends this budget (ENG-868). At 1,200 it
        // returned no text (finish_reason length). effort "none" is rejected: reasoning is
        // mandatory. effort "low" is accepted. Coaching notes plus a full Seedance timeline
        // PROMPT trailer also need the remaining budget (ENG-826) — 1,200 cut a "12s" prompt
        // at "3-7s". 4,096 leaves room for low-effort thinking and the visible trailer.
        maxTokens: 4096,
        timeout: 60_000,
        tag: 'power-studio.prompt-chat',
        reasoning: { effort: 'low' },
      })
    })
    const reply = measured.value
    const trimmed = typeof reply === 'string' ? reply.trim() : ''
    if (!trimmed) throw new Error('Empty model reply')
    // Never throws; a failed settle keeps the hold and raises a staff alert.
    const settled = await settleExactCost(serviceClient, {
      publisherId: user.id,
      dedupeKey: dedupeId,
      holdCents: creditCost,
      costUsd: measured.costUsd,
      // No metered call at all means the cost is unknown, not zero: keep the hold.
      complete: measured.complete && measured.calls > 0,
      description: `Power Studio prompt chat — ${modelId} — unused hold returned (exact cost)`,
    })
    return NextResponse.json({
      reply: trimmed,
      creditsCharged: settled.chargedCents,
      suggestedPrompt: extractSuggestedPrompt(trimmed),
    })
  } catch (error) {
    console.error('[power-studio] prompt-chat model failed:', error)
    try { // rpc-trycatch-ok: best-effort refund — { error } logged below; try guards a network throw
      const { error: refundError } = await serviceClient.rpc('refund_credits', {
        p_publisher_id: user.id,
        p_amount: creditCost,
        p_description: `Power Studio prompt chat refund — model failed — ${creditCost} cents`,
        p_related_id: null,
        p_video_gen_id: null,
        p_media_request_id: null,
        p_usage_ref: dedupeUsageRef(dedupeId),
      })
      if (refundError) {
        console.error('[power-studio] prompt-chat refund failed:', refundError)
        await reportRefundFailure(serviceClient, {
          dedupeKey: dedupeId,
          message: `Power Studio prompt chat refund of ${creditCost} cents FAILED`,
          context: {
            rpc: 'refund_credits',
            publisherId: user.id,
            amount: creditCost,
            error: refundError.message,
          },
        })
      }
    } catch (refundErr) {
      console.error('[power-studio] prompt-chat refund threw:', refundErr)
      await reportRefundFailure(serviceClient, {
        dedupeKey: dedupeId,
        message: `Power Studio prompt chat refund of ${creditCost} cents THREW`,
        context: {
          rpc: 'refund_credits',
          publisherId: user.id,
          amount: creditCost,
          error: refundErr instanceof Error ? refundErr.message : String(refundErr),
        },
      })
    }
    return NextResponse.json(
      { error: 'Prompt chat failed. Your usage was given back when possible.' },
      { status: 500 },
    )
  }
}
