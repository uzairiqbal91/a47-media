import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildStoryboardScenePrompts, roundShotTimecodes } from '@/lib/ai/story-studio/prompts'
import { checkStoryLlmRateLimit } from '@/lib/story-studio/rate-limit'
import { allowedCameraKeys, resolveEchoedCameraMove } from '@/lib/story-studio/emotion'
import {
  beatSheetSchema, storyboardSceneResponseSchema, MAX_SHOTS_PER_EPISODE,
  MAX_SHOTS_PER_SCENE, MAX_EPISODE_SECONDS, SHOT_DURATION_MIN, SHOT_DURATION_MAX,
  type Beat, type StoryGenre, type VisualStyle,
} from '@/types/story-studio'
import { z } from 'zod'

export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_SHOT_REFS = 4

const bodySchema = z.object({
  // omit → storyboard every scene that has no shots yet (first pass).
  // pass → RE-storyboard exactly these scenes (#6): clear their shots first, then
  // regenerate only them (continuity still seeds from neighbours' stored shots).
  sceneNumbers: z.array(z.number().int().positive()).max(12).optional(),
})

// Consistency hardening: don't rely solely on the LLM's `referenceNames` — a
// reference it forgets to list leaves that shot unconditioned and the character
// drifts. Union the explicit names with any reference whose name actually
// appears in the shot's own prompts (word-boundary, case-insensitive). Returns
// ordered reference ids (explicit first, then auto-detected), capped at 4.
function referencesForShot(
  spec: { imagePrompt: string; videoPrompt: string; referenceNames: string[] },
  refList: Array<{ id: string; name: string }>,
  refByName: Map<string, string>,
): string[] {
  const ids: string[] = []
  const add = (id: string | undefined) => { if (id && !ids.includes(id)) ids.push(id) }
  for (const name of spec.referenceNames) add(refByName.get(name.toLowerCase()))
  const text = `${spec.imagePrompt} ${spec.videoPrompt}`
  for (const r of refList) {
    const n = r.name.trim()
    if (n.length < 3) continue
    let hit = false
    try { hit = new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text) }
    catch { hit = text.toLowerCase().includes(n.toLowerCase()) }
    if (hit) add(r.id)
  }
  return ids.slice(0, MAX_SHOT_REFS)
}

/** Propose shots for every scene that has none yet (LLM, free). Pass `sceneNumbers`
 *  to instead RE-storyboard exactly those scenes (clears their shots first, #6). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rawBody = await req.json().catch(() => ({}))
  const parsedBody = bodySchema.safeParse(rawBody ?? {})
  if (!parsedBody.success) return NextResponse.json({ error: 'Invalid input' }, { status: 400 })
  const wanted = parsedBody.data.sceneNumbers

  const rate = checkStoryLlmRateLimit(user.id)
  if (!rate.allowed) {
    return NextResponse.json({ error: `Generation limit reached (${rate.limit}/hour).` }, { status: 429 })
  }

  const { data: episode } = await supabase
    .from('story_episodes')
    .select('id, beat_sheet, current_step, story_projects(id, genre, sub_genre, sub_genre_guidance, visual_style, generate_audio)')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!episode) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })

  const project = Array.isArray(episode.story_projects) ? episode.story_projects[0] : episode.story_projects
  const beatSheet = beatSheetSchema.safeParse(episode.beat_sheet)
  if (!project || !beatSheet.success || !beatSheet.data.digest) {
    return NextResponse.json({ error: 'Approve the script first' }, { status: 409 })
  }

  // RE-STORYBOARD (#6): clear the requested scenes' shots BEFORE the fetch below so
  // they regenerate (and the shot/duration caps don't count the discarded shots).
  // Guard in-flight renders — clearing a queued/rendering shot would strand its
  // generation and waste credits. Reference links cascade (FK ON DELETE CASCADE);
  // ai_video_generations.story_shot_id has no FK so render history survives intact.
  if (wanted?.length) {
    const { data: wScenes } = await supabase
      .from('story_scenes').select('id').eq('episode_id', id).in('scene_number', wanted)
    const wIds = (wScenes ?? []).map(s => s.id)
    if (wIds.length === 0) return NextResponse.json({ error: 'No matching scenes to re-storyboard' }, { status: 404 })
    const inflightMsg = 'A shot in this scene is still rendering — wait for it to finish before re-storyboarding'
    const { data: inflight } = await supabase
      .from('story_shots').select('id')
      .eq('episode_id', id).in('scene_id', wIds).in('video_status', ['queued', 'rendering']).limit(1)
    if (inflight?.length) {
      return NextResponse.json({ error: inflightMsg }, { status: 409 })
    }
    // Delete is ATOMIC against the in-flight check above: exclude any shot that
    // raced into queued/rendering between the check and here (per-shot render
    // route / story-shot-queue cron), so its charged ai_video_generations row
    // (no FK on story_shot_id) is never orphaned by the row vanishing.
    const { error: delErr } = await supabase
      .from('story_shots').delete()
      .eq('episode_id', id).in('scene_id', wIds)
      .not('video_status', 'in', '(queued,rendering)')
    if (delErr) {
      console.error('[story-studio] re-storyboard clear failed:', delErr)
      return NextResponse.json({ error: 'Failed to clear the scene before re-storyboarding' }, { status: 500 })
    }
    // If a shot raced in-flight during the delete, it survived the filter — bail
    // so we don't regenerate alongside it (duplicate shots). User retries once it finishes.
    const { data: stillInflight } = await supabase
      .from('story_shots').select('id')
      .eq('episode_id', id).in('scene_id', wIds).in('video_status', ['queued', 'rendering']).limit(1)
    if (stillInflight?.length) {
      return NextResponse.json({ error: inflightMsg }, { status: 409 })
    }
  }

  const [{ data: allScenes }, { data: references }, { data: existingShots }] = await Promise.all([
    supabase.from('story_scenes')
      .select('id, scene_number, description, script_text')
      .eq('episode_id', id).order('scene_number'),
    supabase.from('story_reference_assets')
      .select('id, name, kind, status')
      .eq('project_id', project.id),
    supabase.from('story_shots')
      .select('id, scene_id, shot_number, duration_sec, image_prompt, video_prompt')
      .eq('episode_id', id),
  ])
  if (!allScenes?.length) return NextResponse.json({ error: 'Approve the script first' }, { status: 409 })

  // Re-storyboard mode → exactly the requested scenes (their shots were just
  // cleared). First-pass mode → only scenes with no shots yet, so a partially
  // failed run (or a scene added later) is retryable without disturbing the rest.
  const scenesWithShots = new Set((existingShots ?? []).map(s => s.scene_id))
  const scenes = wanted?.length
    ? allScenes.filter(s => wanted.includes(s.scene_number))
    : allScenes.filter(s => !scenesWithShots.has(s.id))
  if (scenes.length === 0) {
    return NextResponse.json({ error: 'All scenes already have storyboards' }, { status: 409 })
  }

  const refList = (references ?? []).map(r => ({ id: r.id, name: r.name, kind: r.kind }))
  const refByName = new Map(refList.map(r => [r.name.toLowerCase(), r.id]))
  const genre = project.genre as StoryGenre
  const subGenre = project.sub_genre as string | null
  const subGenreGuidance = project.sub_genre_guidance as string | null
  const visualStyle = project.visual_style as VisualStyle | null
  // generate_audio (default true) → direct the videoPrompt to author diegetic sound
  const generateAudio = (project as { generate_audio?: boolean }).generate_audio ?? true
  const { digest, beats } = beatSheet.data

  interface SceneShots {
    sceneId: string
    sceneNumber: number
    ok: boolean
    error?: string
    shots?: Array<{ shotNumber: number; vinRole: string; durationSec: number; imagePrompt: string; videoPrompt: string; referenceNames: string[]; cameraMove?: string; transition?: string; endImagePrompt?: string }>
  }

  // One-line "where we left off" summary fed into the next scene for continuity.
  const tailContext = (sceneNumber: number, shots: SceneShots['shots']): string | null => {
    const last = shots?.[shots.length - 1]
    if (!last) return null
    return `Scene ${sceneNumber} ended on — opening frame: "${last.imagePrompt.slice(0, 220)}"; motion: "${last.videoPrompt.slice(0, 160)}".`
  }

  async function generateForScene(scene: NonNullable<typeof scenes>[number], priorContext: string | null): Promise<SceneShots> {
    const beat: Beat | undefined = beats.find(b => b.beatNumber === scene.scene_number)
    if (!beat) return { sceneId: scene.id, sceneNumber: scene.scene_number, ok: false, error: 'No matching beat' }
    try {
      const { system, user: userPrompt } = buildStoryboardScenePrompts(
        genre, digest!,
        { sceneNumber: scene.scene_number, description: scene.description ?? '', scriptText: scene.script_text ?? '' },
        beat, refList, subGenre, subGenreGuidance, visualStyle, priorContext, generateAudio,
      )
      const raw = await callOpenRouter(system, userPrompt, {
        temperature: 0.7, maxTokens: 4096, timeout: 120_000, responseFormat: { type: 'json_object' },
      })
      const parsed = parseAIResponse(raw) as { shots?: Array<Record<string, unknown>> } | null
      // The keys this beat's emotion actually offered — the enforcement half of the
      // camera contract the prompt states in prose.
      const allowedMoves = allowedCameraKeys(beat.mood, beat.emotionalIntensity, beat.valence)
      // clamp small LLM overshoots instead of failing the scene (provider-valid
      // range is 4–15s; a slightly long prompt is truncated, not rejected)
      if (parsed?.shots && Array.isArray(parsed.shots)) {
        for (const shot of parsed.shots) {
          if (typeof shot.durationSec === 'number') {
            shot.durationSec = Math.round(Math.min(SHOT_DURATION_MAX, Math.max(SHOT_DURATION_MIN, shot.durationSec)))
          }
          if (typeof shot.imagePrompt === 'string') shot.imagePrompt = shot.imagePrompt.slice(0, 950)
          // round any decimal timecodes to whole seconds (clean motion list) before clamping
          if (typeof shot.videoPrompt === 'string') shot.videoPrompt = roundShotTimecodes(shot.videoPrompt).slice(0, 4900)
          if (Array.isArray(shot.referenceNames)) shot.referenceNames = shot.referenceNames.slice(0, 4)
          // Drop any camera echo this beat did not offer (see resolveEchoedCameraMove
          // for what that rejects and why). DELETE, not set-to-null: the field is
          // `.optional()`, so it must be ABSENT for the parse below to accept it — and
          // this runs BEFORE safeParse so a rejected echo can never fail the scene.
          if (shot.cameraMove !== undefined && resolveEchoedCameraMove(shot.cameraMove, allowedMoves) === null) {
            console.warn(`[story-studio] scene ${scene.scene_number}: dropped off-contract cameraMove ${JSON.stringify(shot.cameraMove)} (offered: ${allowedMoves.join(', ') || 'none'})`)
            delete shot.cameraMove
          }
        }
        parsed.shots = parsed.shots.slice(0, MAX_SHOTS_PER_SCENE)
      }
      const validated = storyboardSceneResponseSchema.safeParse(parsed)
      if (!validated.success) {
        console.error(
          `[story-studio] storyboard scene ${scene.scene_number} validation failed:`,
          JSON.stringify(validated.error.issues.slice(0, 3)),
          'raw head:', raw.slice(0, 300)
        )
        return { sceneId: scene.id, sceneNumber: scene.scene_number, ok: false, error: 'Invalid structure — retry' }
      }
      return { sceneId: scene.id, sceneNumber: scene.scene_number, ok: true, shots: validated.data.shots }
    } catch (error) {
      console.error(`[story-studio] storyboard scene ${scene.scene_number} failed:`, error)
      return { sceneId: scene.id, sceneNumber: scene.scene_number, ok: false, error: 'Generation failed — retry' }
    }
  }

  // Sequential pass over ALL scenes in order so each carries continuity context
  // from the previous one (Stage 1). Already-storyboarded scenes aren't
  // regenerated — their stored tail still seeds the next scene's context.
  const toGenerate = new Set(scenes.map(s => s.id))
  const existingByScene = new Map<string, Array<{ shot_number: number; image_prompt: string | null; video_prompt: string | null }>>()
  for (const s of existingShots ?? []) {
    const arr = existingByScene.get(s.scene_id) ?? []
    arr.push({ shot_number: s.shot_number, image_prompt: s.image_prompt, video_prompt: s.video_prompt })
    existingByScene.set(s.scene_id, arr)
  }

  const sceneResults: SceneShots[] = []
  let priorContext: string | null = null
  for (const scene of allScenes) {
    if (toGenerate.has(scene.id)) {
      const result = await generateForScene(scene, priorContext)
      sceneResults.push(result)
      if (result.ok && result.shots?.length) priorContext = tailContext(scene.scene_number, result.shots)
    } else {
      // already storyboarded — seed context from its stored last shot
      const prior = (existingByScene.get(scene.id) ?? []).sort((a, b) => a.shot_number - b.shot_number)
      const last = prior[prior.length - 1]
      if (last) priorContext = `Scene ${scene.scene_number} ended on — opening frame: "${(last.image_prompt ?? '').slice(0, 220)}"; motion: "${(last.video_prompt ?? '').slice(0, 160)}".`
    }
  }

  // Insert shots scene by scene, enforcing BOTH caps (counting existing shots):
  // shot count (≤20) and cumulative duration (≤MAX_EPISODE_SECONDS). The
  // duration cap binds the rendered output to the budget the user was shown at
  // the beat stage — beats are scaled to the budget, shots must respect it too.
  let totalShots = existingShots?.length ?? 0
  let totalSeconds = (existingShots ?? []).reduce((s, x) => s + (x.duration_sec ?? 0), 0)
  for (const result of sceneResults) {
    if (!result.ok || !result.shots) continue
    const shots: typeof result.shots = []
    for (const shot of result.shots) {
      if (totalShots >= MAX_SHOTS_PER_EPISODE) {
        result.error = `Episode shot cap (${MAX_SHOTS_PER_EPISODE}) reached — some shots dropped`
        break
      }
      if (totalSeconds + shot.durationSec > MAX_EPISODE_SECONDS) {
        result.error = `Episode duration budget (${MAX_EPISODE_SECONDS}s) reached — some shots dropped`
        break
      }
      shots.push(shot)
      totalShots += 1
      totalSeconds += shot.durationSec
    }
    if (shots.length === 0) continue

    const { data: insertedShots, error: shotError } = await supabase
      .from('story_shots')
      .insert(shots.map(s => ({
        scene_id: result.sceneId,
        episode_id: id,
        publisher_id: user.id,
        shot_number: s.shotNumber,
        vin_role: s.vinRole,
        duration_sec: s.durationSec,
        image_prompt: s.imagePrompt,
        video_prompt: s.videoPrompt,
        // the LLM's echoed camera key, already bounded to this beat's allowed set in
        // generateForScene (anything else was dropped there) — so null means "no
        // usable answer", and the motion board falls back to videoPrompt parsing.
        camera_move: s.cameraMove ?? null,
        transition: (s.transition === 'continuous' || s.transition === 'match_cut') ? s.transition : 'cut',
        end_image_prompt: s.endImagePrompt ?? null,
      })))
      .select('id, shot_number')
    if (shotError || !insertedShots) {
      console.error('[story-studio] shot insert failed:', shotError)
      result.ok = false
      result.error = 'Failed to save shots'
      continue
    }

    // shot → reference links (RLS WITH CHECK verifies ownership + same project).
    // Auto-attaches references the LLM named OR that appear in the shot prompts.
    const links = []
    for (const shot of insertedShots) {
      const spec = shots.find(s => s.shotNumber === shot.shot_number)
      if (!spec) continue
      let position = 1
      for (const refId of referencesForShot(spec, refList, refByName)) {
        links.push({ shot_id: shot.id, reference_asset_id: refId, position: position++ })
      }
    }
    if (links.length > 0) {
      const { error: linkError } = await supabase.from('story_shot_references').insert(links)
      if (linkError) console.error('[story-studio] shot reference links failed:', linkError)
    }
  }

  if (totalShots > 0 && episode.current_step === 'references') {
    await supabase.from('story_episodes').update({ current_step: 'storyboard' })
      .eq('id', id).eq('publisher_id', user.id)
  }

  // Newly-storyboarded scenes now have a defined video length (sum of shot
  // durations). Any narration voiced before this — sized to the beat estimate,
  // not real shots — no longer has a verified fit, so reset it to prompt a
  // re-voice against the real timing.
  const storyboardedSceneIds = sceneResults.filter(r => r.ok).map(r => r.sceneId)
  if (storyboardedSceneIds.length > 0) {
    // narration_status is server-managed (protect trigger) → service client
    const serviceClient = await createServiceClient()
    await serviceClient.from('story_scenes')
      .update({ narration_status: 'none' })
      .in('id', storyboardedSceneIds)
      .eq('publisher_id', user.id)
      .neq('narration_status', 'none')
  }

  const { data: allShots } = await supabase
    .from('story_shots')
    .select('id, scene_id, shot_number, vin_role, duration_sec, image_prompt, video_prompt, keyframe_url, keyframe_status, video_status, stale, error_message, transition, continuity_anchor, motion_board_url, copyright_refined, end_image_prompt, end_keyframe_url, end_keyframe_status, updated_at, story_shot_references(reference_asset_id, position)')
    .eq('episode_id', id)
    .order('shot_number')

  return NextResponse.json({
    results: sceneResults.map(r => ({ sceneNumber: r.sceneNumber, ok: r.ok, error: r.error })),
    shots: allShots ?? [],
  })
}
