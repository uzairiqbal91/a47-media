import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { planProductHero } from '@/lib/ai/product-hero-brief'
import { readOperatorUrl } from '@/lib/ai/read-operator-url'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { isSocialHost } from '@/lib/net/social-hosts'
import { createClient } from '@/lib/supabase/server'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const maxDuration = 30

const bodySchema = z.object({
  url: z.string().url(),
})

/** Free. Reads one product page and returns one pack-shot plan. No video row. */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
  const externalDenial = await forbidExternalUser(user.id)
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

  const read = await readOperatorUrl(parsed.data.url)
  if (!read.ok) {
    return NextResponse.json({ error: 'This page could not be opened.' }, { status: 422 })
  }

  const pageText = [read.source.candidate.title, read.source.excerpt].filter(Boolean).join('\n')
  const plan = planProductHero({ pageText, productName: read.source.candidate.title })
  if ('error' in plan) return NextResponse.json({ error: plan.error }, { status: 422 })
  return NextResponse.json(plan)
}
