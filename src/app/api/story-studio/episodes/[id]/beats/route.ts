import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildBeatSheetPrompts } from '@/lib/ai/story-studio/prompts'
import { checkStoryLlmRateLimit } from '@/lib/story-studio/rate-limit'
import { emotionalCurveWarnings } from '@/lib/story-studio/emotion'
import { restaleEpisode, resetEpisodeNarration, pruneOrphanScenes } from '@/lib/story-studio/restale-episode'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'
import { beatsResponseSchema, briefSchema, ensureBeatIds, MAX_EPISODE_SECONDS, type RestaleCounts, type StoryGenre } from '@/types/story-studio'

export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rate = checkStoryLlmRateLimit(user.id)
  if (!rate.allowed) {
    return NextResponse.json(
      { error: `Generation limit reached (${rate.limit}/hour). Try again later.` },
      { status: 429 }
    )
  }

  const { data: episode } = await supabase
    .from('story_episodes')
    .select('id, current_step, brief, story_projects(genre, sub_genre, sub_genre_guidance, idea_text)')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!episode) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })

  const project = Array.isArray(episode.story_projects) ? episode.story_projects[0] : episode.story_projects
  if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 })

  // Guided creation gate: when a brief exists it must be CONFIRMED before beats —
  // the brief is the approved spine the beats are built from. Episodes with no
  // brief (created before this feature, or a skipped flow) fall back to idea-only.
  const briefParsed = episode.brief ? briefSchema.safeParse(episode.brief) : null
  const brief = briefParsed?.success ? briefParsed.data : null
  if (episode.brief && !brief?.confirmed) {
    return NextResponse.json({ error: 'Confirm the brief before generating beats' }, { status: 409 })
  }

  const { system, user: userPrompt } = buildBeatSheetPrompts(project.genre as StoryGenre, project.idea_text, project.sub_genre, project.sub_genre_guidance, brief)

  let raw: string
  try {
    raw = await callOpenRouter(system, userPrompt, {
      temperature: 0.7,
      maxTokens: 8192,
      timeout: 280_000,
      responseFormat: { type: 'json_object' },
    })
  } catch (error) {
    console.error('[story-studio] beats LLM call failed:', error)
    return NextResponse.json({ error: 'Beat generation failed — please retry' }, { status: 502 })
  }

  const parsed = parseAIResponse(raw)
  const validated = beatsResponseSchema.safeParse(parsed)
  if (!validated.success) {
    console.error('[story-studio] beats validation failed:', validated.error.issues[0], 'raw head:', raw.slice(0, 500))
    return NextResponse.json({ error: 'Beat generation returned an invalid structure — please retry' }, { status: 502 })
  }

  const { digest, beats } = validated.data

  // Canonicalize beat numbers to a contiguous 1..N by position. The whole pipeline
  // treats scene_number = beatNumber as a positional 1:1 mirror (scenes upsert on
  // `episode_id,scene_number`; the orphan prune below DELETES any scene whose number
  // isn't a current beat). The model only guarantees `positive int` — a renumber, gap,
  // or duplicate in its output would make the prune destroy good scenes / collapse two
  // beats onto one scene. Forcing 1..N here means the prune keep-set is always [1..N],
  // so it can only ever trim the true tail.
  beats.forEach((b, i) => { b.beatNumber = i + 1 })

  // Soft observability check (never blocks): flag if the emotional curve drifts
  // from the contrast rules the prompt asks for, so we can see model drift.
  const curveWarnings = emotionalCurveWarnings(beats)
  if (curveWarnings.length) console.warn('[story-studio] emotional-curve drift:', curveWarnings.join(' · '))

  const totalSec = beats.reduce((s, b) => s + b.durationSec, 0)
  if (totalSec > MAX_EPISODE_SECONDS) {
    // soft-normalize: scale durations down proportionally rather than failing
    const scale = MAX_EPISODE_SECONDS / totalSec
    for (const b of beats) b.durationSec = Math.max(4, Math.floor(b.durationSec * scale))
  }

  const beatSheet = ensureBeatIds({ digest, beats })

  // Re-shape cascade + save, serialized per-episode. This route now HARD-DELETES orphan
  // scenes (pruneOrphanScenes), so — like the sibling destructive routes (narration,
  // reference-regen) — it must be advisory-locked: two interleaved re-shapes (double-click
  // or a 502 retry fired while the first is still in-flight) would otherwise prune + save
  // against two different beat sets and leave the sheet referencing scenes the other run
  // deleted. Ownership was proven by the episode load above, so the service-role cascade
  // is safe. A throw inside returns 500; the non-destructive steps are idempotent so a
  // retry re-converges (the destructive prune runs only AFTER the save — see below).
  const serviceClient = await createServiceClient()
  const lock = await withAdvisoryLock(serviceClient, hashLockKey(`story-beats:${id}`), async () => {
    // Non-destructive cascade BEFORE the save, so a still-`queued` shot can't be picked
    // up by the drain worker against not-yet-staled downstream. First-time generation is
    // a no-op (no scenes/shots/narration yet).
    let cascade: RestaleCounts
    try {
      cascade = await restaleEpisode(serviceClient, id)
      await resetEpisodeNarration(serviceClient, id)
    } catch (cascadeError) {
      console.error('[story-studio] beats cascade failed:', cascadeError)
      return { ok: false as const, status: 500, error: 'Failed to update the storyboard after regenerating beats — please retry' }
    }

    const { error: saveError } = await supabase
      .from('story_episodes')
      .update({ beat_sheet: beatSheet, current_step: (episode.current_step === 'idea' || episode.current_step === 'brief') ? 'beats' : episode.current_step })
      .eq('id', id)
      .eq('publisher_id', user.id)
    if (saveError) {
      console.error('[story-studio] beats save failed:', saveError)
      return { ok: false as const, status: 500, error: 'Failed to save beat sheet' }
    }

    // Prune orphan scenes ONLY AFTER the new sheet is persisted. The prune is a one-way
    // DELETE (not idempotent), so keying it to the now-authoritative saved sheet means a
    // save failure can never strand scenes under a stale sheet. Worst case on a prune
    // failure is a lingering orphan scene (recoverable, self-heals on the next re-shape) —
    // never a deleted scene the sheet still references. Beats are canonical 1..N above, so
    // the keep-set can only trim the true tail.
    try {
      await pruneOrphanScenes(serviceClient, id, beats.map(b => b.beatNumber))
    } catch (pruneError) {
      console.error('[story-studio] beats orphan prune failed:', pruneError)
      return { ok: false as const, status: 500, error: 'Failed to prune old scenes after regenerating beats — please retry' }
    }

    return { ok: true as const, cascade }
  })

  if (!lock.acquired) {
    return NextResponse.json({ error: 'Beats are already regenerating for this episode — please wait' }, { status: 409 })
  }
  if (!lock.result.ok) {
    return NextResponse.json({ error: lock.result.error }, { status: lock.result.status })
  }

  return NextResponse.json({ beatSheet, cascade: lock.result.cascade })
}
