import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { generateEpisodeNarration } from '@/lib/story-studio/generate-narration'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'

export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Generate voiceover narration (Qwen3-TTS). By default voices every scripted
 * scene; pass { sceneIds } to voice only a subset (e.g. just the scenes that
 * aren't voiced yet, or a single scene the user re-scripted) so we don't re-TTS
 * — and possibly re-shorten — takes that are already good.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const rawIds = Array.isArray(body?.sceneIds) ? body.sceneIds : null
  const sceneIds = rawIds?.every((s: unknown) => typeof s === 'string' && UUID_RE.test(s))
    ? (rawIds as string[])
    : null
  if (rawIds && !sceneIds) return NextResponse.json({ error: 'Invalid sceneIds' }, { status: 400 })

  // ownership: episode → project must belong to the caller (RLS-scoped read)
  const { data: ep } = await supabase
    .from('story_episodes')
    .select('id, story_projects!inner(publisher_id)')
    .eq('id', id)
    .single()
  const proj = ep && (Array.isArray(ep.story_projects) ? ep.story_projects[0] : ep.story_projects)
  if (!proj || (proj as { publisher_id?: string }).publisher_id !== user.id) {
    return NextResponse.json({ error: 'Episode not found' }, { status: 404 })
  }

  const serviceClient = await createServiceClient()

  // Serialize concurrent narration runs for this episode — a double-click or a
  // second tab would otherwise both loop every scene and double-bill DashScope
  // TTS. Row-lease (360s TTL) auto-recovers if a run is killed mid-flight.
  const lock = await withAdvisoryLock(
    serviceClient,
    hashLockKey(`story-narration:${id}`),
    () => generateEpisodeNarration(serviceClient, user.id, id, sceneIds ?? undefined),
  )
  if (!lock.acquired) {
    return NextResponse.json({ error: 'Voiceover is already generating for this episode — please wait' }, { status: 409 })
  }
  const results = lock.result
  if (results.length === 0) {
    return NextResponse.json({ error: 'No scene scripts to voice yet' }, { status: 400 })
  }
  // All scenes attempted but none succeeded → surface as an error, not a
  // misleading "Voiced 0 scenes" success.
  if (results.every(r => r.status === 'failed')) {
    return NextResponse.json({ error: 'Voiceover failed for every scene — please retry', results }, { status: 502 })
  }
  return NextResponse.json({ results })
}
