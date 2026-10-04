import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { checkRateLimit } from '@/lib/api/rate-limit'
import {
  deterministicAutoImagePlan,
  eligibleAutoImageModels,
  type AutoImageInputs,
  type AutoImagePlan,
  type ImageModelAvailability,
} from '@/lib/ai/ai-image-auto-plan'
import {
  prepareAutoImageReferenceThumbnails,
  type AutoImageReferencePreparation,
} from '@/lib/ai/ai-image-auto-references'
import { routeAutoImagePlan } from '@/lib/ai/ai-image-auto-router'
import { isOwnAiImageReferenceUrl } from '@/lib/ai/upload-url-guard'
import { isSeedreamConfigured } from '@/lib/ai/seedream'
import { MAX_PROMPT_LENGTH, MAX_REFERENCE_IMAGES } from '@/lib/ai/ai-image-models'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

// Covers the worst-case sequential per-reference timeout plus the single bounded router attempt.
export const maxDuration = 90

const CONFIGURE_MAX_PER_MINUTE = 10
const ROUTER_FALLBACK_WARNING = 'Automatic recommendation fallback was used.'
const REFERENCE_FALLBACK_WARNING = 'Reference images could not be safely analyzed. Automatic recommendation fallback was used.'

const configureSchema = z.object({
  prompt: z.string().trim().min(1).max(MAX_PROMPT_LENGTH),
  referenceImages: z.array(z.string().url()).max(MAX_REFERENCE_IMAGES),
  imageCount: z.number().int().min(1).max(4),
}).strict()

function configuredModels(): ImageModelAvailability {
  const seedream = isSeedreamConfigured()
  const gemini = Boolean(process.env.GEMINI_API_KEY)
  return {
    seedream,
    'seedream-pro': seedream,
    'gpt-image-2': Boolean(process.env.OPENROUTER_API_KEY),
    'gpt-image-2.5-flare': Boolean(process.env.OPENROUTER_API_KEY),
    'gpt-image-2.5-sunburst': Boolean(process.env.OPENROUTER_API_KEY),
    'nano-banana-flash': gemini,
    'nano-banana-pro': gemini,
  }
}

function fallbackPlan(
  inputs: AutoImageInputs,
  availability: ImageModelAvailability,
  warning: string,
): AutoImagePlan {
  const plan = deterministicAutoImagePlan(inputs, availability)
  return { ...plan, warnings: [...plan.warnings, warning] }
}

function logConfigureResult(startedAt: number, plan: AutoImagePlan) {
  console.info('[ai-image-auto-configure]', {
    outcome: 'configured',
    durationMs: Date.now() - startedAt,
    source: plan.source,
    selectedModel: plan.model,
  })
}

function logConfigureRejection(startedAt: number, outcome: 'authentication_rejected' | 'validation_rejected' | 'rate_limited') {
  console.info('[ai-image-auto-configure]', {
    outcome,
    durationMs: Date.now() - startedAt,
    source: null,
    selectedModel: null,
  })
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now()
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    logConfigureRejection(startedAt, 'authentication_rejected')
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const externalDenial = await forbidExternalUser(user.id)
  if (externalDenial) return externalDenial

  let payload: unknown
  try {
    payload = await request.json()
  } catch {
    logConfigureRejection(startedAt, 'validation_rejected')
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const parsed = configureSchema.safeParse(payload)
  if (!parsed.success) {
    logConfigureRejection(startedAt, 'validation_rejected')
    return NextResponse.json({ error: 'Invalid image configuration request' }, { status: 400 })
  }

  const inputs: AutoImageInputs = parsed.data
  if (!inputs.referenceImages.every(url => isOwnAiImageReferenceUrl(url, user.id))) {
    logConfigureRejection(startedAt, 'validation_rejected')
    return NextResponse.json(
      { error: 'All reference images must be from your own storage' },
      { status: 403 },
    )
  }

  const rateLimit = checkRateLimit(
    `ai-images:configure:${user.id}`,
    CONFIGURE_MAX_PER_MINUTE,
    60_000,
  )
  if (!rateLimit.allowed) {
    logConfigureRejection(startedAt, 'rate_limited')
    return NextResponse.json(
      { error: `Too many image configurations. Try again in ${rateLimit.retryAfterSec} seconds.` },
      { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSec) } },
    )
  }

  const availability = configuredModels()
  if (eligibleAutoImageModels(inputs, availability).length === 0) {
    logConfigureRejection(startedAt, 'validation_rejected')
    return NextResponse.json(
      { error: 'No configured image model can accept these inputs. Change the inputs or use Manual mode.' },
      { status: 400 },
    )
  }

  let prepared: AutoImageReferencePreparation
  try {
    prepared = await prepareAutoImageReferenceThumbnails(inputs.referenceImages, user.id)
  } catch {
    const plan = fallbackPlan(inputs, availability, REFERENCE_FALLBACK_WARNING)
    logConfigureResult(startedAt, plan)
    return NextResponse.json({ plan })
  }
  if (!prepared.ok) {
    const plan = fallbackPlan(inputs, availability, REFERENCE_FALLBACK_WARNING)
    logConfigureResult(startedAt, plan)
    return NextResponse.json({ plan })
  }

  try {
    const plan = await routeAutoImagePlan(inputs, availability, prepared.thumbnails)
    logConfigureResult(startedAt, plan)
    return NextResponse.json({ plan })
  } catch {
    const plan = fallbackPlan(inputs, availability, ROUTER_FALLBACK_WARNING)
    logConfigureResult(startedAt, plan)
    return NextResponse.json({ plan })
  }
}
