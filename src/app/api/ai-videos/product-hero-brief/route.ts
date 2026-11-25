import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { fetchExternalImageBytes } from '@/lib/agent/read-image-url'
import { planProductHero, starterProductHeroPlan, type ProductHeroPlan } from '@/lib/ai/product-hero-brief'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { isSocialHost } from '@/lib/net/social-hosts'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { readLink, type LinkFacts } from '@/lib/studio/link-reader'
import {
  AI_VIDEO_BUCKET,
  studioSignedResponseUrl,
  VIDEO_SIGNED_TTL_SECONDS,
} from '@/lib/storage/studio-signed-playback'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

/** Amazon and a blocked-page retry wait longer than a plain fetch. Matches the Studio link route. */
export const maxDuration = 300

const bodySchema = z.object({
  url: z.string().url(),
})

const STORED_IMAGE = /^image\/(jpeg|png|webp)$/

function pageTextFromFacts(facts: LinkFacts): string {
  return [facts.title, ...facts.details].filter((line): line is string => Boolean(line)).join('\n')
}

/**
 * Save the first JPEG, PNG, or WebP from the reader. GIF is skipped. A download miss tries the
 * next candidate. The page read still returns a shot plan when none of them can be stored.
 */
async function storeProductPhoto(
  service: Awaited<ReturnType<typeof createServiceClient>>,
  userId: string,
  imageUrls: string[],
): Promise<{ url: string } | { error: string }> {
  for (const candidate of imageUrls.slice(0, 4)) {
    let fetched: { buffer: Buffer; mime: string; ext: string }
    try {
      fetched = await fetchExternalImageBytes(candidate, { connectTimeIpCheck: true })
    } catch {
      continue
    }
    if (!STORED_IMAGE.test(fetched.mime)) continue
    const storagePath = `${userId}/uploads/product-${Date.now()}.${fetched.ext}`
    const { error } = await service.storage.from(AI_VIDEO_BUCKET).upload(storagePath, fetched.buffer, {
      contentType: fetched.mime,
      upsert: false,
    })
    if (error) return { error: 'The product photo could not be saved.' }
    try {
      return { url: await studioSignedResponseUrl(service, AI_VIDEO_BUCKET, storagePath, VIDEO_SIGNED_TTL_SECONDS) }
    } catch {
      return { error: 'The product photo could not be saved.' }
    }
  }
  return { error: 'This page has no product photo we can save.' }
}

function shotPlan(facts: LinkFacts, photoSaved: boolean): ProductHeroPlan | { error: string } {
  const plan = planProductHero({
    pageText: pageTextFromFacts(facts),
    productName: facts.title ?? undefined,
  })
  if (!('error' in plan)) return plan
  if (photoSaved) return starterProductHeroPlan()
  return plan
}

/** Free for the person. One pack-shot plan and, when the page has one, its product photo. No video row. */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
  const externalDenial = await forbidExternalUser(user.id, 'own_account')
  if (externalDenial) return externalDenial

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Paste one product URL.' }, { status: 400 })

  if (isSocialHost(parsed.data.url)) {
    return NextResponse.json({ error: 'This page could not be opened.' }, { status: 422 })
  }

  const rateLimit = checkRateLimit(`ai-videos:product-hero-brief:${user.id}`, 8, 60_000)
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: `Too many product reads. Try again in ${rateLimit.retryAfterSec} seconds.` },
      { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSec) } },
    )
  }

  // No client workspace on this route. The Apify row is attributed to the signed-in user.
  const service = await createServiceClient()
  const read = await readLink(parsed.data.url, {
    service,
    workspaceId: null,
    actorUserId: user.id,
  })
  if (!read.ok) {
    return NextResponse.json({ error: read.message }, { status: 422 })
  }

  const photo = await storeProductPhoto(service, user.id, read.imageUrls)
  const photoSaved = 'url' in photo
  const plan = shotPlan(read.facts, photoSaved)
  if ('error' in plan) return NextResponse.json({ error: plan.error }, { status: 422 })
  return NextResponse.json({
    ...plan,
    productPhotoUrl: photoSaved ? photo.url : null,
    productPhotoError: photoSaved ? null : photo.error,
  })
}
