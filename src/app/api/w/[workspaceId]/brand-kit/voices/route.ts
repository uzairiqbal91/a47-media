import { NextResponse } from 'next/server'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { resolveVideoConfig } from '@/lib/brand/video-config'
import {
  mapStudioClonedVoice,
  type StudioClonedVoiceServerRow,
} from '@/lib/ai/voice-clones'
import {
  LEGACY_VOICE_CLONE_BUCKET,
  PRIVATE_VOICE_CLONE_BUCKET,
} from '@/lib/ai/voice-clone-storage'

/**
 * GET /api/w/[workspaceId]/brand-kit/voices — everything the Sound screen needs to answer
 * "who reads this client's work?"
 *
 * ─── Why a workspace-scoped route rather than reusing /api/voices ───
 *
 * `/api/voices` is publisher-personal: it answers "my clones". The Sound screen asks a different
 * question — "this CLIENT's voices" — which spans clones the workspace owns regardless of which
 * staff member recorded them (ENG-481 PR 2), plus the stock catalogue, plus which of them is
 * currently the brand voice. Bolting a workspace filter onto the consumer route would put
 * workspace authorization in the one route tree that has never needed it.
 *
 * ─── What is never returned ───
 *
 * No provider identifiers. `mapStudioClonedVoice` is the same mapper the consumer studio uses and
 * it drops `dashscope_voice_id` and the model; the stock list carries a SLUG, never the
 * `elevenlabs_voice_id` (the voice-id security rule this codebase holds everywhere). Previews are
 * signed URLs with a short life, not bucket paths.
 */

export const dynamic = 'force-dynamic'

const SIGNED_URL_TTL_SECONDS = 3600

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(_request: Request, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const service = await createServiceClient()

  const [{ data: wsRow }, { data: stockRows }] = await Promise.all([
    service.from('client_workspaces').select('brand_kit_id').eq('id', workspaceId).maybeSingle(),
    // The catalogue every workspace may use: system voices only. A voice someone registered
    // privately is theirs, and this is a client-facing screen.
    service
      .from('video_voices')
      .select('slug, name, sample_url, is_default')
      .eq('status', 'active')
      .is('created_by', null)
      .order('is_default', { ascending: false })
      .order('name', { ascending: true }),
  ])

  const kitId = (wsRow as { brand_kit_id?: string | null } | null)?.brand_kit_id ?? null
  const { data: kitRow } = kitId
    ? await service.from('brand_kits').select('cloned_voice_id, video_config').eq('id', kitId).maybeSingle()
    : { data: null }
  const kit = kitRow as { cloned_voice_id?: string | null; video_config?: unknown } | null

  // The workspace's own clones, plus any this actor made — the second arm keeps a clone recorded
  // moments ago on the consumer page linkable here, which is how a staffer with an existing voice
  // adopts it for a client.
  const [{ data: workspaceClones }, { data: ownClones }] = await Promise.all([
    service
      .from('cloned_voices')
      .select(CLONE_COLUMNS)
      .eq('client_workspace_id', workspaceId)
      .order('created_at', { ascending: false }),
    service
      .from('cloned_voices')
      .select(CLONE_COLUMNS)
      .eq('publisher_id', user.id)
      .is('client_workspace_id', null)
      .order('created_at', { ascending: false })
      .limit(20),
  ])

  const rows = dedupeById([
    ...((workspaceClones ?? []) as unknown as CloneRow[]),
    ...((ownClones ?? []) as unknown as CloneRow[]),
  ])

  // One batched signing pass per bucket, as the consumer page does — never one round trip per row.
  const urlByCoordinate = await signSamples(service, rows)
  const clones = rows.map((row) =>
    mapStudioClonedVoice(
      row as unknown as StudioClonedVoiceServerRow,
      row.ref_audio_path && row.ref_audio_bucket
        ? urlByCoordinate.get(`${row.ref_audio_bucket}:${row.ref_audio_path}`) ?? null
        : null,
    ),
  )

  const videoConfig = resolveVideoConfig(kit?.video_config)
  const clonedVoiceId = kit?.cloned_voice_id ?? null

  return NextResponse.json({
    // Which of the two shapes is in force. Exactly one can be set (the brand-kit write enforces
    // it), so the screen never has to explain a precedence rule.
    brandVoice: clonedVoiceId
      ? { kind: 'clone' as const, id: clonedVoiceId }
      : videoConfig.voiceSlug
        ? { kind: 'stock' as const, slug: videoConfig.voiceSlug }
        : null,
    // The whole video config, because the brand-kit write REPLACES `video_config` wholesale: a
    // client choosing a stock voice must send the aspect ratio and visual style back with it or
    // silently reset them.
    videoConfig,
    clones,
    stockVoices: (stockRows ?? []) as Array<{
      slug: string
      name: string
      sample_url: string | null
      is_default: boolean
    }>,
  })
}

const CLONE_COLUMNS = [
  'id',
  'publisher_id',
  'client_workspace_id',
  'name',
  'status',
  'ref_audio_path',
  'ref_audio_bucket',
  'sample_duration_seconds',
  'credits_charged',
  'credits_refunded',
  'error_code',
  'created_at',
  'provider_adapter',
].join(', ')

interface CloneRow extends StudioClonedVoiceServerRow {
  publisher_id: string
  client_workspace_id: string | null
  ref_audio_path: string | null
  ref_audio_bucket: string | null
}

/** A clone can match both queries; the workspace's copy is listed first and wins. */
function dedupeById(rows: CloneRow[]): CloneRow[] {
  const seen = new Set<string>()
  return rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)))
}

/**
 * Sign each clone's recorded sample so the screen can play the voice back.
 *
 * Grouped by bucket because clones predating the private bucket still live in the legacy one, and
 * a path is only meaningful with its bucket. A signing failure yields no URL — the row still
 * renders, just without a preview, which beats hiding a voice the client is using.
 */
async function signSamples(
  service: Awaited<ReturnType<typeof createServiceClient>>,
  rows: CloneRow[],
): Promise<Map<string, string>> {
  const byBucket = new Map<string, string[]>()
  for (const row of rows) {
    const bucket = row.ref_audio_bucket
    const path = row.ref_audio_path
    if (!path) continue
    if (bucket !== PRIVATE_VOICE_CLONE_BUCKET && bucket !== LEGACY_VOICE_CLONE_BUCKET) continue
    byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), path])
  }

  const urlByCoordinate = new Map<string, string>()
  await Promise.all(
    [...byBucket].map(async ([bucket, paths]) => {
      try {
        const signed = await service.storage.from(bucket).createSignedUrls(paths, SIGNED_URL_TTL_SECONDS)
        if (signed.error) return
        for (const item of signed.data ?? []) {
          if (item.path && item.signedUrl) urlByCoordinate.set(`${bucket}:${item.path}`, item.signedUrl)
        }
      } catch {
        /* a preview is a convenience; the voice list is the point */
      }
    }),
  )
  return urlByCoordinate
}
