import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { BRAND_KIT_BUCKET, persistAsset } from '@/lib/ingest/mirror-images'
import { scoreUploadedBrandAsset } from '@/lib/ingest/score-brand-asset'
import { MAX_AVATAR_SIZE, ALLOWED_AVATAR_TYPES } from '@/types/brand-kit'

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

  const [assetResult, runResult, kitResult] = await Promise.all([
    client
      .from('brand_kit_assets')
      .select('id, storage_path, kind, source_url, ingest_run_id, width, height, is_usable, created_at')
      .eq('client_workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(120),
    client
      .from('brand_kit_ingest_runs')
      .select(
        'id, source_type, source_ref, status, item_count, failure_reason, image_attempted_count, image_mirrored_count, image_reused_count, image_skipped_count, image_truncated_count, created_at, updated_at',
      )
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
  if (assetResult.error || runResult.error || kitResult.error) {
    const error = assetResult.error ?? runResult.error ?? kitResult.error
    console.error('[brand-kit/assets] failed to load gallery:', error?.message)
    return NextResponse.json({ error: 'Failed to load brand assets' }, { status: 500 })
  }

  const assetRows = assetResult.data
  const runRows = runResult.data
  const kitRow = kitResult.data

  const assets = (assetRows ?? []) as Array<{
    id: string
    storage_path: string
    kind: string
    source_url: string | null
    ingest_run_id: string | null
    is_usable: boolean | null
    width: number | null
    height: number | null
  }>
  const assetIds = assets.map((asset) => asset.id)
  const { data: sourceRows } =
    assetIds.length === 0
      ? { data: [] }
      : await client
          .from('brand_kit_asset_sources')
          .select(
            'asset_id, ingest_run_id, source_post_url, source_post_key, source_timestamp, caption, slide_index, slide_count',
          )
          .in('asset_id', assetIds)
          .order('source_timestamp', { ascending: false, nullsFirst: false })
          .order('slide_index', { ascending: true })
          .limit(500)

  const sources = (sourceRows ?? []) as Array<{
    asset_id: string
    ingest_run_id: string
    source_post_url: string | null
    source_post_key: string
    source_timestamp: string | null
    caption: string | null
    slide_index: number
    slide_count: number
  }>
  const latestSourceByAsset = new Map<string, (typeof sources)[number]>()
  for (const source of sources) {
    if (!latestSourceByAsset.has(source.asset_id)) latestSourceByAsset.set(source.asset_id, source)
  }

  // Sign every path in one batch (up to 40) rather than N round-trips. `createSignedUrls` returns
  // one entry per input path; a path that fails to sign is dropped rather than shown broken.
  let signed: Array<{
    id: string
    url: string
    kind: string
    sourceUrl: string | null
    uploaded: boolean
    usable: boolean
    width: number | null
    height: number | null
    source: {
      ingestRunId: string
      postUrl: string | null
      postKey: string
      timestamp: string | null
      caption: string | null
      slideIndex: number
      slideCount: number
    } | null
  }> = []
  if (assets.length > 0) {
    const { data: signedList, error: signingError } = await client.storage
      .from(BRAND_KIT_BUCKET)
      .createSignedUrls(
        assets.map((a) => a.storage_path),
        3600,
      )
    const failedEntries = (signedList ?? []).filter((entry) => entry.error || !entry.signedUrl)
    if (signingError || failedEntries.length > 0) {
      console.error(
        '[brand-kit/assets] failed to sign gallery assets:',
        signingError?.message ?? `${failedEntries.length} object(s) could not be signed`,
      )
      return NextResponse.json({ error: 'Failed to load brand asset files' }, { status: 502 })
    }
    const urlByPath = new Map(
      (signedList ?? [])
        .filter((s) => s.signedUrl && !s.error)
        .map((s) => [s.path as string, s.signedUrl as string]),
    )
    signed = assets
      .map((a) => ({
        ...(() => {
          const source = latestSourceByAsset.get(a.id)
          return {
            source: source
              ? {
                  ingestRunId: source.ingest_run_id,
                  postUrl: source.source_post_url,
                  postKey: source.source_post_key,
                  timestamp: source.source_timestamp,
                  caption: source.caption,
                  slideIndex: source.slide_index,
                  slideCount: source.slide_count,
                }
              : null,
          }
        })(),
        id: a.id,
        url: urlByPath.get(a.storage_path) ?? '',
        kind: a.kind,
        sourceUrl: a.source_url,
        // No ingest run ⇒ a staff member uploaded this directly (vs. the Instagram/YouTube scrape).
        uploaded: a.ingest_run_id === null,
        // NULL fails OPEN (unscored/legacy = usable), exactly as loadClientImageBranding reads it.
        usable: a.is_usable !== false,
        width: a.width,
        height: a.height,
      }))
      .filter((a) => a.url)
  }

  const signedById = new Map(signed.map((asset) => [asset.id, asset]))
  const carouselGroups = new Map<
    string,
    {
      ingestRunId: string
      postUrl: string | null
      postKey: string
      timestamp: string | null
      caption: string | null
      slideCount: number
      slides: typeof signed
    }
  >()
  for (const source of sources) {
    if (source.slide_count <= 1) continue
    const asset = signedById.get(source.asset_id)
    if (!asset) continue
    const occurrenceAsset = {
      ...asset,
      // A SHA-1-deduplicated asset may occur in multiple posts at different positions. The flat
      // asset carries its latest source for compatibility; each group must carry THIS occurrence.
      source: {
        ingestRunId: source.ingest_run_id,
        postUrl: source.source_post_url,
        postKey: source.source_post_key,
        timestamp: source.source_timestamp,
        caption: source.caption,
        slideIndex: source.slide_index,
        slideCount: source.slide_count,
      },
    }
    const key = `${source.ingest_run_id}:${source.source_post_key}`
    const group = carouselGroups.get(key) ?? {
      ingestRunId: source.ingest_run_id,
      postUrl: source.source_post_url,
      postKey: source.source_post_key,
      timestamp: source.source_timestamp,
      caption: source.caption,
      slideCount: source.slide_count,
      slides: [],
    }
    group.slides.push(occurrenceAsset)
    carouselGroups.set(key, group)
  }
  const carousels = Array.from(carouselGroups.values())
    .map((group) => ({
      ...group,
      slides: group.slides.sort(
        (a, b) => (a.source?.slideIndex ?? 0) - (b.source?.slideIndex ?? 0),
      ),
    }))
    .sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? ''))

  const visualIdentity =
    (kitRow as { visual_identity?: unknown } | null)?.visual_identity ?? null

  return NextResponse.json({ assets: signed, carousels, runs: runRows ?? [], visualIdentity })
}

const EXT_BY_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

/**
 * POST /api/w/[workspaceId]/brand-kit/assets
 *
 * Direct staff upload of a brand REFERENCE image — the manual counterpart to the Instagram/YouTube
 * scrape. The uploaded image lands in `brand_kit_assets` exactly like a mirrored one (same private
 * bucket, same workspace-keyed path, same sha1 dedup), so it flows automatically into
 * `loadClientImageBranding` (Seedream reference conditioning) and the gallery. It carries
 * `ingest_run_id = NULL`, which is what marks it "uploaded" rather than "scraped".
 *
 * Auth + write model mirror the sibling avatar route: `resolveWorkspaceActor` (created_by OR is_staff)
 * then all storage/DB writes go through the returned service-role client, since `brand_kit_assets` has
 * a staff-only SELECT policy and no write policy by design.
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
    const { client } = actor // service client — authorization already done

    const formData = await request.formData()
    const file = formData.get('file') as File | null
    const requestedKind = formData.get('kind')
    const kind = requestedKind === 'logo' ? 'logo' : 'image'
    if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 })

    if (file.size > MAX_AVATAR_SIZE) {
      return NextResponse.json({ error: 'File must be under 10MB' }, { status: 400 })
    }
    if (!ALLOWED_AVATAR_TYPES.includes(file.type)) {
      return NextResponse.json({ error: 'File must be PNG, JPEG, WebP, or GIF' }, { status: 400 })
    }

    // Validate file magic bytes (Content-Type is attacker-controlled) — same check as the avatar route.
    const buffer = Buffer.from(await file.arrayBuffer())
    const isPNG = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
    const isJPEG = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
    const isGIF = buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38
    const isWebP =
      buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
      buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
    if (!isPNG && !isJPEG && !isGIF && !isWebP) {
      return NextResponse.json(
        { error: 'File content does not match a supported image format' },
        { status: 400 },
      )
    }
    const ext = EXT_BY_TYPE[file.type] || 'png'

    // Ensure the workspace has a brand kit (create-if-missing, mirroring the avatar route). A client
    // kit intentionally omits `publisher_id` — NULL is what keeps it invisible to the 15 legacy
    // `.eq('publisher_id', user.id).single()` readers (see the note in ../route.ts).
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
        console.error('[brand-kit/assets] failed to create brand kit:', kitError?.message)
        return NextResponse.json({ error: 'Failed to create brand kit' }, { status: 500 })
      }
      brandKitId = newKit.id
      await client.from('client_workspaces').update({ brand_kit_id: brandKitId }).eq('id', workspaceId)
    }
    if (!brandKitId) {
      return NextResponse.json({ error: 'Failed to prepare brand kit' }, { status: 500 })
    }

    // Content-addressed, workspace-keyed path (NEVER user-keyed — see the {userId} trap in
    // mirror-images.ts). Re-uploading the same file is one asset (sha1 dedup in persistAsset).
    const sha1 = createHash('sha1').update(buffer).digest('hex')
    const storagePath = `${workspaceId}/${brandKitId}/${sha1}.${ext}`

    const { error: uploadError } = await client.storage
      .from(BRAND_KIT_BUCKET)
      .upload(storagePath, buffer, { contentType: file.type, upsert: true })
    if (uploadError) {
      console.error('[brand-kit/assets] upload failed:', uploadError.message)
      return NextResponse.json({ error: 'Failed to upload image' }, { status: 500 })
    }

    // One write path into brand_kit_assets — reuse the scrape's persister (sha1-dup `23505` swallow +
    // the CDN-signature guard). `ingestRunId: null` + empty sourceUrl mark it as an upload.
    try {
      // A workspace has one active primary logo. Archive previous logos instead of turning them
      // into generic image references; an old publisher mark must never leak into Seedream style
      // conditioning after a replacement.
      if (kind === 'logo') {
        await client
          .from('brand_kit_assets')
          .update({ is_usable: false })
          .eq('client_workspace_id', workspaceId)
          .eq('kind', 'logo')
      }
      const persisted = await persistAsset(
        client,
        {
          brandKitId,
          clientWorkspaceId: workspaceId,
          ingestRunId: null,
          sourceUrl: '',
          kind,
          caption: null,
        },
        { storagePath, sha1, sourceUrl: '' },
      )
      // Content-addressed dedupe may resolve an asset previously uploaded as a generic image.
      // Explicitly promote that row so the carousel renderer's `kind = logo` lookup can find it.
      if (kind === 'logo') {
        await client
          .from('brand_kit_assets')
          .update({ kind: 'logo', is_usable: true })
          .eq('id', persisted.id)
      }
    } catch (persistError) {
      console.error('[brand-kit/assets] persist failed:', (persistError as Error).message)
      const { error: cleanupError } = await client.storage
        .from(BRAND_KIT_BUCKET)
        .remove([storagePath])
      if (cleanupError) {
        console.error(
          '[brand-kit/assets] failed to roll back uploaded object:',
          cleanupError.message,
        )
      }
      return NextResponse.json({ error: 'Failed to save image' }, { status: 500 })
    }

    // #345: score this reference for text density (best-effort) so a text-heavy upload is kept out
    // of Seedream conditioning. Resolved by content address (brand kit + sha1) since persist has no
    // return. Never blocks the upload — an unscored asset fails open (still usable).
    if (kind === 'image') await scoreUploadedBrandAsset(client, { brandKitId, sha1 })

    return NextResponse.json({ success: true, kind })
  } catch (error) {
    console.error('Error in POST /api/w/[workspaceId]/brand-kit/assets:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * DELETE /api/w/[workspaceId]/brand-kit/assets
 *
 * Prune one brand reference (plan 2026-07-22-004, U6/R16). Deletes the `brand_kit_assets` row
 * AND its object. Deletion changes FUTURE generations only — already-rendered content holds its
 * own composed image URLs in `content_outputs`, which nothing here touches (AE4).
 *
 * Scoped twice, on purpose: the actor gate (created_by OR is_staff) authorizes the caller, and
 * the row match is `eq client_workspace_id` — a row id from ANOTHER workspace 404s rather than
 * deleting across the tenant boundary.
 */
export async function DELETE(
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
    const { client } = actor

    const body = await request.json().catch(() => ({}))
    const id = typeof body?.id === 'string' ? body.id : ''
    if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })

    // Read the row FIRST, scoped to this workspace — the storage path comes from the row, never
    // from the request, so a crafted body can't name an arbitrary object to delete.
    const { data: asset } = await client
      .from('brand_kit_assets')
      .select('id, storage_path')
      .eq('id', id)
      .eq('client_workspace_id', workspaceId)
      .maybeSingle()
    if (!asset) {
      return NextResponse.json({ error: 'Reference not found' }, { status: 404 })
    }

    const { error: deleteError } = await client
      .from('brand_kit_assets')
      .delete()
      .eq('id', id)
      .eq('client_workspace_id', workspaceId)
    if (deleteError) {
      console.error('[brand-kit/assets] delete failed:', deleteError.message)
      return NextResponse.json({ error: 'Failed to delete the reference' }, { status: 500 })
    }

    // The row is gone (the tile + the selection are already safe). An object-delete failure
    // orphans an invisible file — log it, don't fail the request over it.
    const { error: storageError } = await client.storage
      .from(BRAND_KIT_BUCKET)
      .remove([(asset as { storage_path: string }).storage_path])
    if (storageError) {
      console.error('[brand-kit/assets] object remove failed (row already deleted):', storageError.message)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error in DELETE /api/w/[workspaceId]/brand-kit/assets:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * PATCH /api/w/[workspaceId]/brand-kit/assets
 *
 * Toggle whether a reference is USABLE for generation (plan 2026-07-22-004, U6/R17) — the
 * soft alternative to deletion: `is_usable = false` excludes it from `loadClientImageBranding`'s
 * ranked selection while keeping the asset. Same double scoping as DELETE.
 */
export async function PATCH(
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
    const { client } = actor

    const body = await request.json().catch(() => ({}))
    if (Array.isArray(body?.style_reference_asset_ids)) {
      const requestedIds: string[] = Array.from(
        new Set<string>(
          body.style_reference_asset_ids.filter(
            (id: unknown): id is string => typeof id === 'string',
          ),
        ),
      )
      // Older callers only sent IDs. Preserve that contract as a complete reference whose
      // declared count equals the stored count; Brand Sources now supplies real completeness so a
      // partial ingest cannot masquerade as an exact position-by-position reference.
      const sourceSlideCount = body?.style_reference_slide_count == null
        ? requestedIds.length
        : Number(body.style_reference_slide_count)
      const referenceComplete = typeof body?.style_reference_complete === 'boolean'
        ? body.style_reference_complete
        : sourceSlideCount === requestedIds.length
      const referenceKind = body?.style_reference_kind == null
        ? requestedIds.length === 1 && sourceSlideCount === 1
          ? 'single_image_seed'
          : referenceComplete === false
            ? 'partial_carousel'
            : 'complete_carousel'
        : body.style_reference_kind
      const referenceAssignments: Array<{
        asset_id: string
        slide_class: 'cover' | 'content' | 'closing'
      }> = Array.isArray(body?.style_reference_assignments)
        ? body.style_reference_assignments.flatMap((value: unknown) => {
            if (!value || typeof value !== 'object') return []
            const assignment = value as Record<string, unknown>
            return typeof assignment.asset_id === 'string'
              && ['cover', 'content', 'closing'].includes(String(assignment.slide_class))
              ? [{
                  asset_id: assignment.asset_id,
                  slide_class: assignment.slide_class as 'cover' | 'content' | 'closing',
                }]
              : []
          })
        : []
      const uniqueAssignmentAssets = new Set(referenceAssignments.map((item) => item.asset_id))
      const uniqueAssignmentClasses = new Set(referenceAssignments.map((item) => item.slide_class))
      const assignmentsMatchSelection = referenceAssignments.length === requestedIds.length
        && uniqueAssignmentAssets.size === referenceAssignments.length
        && uniqueAssignmentClasses.size === referenceAssignments.length
        && requestedIds.every((id) => uniqueAssignmentAssets.has(id))
      const referenceKindMatchesSelection = referenceKind === 'single_image_seed'
        ? requestedIds.length === 1 && sourceSlideCount === 1
        : referenceKind === 'multi_seed_set'
          ? requestedIds.length <= 3
            && sourceSlideCount === 3
            && referenceComplete === (requestedIds.length === 3)
            && assignmentsMatchSelection
        : referenceKind === 'partial_carousel'
          ? referenceComplete === false
          : referenceKind === 'complete_carousel'
            ? referenceComplete === true
            : false
      if (
        requestedIds.length === 0 ||
        requestedIds.length > 20 ||
        requestedIds.some(
          (id) =>
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
              id,
            ),
        )
      ) {
        return NextResponse.json(
          { error: '1-20 valid style reference asset IDs are required' },
          { status: 400 },
        )
      }
      if (
        !Number.isInteger(sourceSlideCount)
        || sourceSlideCount < requestedIds.length
        || sourceSlideCount > 100
        || typeof referenceComplete !== 'boolean'
        || !referenceKindMatchesSelection
      ) {
        return NextResponse.json(
          { error: 'A valid reference kind, source slide count, and completeness flag are required' },
          { status: 400 },
        )
      }

      const { data: ownedAssets, error: assetError } = await client
        .from('brand_kit_assets')
        .select('id')
        .eq('client_workspace_id', workspaceId)
        .eq('kind', 'image')
        .in('id', requestedIds)
      if (assetError) {
        return NextResponse.json({ error: 'Failed to validate style references' }, { status: 500 })
      }
      if ((ownedAssets ?? []).length !== requestedIds.length) {
        return NextResponse.json(
          { error: 'One or more style references were not found' },
          { status: 404 },
        )
      }

      const { data: kit, error: kitError } = await client
        .from('brand_kits')
        .select('id, visual_identity')
        .eq('client_workspace_id', workspaceId)
        .maybeSingle()
      if (kitError || !kit) {
        return NextResponse.json({ error: 'Brand kit not found' }, { status: 404 })
      }
      const currentIdentity =
        (kit as { visual_identity?: Record<string, unknown> | null }).visual_identity ?? {}
      // A profile describes ONE selected carousel. Never carry its geometry across a new selection;
      // the next render will analyze and cache the newly selected references.
      const {
        carousel_style_profile: _staleProfile,
        style_reference_assignments: _staleAssignments,
        ...identityWithoutProfile
      } = currentIdentity
      const { error: updateError } = await client
        .from('brand_kits')
        .update({
          visual_identity: {
            ...identityWithoutProfile,
            style_reference_asset_ids: requestedIds,
            style_reference_slide_count: sourceSlideCount,
            style_reference_complete: referenceComplete,
            style_reference_kind: referenceKind,
            ...(referenceKind === 'multi_seed_set'
              ? { style_reference_assignments: referenceAssignments }
              : {}),
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', (kit as { id: string }).id)
      if (updateError) {
        return NextResponse.json({ error: 'Failed to save style references' }, { status: 500 })
      }
      return NextResponse.json({
        success: true,
        style_reference_asset_ids: requestedIds,
        style_reference_slide_count: sourceSlideCount,
        style_reference_complete: referenceComplete,
        style_reference_kind: referenceKind,
        ...(referenceKind === 'multi_seed_set'
          ? { style_reference_assignments: referenceAssignments }
          : {}),
      })
    }

    const id = typeof body?.id === 'string' ? body.id : ''
    const usable = body?.is_usable
    if (!id || typeof usable !== 'boolean') {
      return NextResponse.json({ error: 'id and a boolean is_usable are required' }, { status: 400 })
    }

    const { data: updated, error: updateError } = await client
      .from('brand_kit_assets')
      .update({ is_usable: usable })
      .eq('id', id)
      .eq('client_workspace_id', workspaceId)
      .select('id')
    if (updateError) {
      console.error('[brand-kit/assets] usable-toggle failed:', updateError.message)
      return NextResponse.json({ error: 'Failed to update the reference' }, { status: 500 })
    }
    if (!updated || (updated as unknown[]).length === 0) {
      return NextResponse.json({ error: 'Reference not found' }, { status: 404 })
    }

    return NextResponse.json({ success: true, is_usable: usable })
  } catch (error) {
    console.error('Error in PATCH /api/w/[workspaceId]/brand-kit/assets:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
