import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import type { PodcastEpisode } from '@/types/podcast'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'

/**
 * GET /api/podcasts/:id
 * Poll episode status. Returns fresh signed audio URL if completed.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: episodeId } = await params

    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Fetch episode with joined articles (no FK to news, so fetch titles separately)
    const { data: episode, error } = await supabase
      .from('podcast_episodes')
      .select(`
        *,
        podcast_episode_articles (
          id,
          news_id,
          display_order
        )
      `)
      .eq('id', episodeId)
      .eq('publisher_id', user.id)
      .single()

    // Hydrate article titles from news table
    if (episode?.podcast_episode_articles?.length) {
      const newsIds = episode.podcast_episode_articles.map((a: { news_id: string }) => a.news_id)
      const { data: newsRows } = await supabase
        .from('news')
        .select('news_id, title, category, date')
        .in('news_id', newsIds)

      const newsMap = new Map((newsRows || []).map((n: { news_id: string }) => [n.news_id, n]))
      episode.podcast_episode_articles = episode.podcast_episode_articles.map((a: { news_id: string }) => ({
        ...a,
        news: newsMap.get(a.news_id) || null,
      }))
    }

    if (error || !episode) {
      return NextResponse.json({ error: 'Episode not found' }, { status: 404 })
    }

    let audioUrl: string | undefined
    // ENG-2367: the row is its owner's to edit, so only a file in their own folder is signed or removed.
    if (episode.status === 'completed' && ownedStoragePath(user.id, episode.storage_path)) {
      const serviceClient = await createServiceClient()
      const { data: signedUrlData } = await serviceClient.storage
        .from('audio-files')
        .createSignedUrl(episode.storage_path, 3600)

      audioUrl = signedUrlData?.signedUrl
    }

    const result: PodcastEpisode & { audio_url?: string } = {
      ...episode,
      audio_url: audioUrl,
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error('[Podcast] Poll error:', error)
    return NextResponse.json({ error: 'Failed to fetch episode' }, { status: 500 })
  }
}

/**
 * DELETE /api/podcasts/:id
 * Delete an episode and its audio file.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: episodeId } = await params

    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const externalDenial = await forbidExternalUser(user.id)
    if (externalDenial) return externalDenial

    const { data: episode } = await supabase
      .from('podcast_episodes')
      .select('storage_path')
      .eq('id', episodeId)
      .eq('publisher_id', user.id)
      .single()

    if (!episode) {
      return NextResponse.json({ error: 'Episode not found' }, { status: 404 })
    }

    if (ownedStoragePath(user.id, episode.storage_path)) {
      const serviceClient = await createServiceClient()
      await serviceClient.storage.from('audio-files').remove([episode.storage_path])
    }

    await supabase
      .from('podcast_episodes')
      .delete()
      .eq('id', episodeId)
      .eq('publisher_id', user.id)

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[Podcast] Delete error:', error)
    return NextResponse.json({ error: 'Failed to delete episode' }, { status: 500 })
  }
}
