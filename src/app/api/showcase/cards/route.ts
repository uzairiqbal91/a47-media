/**
 * ENG-1316 Part B: the next page of Home's published Showcase cards (16 a page), for "Show more videos".
 * Signed-in users only, like Home itself. The list is the same cached one Home reads.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { loadPublishedShowcasePage } from '@/lib/dashboard/showcase-intake-store'

export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 })
  const page = Number(req.nextUrl.searchParams.get('page') ?? '0')
  if (!Number.isInteger(page) || page < 0 || page >= 100) {
    return NextResponse.json({ error: 'No such page.' }, { status: 400 })
  }
  try {
    return NextResponse.json(await loadPublishedShowcasePage(page), { headers: { 'cache-control': 'private, no-store' } })
  } catch {
    return NextResponse.json({ error: 'Could not load more videos. Try again.' }, { status: 500 })
  }
}
