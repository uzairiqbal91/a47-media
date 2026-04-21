import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'

export const maxDuration = 10
export const dynamic = 'force-dynamic'

const querySchema = z.object({
  q: z.string().trim().min(2).max(200),
  days: z.coerce.number().int().refine((d) => d === 7 || d === 30, {
    message: 'days must be 7 or 30',
  }),
})

export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const parsed = querySchema.safeParse({
    q: req.nextUrl.searchParams.get('q') ?? '',
    days: req.nextUrl.searchParams.get('days') ?? '7',
  })
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten().fieldErrors },
      { status: 400 },
    )
  }

  const { q, days } = parsed.data
  const { data, error } = await supabase.rpc('search_news', { q, days })
  if (error) {
    console.error('[search/news] rpc error:', error.message)
    return NextResponse.json({ error: 'Search failed' }, { status: 500 })
  }

  return NextResponse.json({
    results: data ?? [],
    scope: { days },
    query: q,
  })
}
