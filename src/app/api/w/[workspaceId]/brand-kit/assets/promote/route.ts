import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import {
  resolveWorkspaceReference,
  TRANSIENT_ATTACHMENT_BUCKET,
} from '@/lib/workspace/workspace-references'
import { BRAND_KIT_BUCKET, persistAsset } from '@/lib/ingest/mirror-images'
import { scoreUploadedBrandAsset } from '@/lib/ingest/score-brand-asset'
import { brandPictureScoreAllowed } from '@/lib/ai/enhance-rate-limit'
import { isUnsavedStylePreview, removeUnusedPicture, STYLE_PREVIEW_REPLY } from '@/lib/brand/workspace-look'

export const maxDuration = 30

/**
 * POST /api/w/[workspaceId]/brand-kit/assets/promote
 *
 * Promote a transient chat attachment into the durable brand kit (plan 2026-07-22-004, U5/R13).
 * The attachment is copied server-side from `agent-chat-attachments` into `brand-kit-assets`
 * (workspace-keyed, content-addressed by sha1) and persisted as an UPLOAD-tier `brand_kit_assets`
 * row (`ingest_run_id = NULL`) — so it immediately participates in the no-attachment brand
 * selection (`loadClientImageBranding` prefers uploads), while the transient original expires on
 * the cleanup cron's own schedule.
 *
 * Dedupe is on the content hash (sha1 per kit, the same uniqueness the scrape mirror uses):
 * promoting the same image twice surfaces "already in the brand kit", never a duplicate row.
 *
 * Guard order is KTD3: `resolveWorkspaceActor` first, then the workspace reference guard — and
 * the source must be THIS workspace's TRANSIENT bucket (promoting a brand-kit object into the
 * brand kit is meaningless; anything else is not ours to promote).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await params
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const actor = await resolveWorkspaceActor(workspaceId, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    
    // External Mission Control users are blocked. Regular creators and staff can.
    {
      const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
      if (capabilityDenial) return capabilityDenial
    }
    
    const { client } = actor // service client — authorization already done

    const body = await request.json().catch(() => ({}))
    const checked = resolveWorkspaceReference(
      typeof body?.path === 'string' ? body.path : '',
      workspaceId,
    )
    if (!checked.ok || checked.ref.bucket !== TRANSIENT_ATTACHMENT_BUCKET) {
      return NextResponse.json(
        { error: 'That attachment is not one of this workspace’s chat uploads.' },
        { status: 400 },
      )
    }
    const sourcePath = checked.ref.path

    // Read the transient object. It may have expired (cleanup cron) between the chat turn and
    // the click — that is a clean 404, not a 500.
    const { data: blob, error: downloadError } = await client.storage
      .from(TRANSIENT_ATTACHMENT_BUCKET)
      .download(sourcePath)
    if (downloadError || !blob) {
      return NextResponse.json(
        { error: 'That attachment has expired — attach it again and promote it in the same session.' },
        { status: 404 },
      )
    }
    const buffer = Buffer.from(await blob.arrayBuffer())
    if (buffer.byteLength === 0) {
      return NextResponse.json({ error: 'That attachment is empty.' }, { status: 400 })
    }
    const sha1 = createHash('sha1').update(buffer).digest('hex')
    const ext = sourcePath.split('.').pop() || 'png'
    const contentType = blob.type || `image/${ext === 'jpg' ? 'jpeg' : ext}`

    // Ensure the workspace has a brand kit (create-if-missing, mirroring the direct-upload route).
    const { data: workspace } = await client
      .from('client_workspaces')
      .select('brand_kit_id')
      .eq('id', workspaceId)
      .single()

    let brandKitId = workspace?.brand_kit_id as string | null | undefined
    if (!brandKitId) {
      const { data: newKit, error: kitError } = await client
        .from('brand_kits')
        .insert({ client_workspace_id: workspaceId })
        .select('id')
        .single()
      if (kitError || !newKit) {
        // A concurrent promote/upload may have created the kit first — brand_kits has a unique
        // client_workspace_id, so the losing insert 23505s. Recover the existing row instead of
        // 500-ing one of two legitimate parallel requests (each attachment has its own Promote).
        const { data: existingKit } = await client
          .from('brand_kits')
          .select('id')
          .eq('client_workspace_id', workspaceId)
          .maybeSingle()
        if (!existingKit) {
          console.error('[brand-kit/promote] failed to create brand kit:', kitError?.message)
          return NextResponse.json({ error: 'Failed to create brand kit' }, { status: 500 })
        }
        brandKitId = existingKit.id
      } else {
        brandKitId = newKit.id
      }
      await client.from('client_workspaces').update({ brand_kit_id: brandKitId }).eq('id', workspaceId)
    }
    if (!brandKitId) {
      return NextResponse.json({ error: 'Failed to prepare brand kit' }, { status: 500 })
    }

    // Content-hash dedupe: the same image is one asset per kit (the scrape mirror's rule).
    const { data: existing } = await client
      .from('brand_kit_assets')
      .select('id, kind, ingest_run_id, storage_path')
      .eq('brand_kit_id', brandKitId)
      .eq('sha1', sha1)
      .maybeSingle()
    if (existing) {
      // ENG-2419 — a style round's painted slide in no set: not a brand photo, and it may go after 30
      // days unsaved. The person is told so instead of "already in the brand kit".
      if (await isUnsavedStylePreview(client, existing as { id: string; kind: string; ingest_run_id: string | null; storage_path: string | null })) {
        return NextResponse.json({ success: true, alreadyInBrandKit: true, stylePreview: true, message: STYLE_PREVIEW_REPLY })
      }
      return NextResponse.json({ success: true, alreadyInBrandKit: true })
    }

    const storagePath = `${workspaceId}/${brandKitId}/${sha1}.${ext}`
    const { error: uploadError } = await client.storage
      .from(BRAND_KIT_BUCKET)
      .upload(storagePath, buffer, { contentType, upsert: true })
    if (uploadError) {
      console.error('[brand-kit/promote] upload failed:', uploadError.message)
      return NextResponse.json({ error: 'Failed to save to the brand kit' }, { status: 500 })
    }

    let persisted: Awaited<ReturnType<typeof persistAsset>>
    try {
      persisted = await persistAsset(
        client,
        {
          brandKitId,
          clientWorkspaceId: workspaceId,
          ingestRunId: null, // upload tier — the curated population the brand selection prefers
          sourceUrl: '',
          kind: 'image',
          caption: null,
        },
        { storagePath, sha1, sourceUrl: '' },
      )
    } catch (persistError) {
      console.error('[brand-kit/promote] persist failed:', (persistError as Error).message)
      return NextResponse.json({ error: 'Failed to save to the brand kit' }, { status: 500 })
    }

    // The same bytes were saved between the read above and this insert: answer as for that row
    // (ENG-2419 review), and the file stored here goes unless a row uses it.
    if (persisted.reused) {
      const { data: row } = await client.from('brand_kit_assets').select('id, kind, ingest_run_id, storage_path').eq('id', persisted.id).maybeSingle()
      const found = row as { id: string; kind: string; ingest_run_id: string | null; storage_path: string | null } | null
      // removeUnusedPicture never removes a file a row uses, so an unread row is safe too.
      if (!found || found.storage_path !== storagePath) await removeUnusedPicture(client, storagePath)
      const preview = found ? await isUnsavedStylePreview(client, found) : false
      return NextResponse.json(preview
        ? { success: true, alreadyInBrandKit: true, stylePreview: true, message: STYLE_PREVIEW_REPLY }
        : { success: true, alreadyInBrandKit: true })
    }

    // #345: score for text density (best-effort) so a text-heavy promote is kept out of Seedream
    // conditioning. Fails open, never blocks. ENG-2502: capped per person; over the cap the
    // background pass scores it later.
    if (await brandPictureScoreAllowed(user.id)) await scoreUploadedBrandAsset(client, { brandKitId, sha1 })

    return NextResponse.json({ success: true, alreadyInBrandKit: false })
  } catch (error) {
    console.error('Error in POST /api/w/[workspaceId]/brand-kit/assets/promote:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
