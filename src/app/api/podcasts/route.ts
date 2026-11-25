import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'

/**
 * GET /api/podcasts?category=Technology
 * List episodes for the authenticated user, optionally filtered by category.
 */
export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const category = searchParams.get('category')

    let query = supabase
      .from('podcast_episodes')
      .select(`
        *,
        podcast_episode_articles (
          id,
          news_id,
          display_order
        )
      `)
      .eq('publisher_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50)

    if (category) {
      query = query.eq('category', category)
    }

    const { data: episodes, error } = await query

    // Hydrate article titles from news table (no FK join available)
    if (episodes?.length) {
      const allNewsIds = Array.from(new Set(
        episodes.flatMap((ep: { podcast_episode_articles?: { news_id: string }[] }) =>
          (ep.podcast_episode_articles || []).map((a: { news_id: string }) => a.news_id)
        )
      ))

      if (allNewsIds.length > 0) {
        const { data: newsRows } = await supabase
          .from('news')
          .select('news_id, title, category, date')
          .in('news_id', allNewsIds)

        const newsMap = new Map((newsRows || []).map((n: { news_id: string }) => [n.news_id, n]))

        for (const ep of episodes) {
          if (ep.podcast_episode_articles) {
            ep.podcast_episode_articles = ep.podcast_episode_articles.map((a: { news_id: string }) => ({
              ...a,
              news: newsMap.get(a.news_id) || null,
            }))
          }
        }
      }
    }

    if (error) {
      console.error('[Podcast] List error:', error)
      return NextResponse.json({ error: 'Failed to fetch episodes' }, { status: 500 })
    }

    // Generate fresh signed URLs for completed episodes
    const serviceClient = await createServiceClient()
    const results = await Promise.all(
      (episodes || []).map(async (ep) => {
        let audioUrl: string | undefined
        if (ep.status === 'completed' && ownedStoragePath(user.id, ep.storage_path)) { // ENG-2367: the row is its owner's to edit
          const { data: signedUrlData } = await serviceClient.storage
            .from('audio-files')
            .createSignedUrl(ep.storage_path, 3600)
          audioUrl = signedUrlData?.signedUrl
        }
        return { ...ep, audio_url: audioUrl }
      })
    )

    return NextResponse.json(results)
  } catch (error) {
    console.error('[Podcast] List error:', error)
    return NextResponse.json({ error: 'Failed to fetch episodes' }, { status: 500 })
  }
}
