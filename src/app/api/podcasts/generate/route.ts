import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { fetchCandidateArticles, selectArticlesByTopic } from '@/lib/podcast/article-selector'
import { callOpenRouter, parseAIResponse } from '@/lib/ai'
import { GENERATE_NEWS_ROUNDUP_PODCAST } from '@/lib/ai/audio-prompts'
import { isPodcastScriptOutput } from '@/types/audio-content'
import type { PodcastScriptOutput } from '@/types/audio-content'
import type { NewsArticle } from '@/types/database'
import { assembleLensText, type LensVersionForAssembly } from '@/lib/lens/lens-assembly'
import type { VoiceConfig } from '@/lib/ai/tts-provider'
import { synthesizeAudio } from '@/lib/audio/synthesize-audio'
import { filterFieldsAtSeam } from '@/lib/content/slop/seam'
import { SLOP_FILTER_MARKER_KEY, SLOP_RECORD_KEY } from '@/lib/content/slop/record'

const STUCK_EPISODE_THRESHOLD_MS = 15 * 60 * 1000 // 15 minutes
const MAX_TOPIC_LENGTH = 500

/**
 * POST /api/podcasts/generate
 * Accepts a free-text topic, uses AI to select relevant articles,
 * then fires-and-forgets script generation + TTS synthesis.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { topic: rawTopic, lensVersionId } = body as {
      topic: string
      lensVersionId?: string
    }

    const topic = (rawTopic || '').trim()
    if (!topic) {
      return NextResponse.json({ error: 'Topic is required.' }, { status: 400 })
    }
    if (topic.length > MAX_TOPIC_LENGTH) {
      return NextResponse.json(
        { error: `Topic must be ${MAX_TOPIC_LENGTH} characters or less.` },
        { status: 400 }
      )
    }

    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Clean up stuck episodes (> 15 min in non-terminal status)
    const stuckCutoff = new Date(Date.now() - STUCK_EPISODE_THRESHOLD_MS).toISOString()
    const serviceClient = await createServiceClient()
    await serviceClient
      .from('podcast_episodes')
      .update({ status: 'failed', error_message: 'Generation timed out.' })
      .eq('publisher_id', user.id)
      .in('status', ['pending', 'generating_script', 'synthesizing_audio'])
      .lt('created_at', stuckCutoff)

    // Check for in-progress episode (global per user — one at a time)
    const { data: inProgress } = await supabase
      .from('podcast_episodes')
      .select('id')
      .eq('publisher_id', user.id)
      .in('status', ['pending', 'generating_script', 'synthesizing_audio'])
      .limit(1)

    if (inProgress && inProgress.length > 0) {
      return NextResponse.json(
        { error: 'A podcast is already being generated.', episodeId: inProgress[0].id },
        { status: 409 }
      )
    }

    // Fetch candidate articles (broad pool, no category filter)
    const candidates = await fetchCandidateArticles(user.id, supabase)
    if (candidates.length < 3) {
      return NextResponse.json(
        { error: 'Not enough articles available (need at least 3 from the last 7 days).' },
        { status: 404 }
      )
    }

    // AI Call 1: Select relevant articles for the topic (synchronous)
    const articles = await selectArticlesByTopic(topic, candidates)
    if (articles.length === 0) {
      return NextResponse.json(
        { error: 'Could not find enough relevant articles for this topic. Try a broader topic or check back when more articles are available.' },
        { status: 404 }
      )
    }

    // Insert episode row (store topic in `category` column)
    const { data: episode, error: insertError } = await supabase
      .from('podcast_episodes')
      .insert({
        publisher_id: user.id,
        category: topic,
        lens_version_id: lensVersionId || null,
        status: 'pending',
        host_voice: 'Aiden',
        guest_voice: 'Jennifer',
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
    const articleRows = articles.map((a: NewsArticle, i: number) => ({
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
      topic,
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
  topic: string,
  lensVersionId: string | null,
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>
) {
  try {
    // Update status: generating_script
    await serviceClient
      .from('podcast_episodes')
      .update({ status: 'generating_script' })
      .eq('id', episodeId)

    // ─── The lens, through the ONE shared assembly (R24, R27) ───
    //
    // This used to serialise the WHOLE payload: `Object.entries(json_payload)` with every value
    // `JSON.stringify`d under a `## key` heading. Two defects in one expression.
    //
    // 1. It sent every internal key the payload carries — generation metadata, structural
    //    scaffolding, whatever a future field adds — to a model, as JSON, labelled like prose. The
    //    writer path sends none of that.
    // 2. It sent the Voice Fidelity Sample RAW. That paragraph is a style demonstration whose facts
    //    are invented on purpose; 6 of the 15 live master lenses carry a percentage or a
    //    million/billion figure inside it. U6a wrapped it in a delimiter with an instruction to
    //    match its rhythm and never its content — but only for consumers of `assembleLens`, and
    //    this route was not one.
    //
    // `lens_type` is REQUIRED in the SELECT: the full-document key is `<lens_type>_lens_md`, and
    // `assembleLens` THROWS on a row that omits the column rather than quietly falling back to the
    // six-field reconstruction — the silent 59%-of-the-lens degradation U2 exists to end. Narrowing
    // this SELECT turns the podcast into a loud 500 instead of a quiet regression.
    let lensMarkdown = ''
    if (lensVersionId) {
      const { data: lensVersion } = await serviceClient
        .from('lens_versions')
        .select('json_payload, lens_type')
        .eq('id', lensVersionId)
        .single()

      if (lensVersion) {
        lensMarkdown = assembleLensText(lensVersion as LensVersionForAssembly, '')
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

    const userPrompt = `## Topic: ${topic}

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

    let scriptJson = parsed as PodcastScriptOutput
    /** ENG-126 R17/R19 — merged into `script_json` at persist so the marker has somewhere to live. */
    let slopFilterMetadata: Record<string, unknown> | null = null

    // ENG-126 U8 — filter every dialogue turn BEFORE speech synthesis.
    //
    // This path runs UNATTENDED to speech: there is no operator review step between here and the
    // audio, which R18 names as the one exception to "the operator sees the filtered text". So the
    // filter applies with no review, and it has to apply before synthesis or the audio carries the
    // unfiltered line.
    //
    // The seam takes an explicit IN-FILTER deadline rather than trusting a route ceiling: this work
    // runs in a detached continuation after the response has already returned, so the handler's
    // `maxDuration` governs the handler and not this.
    //
    // Spoken rule set — no reader-only rule is present to fire on a script nobody reads.
    {
      const { data: episodeRow } = await serviceClient
        .from('podcast_episodes')
        .select('script_json')
        .eq('id', episodeId)
        .maybeSingle()
      // R17's marker rides `script_json`, which is this seam's own jsonb column (KTD6). A regenerate
      // that finds a marker there leaves the script byte-identical.
      const marker = (episodeRow as { script_json?: unknown } | null)?.script_json ?? null

      // SEQUENTIAL, through `filterFieldsAtSeam`, over the FLATTENED turns.
      //
      // This was `Promise.all` over segments wrapping `Promise.all` over each segment's dialogue —
      // so a 50-turn episode fanned out 50 concurrent filter contexts, each entitled to its own
      // 5-rewrite cap and its own 45s deadline, from a detached continuation with no route ceiling
      // above it. An episode is ONE piece: one budget, one declaration read, one merged record.
      const turns = scriptJson.script.segments.flatMap((segment) => segment.dialogue)
      const filtered = await filterFieldsAtSeam(
        turns.map((turn) => ({ value: turn.text })),
        {
          seam: 'podcast-script',
          surface: 'spoken',
          workspaceId: null,
          client: serviceClient,
          metadata: marker,
          disclaimerTexts: [],
          outletNames: [],
        },
      )

      let cursor = 0
      const segments = scriptJson.script.segments.map((segment) => ({
        ...segment,
        dialogue: segment.dialogue.map((turn) => {
          const next = filtered.values[cursor++]
          return typeof next === 'string' && next !== turn.text ? { ...turn, text: next } : turn
        }),
      }))
      scriptJson = { ...scriptJson, script: { ...scriptJson.script, segments } }
      // The marker and record MERGED INTO the persisted object. Discarding `filtered.metadata` is
      // what made this seam's own re-entry check read a key nothing ever wrote — `hasFilteredMarker`
      // could never return true here, so every regenerate re-filtered from scratch.
      slopFilterMetadata = filtered.metadata as Record<string, unknown> | null
    }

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
        // The R17 marker and R19 record ride `script_json`, which is the column this seam's own
        // re-entry check reads back.
        //
        // Pick the two reserved keys, NEVER spread the whole metadata object. `withFilterMetadata`
        // returns `{...base, marker, record}` and `base` here is the PRIOR `script_json` — a whole
        // domain object, not a metadata bag. Spreading it put the previous generation's `script`
        // key on top of the newly generated and filtered one. Unreachable today only because this
        // route inserts a fresh row per POST; it becomes a live corruption the moment a
        // regenerate-in-place path exists, with the persisted script disagreeing with the audio.
        script_json: slopFilterMetadata
          ? {
              ...scriptJson,
              [SLOP_FILTER_MARKER_KEY]: slopFilterMetadata[SLOP_FILTER_MARKER_KEY],
              [SLOP_RECORD_KEY]: slopFilterMetadata[SLOP_RECORD_KEY],
            }
          : scriptJson,
        word_count: wordCount,
        estimated_duration_seconds: estimatedDuration,
      })
      .eq('id', episodeId)

    // TTS synthesis using shared utility
    const hostConfig: VoiceConfig = { type: 'stock', voiceId: 'Aiden' }
    const guestConfig: VoiceConfig = { type: 'stock', voiceId: 'Jennifer' }

    const ttsResult = await synthesizeAudio(scriptJson, {
      hostVoice: hostConfig,
      guestVoice: guestConfig,
    })

    const finalBuffer = ttsResult.buffer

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
