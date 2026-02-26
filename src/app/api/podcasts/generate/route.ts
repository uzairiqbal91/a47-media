import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { selectArticlesForRoundup } from '@/lib/podcast/article-selector'
import { callOpenRouter, parseAIResponse, getTTSInstructions } from '@/lib/ai'
import { GENERATE_NEWS_ROUNDUP_PODCAST } from '@/lib/ai/audio-prompts'
import { chunkTextForTTS, concatenateWavBuffers, interleaveWithSilence } from '@/lib/ai/dashscope-tts'
import { getProvider, getVoiceIdFromConfig } from '@/lib/ai/tts-provider'
import { isPodcastScriptOutput } from '@/types/audio-content'
import { PODCAST_CATEGORIES } from '@/types/podcast'
import type { PodcastScriptOutput } from '@/types/audio-content'
import type { NewsArticle } from '@/types/database'
import type { VoiceConfig } from '@/lib/ai/dashscope-tts'

/**
 * POST /api/podcasts/generate
 * Fire-and-forget: creates episode row, returns immediately, generates in background.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { category, lensVersionId } = body as {
      category: string
      lensVersionId?: string
    }

    // Validate category
    if (!category || !PODCAST_CATEGORIES.includes(category as typeof PODCAST_CATEGORIES[number])) {
      return NextResponse.json(
        { error: `Invalid category. Must be one of: ${PODCAST_CATEGORIES.join(', ')}` },
        { status: 400 }
      )
    }

    // Auth check
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Check for in-progress episode for this category (prevent double-generation)
    const { data: inProgress } = await supabase
      .from('podcast_episodes')
      .select('id')
      .eq('publisher_id', user.id)
      .eq('category', category)
      .in('status', ['pending', 'generating_script', 'synthesizing_audio'])
      .limit(1)

    if (inProgress && inProgress.length > 0) {
      return NextResponse.json(
        { error: 'A podcast is already being generated for this category.', episodeId: inProgress[0].id },
        { status: 409 }
      )
    }

    // Select articles for roundup
    const articles = await selectArticlesForRoundup(category, user.id, supabase)
    if (articles.length === 0) {
      return NextResponse.json(
        { error: 'Not enough articles in this category (minimum 3 required within the last 7 days).' },
        { status: 404 }
      )
    }

    // Insert episode row
    const { data: episode, error: insertError } = await supabase
      .from('podcast_episodes')
      .insert({
        publisher_id: user.id,
        category,
        lens_version_id: lensVersionId || null,
        status: 'pending',
        host_voice: 'Cherry',
        guest_voice: 'Neil',
        tts_provider: 'dashscope',
      })
      .select('id')
      .single()

    if (insertError || !episode) {
      console.error('[Podcast] Failed to create episode:', insertError)
      return NextResponse.json({ error: 'Failed to create podcast episode.' }, { status: 500 })
    }

    const episodeId = episode.id

    // Insert episode article join rows using service client
    const serviceClient = await createServiceClient()
    const articleRows = articles.map((a, i) => ({
      episode_id: episodeId,
      news_id: a.news_id,
      display_order: i,
    }))
    await serviceClient.from('podcast_episode_articles').insert(articleRows)

    // Fire-and-forget: generate script + TTS in background
    generatePodcastBackground(
      episodeId,
      user.id,
      articles,
      category,
      lensVersionId || null,
      serviceClient
    ).catch(err => {
      console.error('[Podcast] Background generation failed:', err)
    })

    return NextResponse.json({ episodeId })
  } catch (error) {
    console.error('[Podcast] Generate error:', error)
    const message = error instanceof Error ? error.message : 'Failed to start podcast generation'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

/**
 * Background job: generates script via AI, then synthesizes TTS audio.
 * Updates podcast_episodes status throughout.
 * Uses service client to bypass RLS.
 */
async function generatePodcastBackground(
  episodeId: string,
  publisherId: string,
  articles: NewsArticle[],
  category: string,
  lensVersionId: string | null,
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>
) {
  try {
    // Update status: generating_script
    await serviceClient
      .from('podcast_episodes')
      .update({ status: 'generating_script' })
      .eq('id', episodeId)

    // Fetch lens if provided
    let lensMarkdown = ''
    if (lensVersionId) {
      const { data: lensVersion } = await serviceClient
        .from('lens_versions')
        .select('json_payload')
        .eq('id', lensVersionId)
        .single()

      if (lensVersion?.json_payload) {
        const payload = lensVersion.json_payload as Record<string, unknown>
        lensMarkdown = Object.entries(payload)
          .map(([section, content]) => `## ${section}\n${JSON.stringify(content)}`)
          .join('\n\n')
      }
    }

    // Build multi-article prompt input
    const articleSummaries = articles.map((a, i) => ({
      story_number: i + 1,
      title: a.title || '(Untitled)',
      summary: a.summary || a.deep_research_article?.slice(0, 500) || '(No summary)',
      category: a.category,
      date: a.date,
    }))

    const userPrompt = `## News Category: ${category}

## Articles to Cover (${articles.length} stories)
${JSON.stringify(articleSummaries, null, 2)}

${lensMarkdown ? `## Creator Lens (Brand Voice)\n${lensMarkdown}` : '(No creator lens — use neutral professional news tone)'}

Generate a 3–5 minute news roundup podcast script covering all ${articles.length} stories above. Each story should get roughly equal coverage (30–60 seconds each).`

    // Generate script via AI
    const response = await callOpenRouter(
      GENERATE_NEWS_ROUNDUP_PODCAST,
      userPrompt,
      { maxTokens: 8192, temperature: 0.7, responseFormat: { type: 'json_object' } }
    )

    const parsed = parseAIResponse(response)
    if (!parsed || !isPodcastScriptOutput(parsed)) {
      throw new Error('AI returned invalid podcast script structure')
    }

    const scriptJson = parsed as PodcastScriptOutput

    // Calculate word count
    const wordCount = scriptJson.script.segments.reduce((total, seg) =>
      total + seg.dialogue.reduce((segTotal, turn) =>
        segTotal + turn.text.split(/\s+/).filter(Boolean).length, 0
      ), 0
    )

    // Estimate duration (150 WPM)
    const estimatedDuration = Math.round((wordCount / 150) * 60)

    // Update with script
    await serviceClient
      .from('podcast_episodes')
      .update({
        status: 'synthesizing_audio',
        script_json: scriptJson,
        word_count: wordCount,
        estimated_duration_seconds: estimatedDuration,
      })
      .eq('id', episodeId)

    // TTS synthesis
    const hostConfig: VoiceConfig = { type: 'stock', voiceId: 'Cherry' }
    const guestConfig: VoiceConfig = { type: 'stock', voiceId: 'Neil' }
    const hostProvider = getProvider(hostConfig)
    const hostVoiceId = getVoiceIdFromConfig(hostConfig)
    const guestVoiceId = getVoiceIdFromConfig(guestConfig)
    const defaultInstructions = getTTSInstructions('News Roundup Podcast') || ''

    const allSegmentBuffers: ArrayBuffer[] = []

    for (const segment of scriptJson.script.segments) {
      for (const turn of segment.dialogue) {
        const isHost = turn.speaker === 'HOST'
        const voiceId = isHost ? hostVoiceId : guestVoiceId
        const turnInstructions = turn.tts_instructions || defaultInstructions
        const cleanText = hostProvider.prepareText(turn.text)
        const textChunks = chunkTextForTTS(cleanText, hostProvider.defaultChunkSize)

        const chunkBuffers: ArrayBuffer[] = []
        for (const chunk of textChunks) {
          const buffer = await hostProvider.synthesize(chunk, voiceId, {
            instructions: turnInstructions,
          })
          chunkBuffers.push(buffer)
        }

        const turnBuffer = chunkBuffers.length === 1
          ? chunkBuffers[0]
          : concatenateWavBuffers(chunkBuffers)

        allSegmentBuffers.push(turnBuffer)
      }
    }

    // Interleave with silence: 0.5s between dialogue turns
    const withSilence = interleaveWithSilence(allSegmentBuffers, 0.5)
    const finalBuffer = withSilence.length === 1
      ? withSilence[0]
      : concatenateWavBuffers(withSilence)

    // Upload WAV to Supabase storage
    const storagePath = `${publisherId}/podcasts/${episodeId}/episode.wav`
    const { error: uploadError } = await serviceClient.storage
      .from('audio-files')
      .upload(storagePath, new Uint8Array(finalBuffer), {
        contentType: 'audio/wav',
        upsert: true,
      })

    if (uploadError) {
      throw new Error(`Failed to upload audio: ${uploadError.message}`)
    }

    // Mark completed
    await serviceClient
      .from('podcast_episodes')
      .update({
        status: 'completed',
        storage_path: storagePath,
        completed_at: new Date().toISOString(),
      })
      .eq('id', episodeId)

    console.log(`[Podcast] Episode ${episodeId} completed successfully`)
  } catch (error) {
    console.error(`[Podcast] Episode ${episodeId} failed:`, error)
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'

    // Always set terminal status
    await serviceClient
      .from('podcast_episodes')
      .update({
        status: 'failed',
        error_message: errorMessage,
      })
      .eq('id', episodeId)
  }
}
