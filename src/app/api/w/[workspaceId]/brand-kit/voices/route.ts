import { NextResponse } from 'next/server'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { RESOLVABLE_VOICE_PROVIDERS } from '@/lib/brand/brand-identity'
import { resolveVideoConfig } from '@/lib/brand/video-config'
import { cloneOwner } from '@/lib/brand/clone-owner'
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
 * ─── Which stock catalogue, and why ───
 *
 * There are two. `video_voices` is the four-row ElevenLabs list the video pipeline was built on,
 * and only ONE of its four rows has a sample anyone can play. `voice_samples` is the studio
 * catalogue: 39 usable voices (October 2026), every one with a stored preview. A voice you cannot hear before
 * choosing is not really a choice, so this serves `voice_samples`.
 *
 * ILMU rows are excluded. `getProvider` and `getProviderName` both throw for an ILMU config — on
 * purpose, so ILMU audio cannot be silently filed as DashScope — which means offering one would be
 * offering a voice that fails at generation time.
 *
 * ─── What is never returned ───
 *
 * No provider identifiers. `mapStudioClonedVoice` is the same mapper the consumer studio uses and
 * it drops `dashscope_voice_id` and the model; the stock list carries a SLUG, never the underlying
 * `voice_id` (the voice-id security rule this codebase holds everywhere). Clone previews are
 * signed URLs with a short life, not bucket paths; stock previews are already-public sample URLs.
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
    // The studio catalogue. It has no per-user rows, so every row is a system voice; only the
    // providers a brand voice can be stored as are listed (ENG-1642: DashScope and ILMU — the
    // same closed set the write gate admits).
    service
      .from('voice_samples')
      .select('slug, voice_label, description, gender, provider, public_url')
      .in('provider', [...RESOLVABLE_VOICE_PROVIDERS])
      .order('provider', { ascending: true })
      .order('voice_label', { ascending: true }),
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

  // Disjoint by construction — one query matches this workspace, the other matches no workspace —
  // so a concat is the whole story and a dedupe would never reject anything.
  const rows: CloneRow[] = [
    ...((workspaceClones ?? []) as unknown as CloneRow[]),
    ...((ownClones ?? []) as unknown as CloneRow[]),
  ]
  // ENG-1332 — the voice this brand uses is always listed, even when it is another staffer's own
  // clone (neither query above returns that one), so the screen can name and play what is in use.
  const linkedId = kit?.cloned_voice_id ?? null
  if (linkedId && !rows.some((row) => row.id === linkedId)) {
    const { data: linked } = await service.from('cloned_voices').select(CLONE_COLUMNS).eq('id', linkedId).maybeSingle()
    if (linked) rows.push(linked as unknown as CloneRow)
  }

  // One batched signing pass per bucket, as the consumer page does — never one round trip per row.
  const urlByCoordinate = await signSamples(service, rows)
  const clones = rows.map((row) => ({
    ...mapStudioClonedVoice(
      row as unknown as StudioClonedVoiceServerRow,
      row.ref_audio_path && row.ref_audio_bucket
        ? urlByCoordinate.get(`${row.ref_audio_bucket}:${row.ref_audio_path}`) ?? null
        : null,
    ),
    // ENG-1332 — whose voice this is. The screen used to list a staffer's personal clones under
    // "This client's own voice"; now it says which are the client's and which are yours.
    belongsTo: cloneOwner(row, workspaceId, user.id),
  }))

  const videoConfig = resolveVideoConfig(kit?.video_config)
  const clonedVoiceId = kit?.cloned_voice_id ?? null

  return NextResponse.json({
    // Which of the two shapes is in force. Exactly one can be set (the brand-kit write enforces
    // it), so the screen never has to explain a precedence rule.
    brandVoice: clonedVoiceId
      ? { kind: 'clone' as const, id: clonedVoiceId }
      : videoConfig.voiceSlug
        // The source travels with the slug: the screen has to send back the catalogue it came
        // from, and a voice stored before the catalogue was recorded is a `video_voices` one that
        // this list will not contain — the screen says so rather than showing nothing selected.
        ? { kind: 'stock' as const, slug: videoConfig.voiceSlug, source: videoConfig.voiceSource }
        : null,
    // The current video settings, for display. NOT for echoing back on a voice change: since
    // ENG-481 the voice moves only through `narration_voice`, and the write keeps every other
    // field as stored. A client that re-posts this blob to change a voice is the bug this
    // endpoint's own screen was rewritten to stop.
    videoConfig,
    clones,
    stockVoices: (stockRows ?? []) as Array<{
      slug: string
      voice_label: string
      description: string
      gender: string
      provider: string
      public_url: string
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
