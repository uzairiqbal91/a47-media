import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { fetchCandidateArticles, selectArticlesByTopic } from '@/lib/podcast/article-selector'
import { callOpenRouter, parseAIResponse } from '@/lib/ai'
import { GENERATE_NEWS_ROUNDUP_PODCAST } from '@/lib/ai/audio-prompts'
import { isPodcastScriptOutput } from '@/types/audio-content'
import type { PodcastScriptOutput } from '@/types/audio-content'
import type { NewsArticle } from '@/types/database'
import { assembleLensText } from '@/lib/lens/lens-assembly'
import { resolveApprovedLensVersion, type ApprovedLensVersion } from '@/lib/lens/approved-lens'
import { lensPromptWithoutConstraints } from '@/lib/lens/writer-constraints'
import { loadApprovedEditorialGuideline } from '@/lib/brand/brand-identity'
import type { VoiceConfig } from '@/lib/ai/tts-provider'
import { synthesizeAudio } from '@/lib/audio/synthesize-audio'
import { filterFieldsAtSeam } from '@/lib/content/slop/seam'
import { SLOP_FILTER_MARKER_KEY, SLOP_RECORD_KEY } from '@/lib/content/slop/record'
import { forbidIfLimited } from '@/lib/workspace/mc-capability-gates'

const STUCK_EPISODE_THRESHOLD_MS = 15 * 60 * 1000 // 15 minutes
const MAX_TOPIC_LENGTH = 500

/**
 * POST /api/podcasts/generate
 * Accepts a free-text topic, uses AI to select relevant articles,
 * then fires-and-forgets script generation + TTS synthesis.
 */
export async function POST(request: NextRequest) {
  try {
    // The body must be a non-null plain OBJECT before anything probes it: `request.json()` happily
    // returns a string/number/null/array for valid primitive JSON, and the `'lensVersionId' in
    // body` check below THROWS on a primitive — which used to surface as a pre-auth 500 carrying
    // the engine's raw TypeError message.
    const raw: unknown = await request.json().catch(() => undefined)
    if (raw === undefined) {
      return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 })
    }
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return NextResponse.json({ error: 'Request body must be a JSON object.' }, { status: 400 })
    }
    const body = raw as Record<string, unknown>
    const { topic: rawTopic, lensId } = body as {
      topic?: unknown
      lensId?: unknown
    }

    // ─── The request can never choose the voice (R39 / KTD20 · ENG-256) ───
    //
    // `lensVersionId` used to ride the body straight into a service-client fetch — no ownership
    // check, no workspace check, no resolver — so any authenticated caller could point an episode
    // at a superseded draft, or another tenant's lens version, and have its full document rendered
    // into the script. The field is REFUSED rather than ignored: silently dropping it would let an
    // old caller believe its chosen voice applied while the server used another.
    if ('lensVersionId' in body) {
      return NextResponse.json(
        {
          error:
            'lensVersionId is not accepted. Send lensId — the server resolves the approved version of a lens you own.',
        },
        { status: 400 }
      )
    }

    const topic = (typeof rawTopic === 'string' ? rawTopic : '').trim()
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

    // ENG-885: Consumer media generation forbids external users only (staff + regular creators allowed)
    {
      const capabilityDenial = await forbidIfLimited(await createServiceClient(), user.id)
      if (capabilityDenial) return capabilityDenial
    }

    const serviceClient = await createServiceClient()

    // Clean up stuck episodes (> 15 min in non-terminal status). This needs nothing but auth, so
    // it runs BEFORE the lens validation below — a request refused over its lens must still fail
    // out the operator's stuck episode, exactly as it did before the lens gate existed.
    const stuckCutoff = new Date(Date.now() - STUCK_EPISODE_THRESHOLD_MS).toISOString()
    await serviceClient
      .from('podcast_episodes')
      .update({ status: 'failed', error_message: 'Generation timed out.' })
      .eq('publisher_id', user.id)
      .in('status', ['pending', 'generating_script', 'synthesizing_audio'])
      .lt('created_at', stuckCutoff)

    // ─── The lens, resolved SERVER-SIDE from the caller's own scope ───
    //
    // The request may choose WHICH of the caller's own lenses speaks (`lensId` — this surface is
    // publisher-personal, so ownership is `lenses.publisher_id`); it may never choose the VERSION.
    // The version comes from `resolveApprovedLensVersion`, the one spine every reader of "the
    // approved lens" resolves through, and its five outcomes are each handled by name — an
    // unapproved master draft is refused, never quietly served as the voice, and a read failure is
    // a retryable 500, not "no lens". `lensId: null` is the old neutral-tone contract and means
    // exactly what an absent field means.
    let lensVersion: ApprovedLensVersion | null = null
    if (lensId !== undefined && lensId !== null) {
      if (typeof lensId !== 'string' || lensId.trim() === '') {
        return NextResponse.json({ error: 'lensId must be a non-empty string.' }, { status: 400 })
      }
      const { data: ownedLens, error: ownedLensError } = await supabase
        .from('lenses')
        .select('id')
        .eq('id', lensId)
        .eq('publisher_id', user.id)
        .is('archived_at', null)
        .maybeSingle()
      if (ownedLensError) {
        // A failed ownership READ is not "you don't own this lens" — a 404 here sends the
        // operator hunting for a lens that exists while hiding that retrying would fix it.
        // Same discipline as the resolver's `error` arm below; no raw error message is echoed.
        console.error('[Podcast] lens ownership read failed:', ownedLensError.message)
        return NextResponse.json(
          { error: 'Failed to verify lens ownership. Please retry.' },
          { status: 500 }
        )
      }
      if (!ownedLens) {
        return NextResponse.json({ error: 'Lens not found.' }, { status: 404 })
      }

      const resolution = await resolveApprovedLensVersion(serviceClient, lensId)
      switch (resolution.outcome) {
        case 'definitive':
        case 'newest_current':
          lensVersion = resolution.version
          break
        case 'awaiting_promotion':
          // A master lens nobody has promoted has no approved voice yet. Refusing beats both
          // silent alternatives: serving the unapproved draft (the defect this unit closes) or
          // generating in neutral tone while the operator believes their voice applied.
          return NextResponse.json(
            {
              error:
                'This lens is awaiting promotion and has no approved version yet. Promote it to Definitive, or generate without a voice.',
            },
            { status: 422 }
          )
        case 'none':
          return NextResponse.json({ error: 'This lens has no versions yet.' }, { status: 422 })
        case 'error':
          // A failed read is not "no lens" — 500 carries the retry semantics a transient failure
          // deserves; 422 would send the operator hunting for a lens problem that does not exist.
          return NextResponse.json(
            { error: 'Failed to resolve the lens version. Please retry.' },
            { status: 500 }
          )
        default: {
          // Exhaustiveness: a sixth resolver outcome must fail compilation here, not fall
          // through to an undefined lensVersion at runtime.
          const exhausted: never = resolution
          return exhausted
        }
      }
    }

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

    // Insert episode row (store topic in `category` column). `lens_version_id` is the RESOLVED
    // version — provenance of the voice actually used, never a request-supplied id.
    const { data: episode, error: insertError } = await supabase
      .from('podcast_episodes')
      .insert({
        publisher_id: user.id,
        category: topic,
        lens_version_id: lensVersion?.id ?? null,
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
      lensVersion,
      typeof lensId === 'string' ? lensId : null,
      serviceClient
    ).catch(err => {
      console.error('[Podcast] Background generation failed:', err)
    })

    return NextResponse.json({ episodeId })
  } catch (error) {
    // Log the real error; return a GENERIC message. Raw engine/library messages are untrusted
    // surface area (they leak internals and occasionally request fragments) and never help the
    // operator more than "retry" does.
    console.error('[Podcast] Generate error:', error)
    return NextResponse.json({ error: 'Failed to start podcast generation.' }, { status: 500 })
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
  lensVersion: ApprovedLensVersion | null,
  /** ENG-481 round 2 — the lens the caller chose, so the workspace it speaks for can lend its rules. */
  lensId: string | null,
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
    // The row arrives from `resolveApprovedLensVersion` (U12 · ENG-256) — the route no longer
    // reads `lens_versions` itself — and the resolver's shared column list carries `lens_type`,
    // which `assembleLens` REQUIRES: the full-document key is `<lens_type>_lens_md`, and a row
    // without the column throws rather than quietly falling back to the six-field reconstruction —
    // the silent 59%-of-the-lens degradation U2 exists to end.
    const lensMarkdown = lensVersion ? assembleLensText(lensVersion, '') : ''

    // Build multi-article prompt input
    const articleSummaries = articles.map((a, i) => ({
      story_number: i + 1,
      title: a.title || '(Untitled)',
      summary: a.summary || a.deep_research_article?.slice(0, 500) || '(No summary)',
      category: a.category,
      date: a.date,
    }))

    // `lensPromptWithoutConstraints` is a DELIBERATE choice, not a decoration: this is a spoken
    // broadcast script, where the writer's audio arms also carry no constraints block (a paragraph-
    // sentence cap is a category error over dialogue). The named helper is what the structural
    // bare-interpolation guard in `writer-constraints.test.ts` scans for — a bare interpolation of
    // the lens here is indistinguishable from a site that forgot to decide.
    const lensBlock = lensMarkdown
      ? `## Creator Lens (Brand Voice)\n${lensPromptWithoutConstraints(lensMarkdown)}`
      : '(No creator lens — use neutral professional news tone)'

    // ENG-481 round 2 — the rules reach this script too. This surface is publisher-personal, so
    // the guideline is the one belonging to the WORKSPACE this lens speaks for, when there is
    // one; a lens with no workspace has no rulebook, and the block is simply absent.
    const guidelineBlock = lensVersion ? await guidelineBlockForLens(serviceClient, lensId) : ''

    const userPrompt = `## Topic: ${topic}

## Articles to Cover (${articles.length} stories)
${JSON.stringify(articleSummaries, null, 2)}

${lensBlock}
${guidelineBlock}

Generate a 3–5 minute news roundup podcast script covering all ${articles.length} stories above. Each story should get roughly equal coverage (30–60 seconds each).`

    // Generate script via AI
    const response = await callOpenRouter(
      GENERATE_NEWS_ROUNDUP_PODCAST,
      userPrompt,
      { maxTokens: 8192, temperature: 0.7, responseFormat: { type: 'json_object' }, tag: 'podcast.script' }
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
          // ENG-447 (R14, KTD8) — REQUIRED, and `'en'` here is a statement rather than a default.
          // This route has no client workspace at all (`workspaceId: null` above), so there is no
          // workspace language to resolve; the podcast script generator is prompted in English and
          // every episode this route has produced is English. If that ever stops being true, this
          // line is what has to change, and a reader can see that it was decided.
          language: 'en',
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

/**
 * The editorial guideline of the workspace whose voice this lens is, rendered as a prompt block —
 * or '' when the lens belongs to no workspace, no guideline exists, or the read failed. Never
 * throws: a podcast must not fail over a rulebook lookup.
 */
async function guidelineBlockForLens(
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>,
  lensId: string | null,
): Promise<string> {
  if (!lensId) return ''
  try {
    const { data } = await serviceClient
      .from('client_workspaces')
      .select('id')
      .eq('lens_id', lensId)
      .eq('workspace_kind', 'standard')
      .is('archived_at', null)
      .limit(1)
      .maybeSingle()
    const workspaceId = (data as { id?: string } | null)?.id
    if (!workspaceId) return ''
    const loaded = await loadApprovedEditorialGuideline(workspaceId, serviceClient, {
      alertNeverApproved: false,
    })
    const markdown = loaded.guideline?.markdown?.trim()
    return markdown ? `\n## Editorial Guideline (the client's rules)\n${markdown}\n` : ''
  } catch {
    return ''
  }
}
