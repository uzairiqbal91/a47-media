import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { PODCAST_CATEGORIES } from '@/types/podcast'

/**
 * GET /api/podcasts/article-counts
 * Returns article counts per podcast category for the last 7 days.
 */
export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const cutoff = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()

    // Fetch all recent articles visible to user
    const { data: articles } = await supabase
      .from('news')
      .select('category')
      .or(`source_type.eq.editorial,publisher_id.eq.${user.id}`)
      .gte('date', cutoff)

    // Count per category using fuzzy matching
    const counts: Record<string, number> = {}
    for (const cat of PODCAST_CATEGORIES) {
      counts[cat] = (articles || []).filter(
        (a) => a.category && a.category.toLowerCase().includes(cat.toLowerCase())
      ).length
    }

    return NextResponse.json(counts)
  } catch (error) {
    console.error('[Podcast] Article counts error:', error)
    return NextResponse.json({}, { status: 500 })
  }
}
