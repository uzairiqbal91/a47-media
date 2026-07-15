import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'

export const maxDuration = 30

/**
 * GET /api/w/[workspaceId]/brand-kit/assets
 *
 * The mirrored brand imagery for a client, plus the status of recent scrapes. This is the display
 * surface the ingestion pipeline never had — `brand_kit_assets` was written by the Apify mirror and
 * read by nothing.
 *
 * ─── Why signed URLs ───
 *
 * The `brand-kit-assets` bucket is PRIVATE (a client's unreleased material), with zero
 * storage.objects policies by design — every reader is server-side. So the browser cannot fetch a
 * stored path directly; we mint a short-lived signed URL per asset from the service client, which
 * bypasses storage RLS. The tenant check is `resolveWorkspaceActor` above, in one place, exactly as
 * the bucket's own migration note prescribes ("a staff-facing gallery gets signed URLs from a route
 * that has already run resolveWorkspaceActor").
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const { client } = actor // service client — authorization already done

  const [{ data: assetRows }, { data: runRows }, { data: kitRow }] = await Promise.all([
    client
      .from('brand_kit_assets')
      .select('id, storage_path, kind, source_url, width, height, created_at')
      .eq('client_workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(40),
    client
      .from('brand_kit_ingest_runs')
      .select('id, source_type, source_ref, status, item_count, failure_reason, created_at')
      .eq('client_workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(10),
    // The visual identity read from the scrape (Stage 2b) — what the agent learns of the client's
    // look. Null until a scrape has been read.
    client
      .from('brand_kits')
      .select('visual_identity')
      .eq('client_workspace_id', workspaceId)
      .maybeSingle(),
  ])

  const assets = (assetRows ?? []) as Array<{
    id: string
    storage_path: string
    kind: string
    source_url: string | null
    width: number | null
    height: number | null
  }>

  // Sign every path in one batch (up to 40) rather than N round-trips. `createSignedUrls` returns
  // one entry per input path; a path that fails to sign is dropped rather than shown broken.
  let signed: Array<{
    id: string
    url: string
    kind: string
    sourceUrl: string | null
    width: number | null
    height: number | null
  }> = []
  if (assets.length > 0) {
    const { data: signedList } = await client.storage
      .from(BRAND_KIT_BUCKET)
      .createSignedUrls(
        assets.map((a) => a.storage_path),
        3600,
      )
    const urlByPath = new Map(
      (signedList ?? [])
        .filter((s) => s.signedUrl && !s.error)
        .map((s) => [s.path as string, s.signedUrl as string]),
    )
    signed = assets
      .map((a) => ({
        id: a.id,
        url: urlByPath.get(a.storage_path) ?? '',
        kind: a.kind,
        sourceUrl: a.source_url,
        width: a.width,
        height: a.height,
      }))
      .filter((a) => a.url)
  }

  const visualIdentity =
    (kitRow as { visual_identity?: unknown } | null)?.visual_identity ?? null

  return NextResponse.json({ assets: signed, runs: runRows ?? [], visualIdentity })
}
