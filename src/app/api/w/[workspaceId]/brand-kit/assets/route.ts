import { NextRequest, NextResponse, after } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { BRAND_KIT_BUCKET, persistAsset } from '@/lib/ingest/mirror-images'
import {
  ensureWorkspaceBrandKitId,
  ReferenceImageSaveError,
  removeUnusedPicture,
  saveWorkspaceLogo,
  saveWorkspaceReferenceImage,
  storeBrandPicture,
  STYLE_PREVIEW_REPLY,
} from '@/lib/brand/workspace-look'
import { sniffRasterImage } from '@/lib/agent/chat-attachments'
import { isStyleSetStoragePath, STYLE_SET_STORAGE_LIKE } from '@/lib/content/carousel-style-reference-clean'
import { dropStyleReferences, restoreVisualIdentity, roleLabel, StyleReferenceConflictError } from '@/lib/ingest/style-reference-roles'
import {
  appendReferenceSetItem,
  restoreSwitchedOffPictures,
  isUuid,
  loadOneOffOnlyAssetIds,
  loadReferenceSet,
  loadReferenceSets,
  ReferenceSetError,
  selectReferenceSetAsStyle,
} from '@/lib/brand/reference-sets'
import { MAX_AVATAR_SIZE, ALLOWED_AVATAR_TYPES } from '@/types/brand-kit'

/**
 * ENG-710 — a bulk removal answers as soon as the ROWS are gone and deletes the storage objects
 * after the response (`after()`); this is the budget for that trailing work. A 60-picture source
 * took under 5 s to remove on a good day and hit the old 30 s ceiling on a slow one — with the
 * function dying between the storage step and the run-row delete, so the screen still listed the
 * source. Whatever the trailing delete leaves behind, the orphan sweep in `ingest-reconcile`
 * picks up within ten minutes.
 */
export const maxDuration = 60

/** Rows come back in pages of this many; PostgREST's own cap is 1,000, so a page never silently truncates. */
const ROW_PAGE = 1000
/**
 * ENG-772 — the most pictures one gallery response carries. Past it the response says so
 * (`truncated: true`) instead of quietly showing a page as if it were the whole workspace. Fifty
 * Instagram reads' worth; the largest workspace on 2026-09-21 held 477.
 */
const MAX_GALLERY_ASSETS = 3000
/** The status feed at the top of the screen: the newest runs, whatever their state. */
const RECENT_RUNS_SHOWN = 10

type RunRow = {
  id: string
  source_type: string
  source_ref: string
  status: string
  item_count: number | null
  failure_reason: string | null
  image_attempted_count: number | null
  image_mirrored_count: number | null
  image_reused_count: number | null
  image_skipped_count: number | null
  image_truncated_count: number | null
  created_at: string
  updated_at?: string
}
type AssetRow = {
  id: string
  storage_path: string
  kind: string
  source_url: string | null
  ingest_run_id: string | null
  is_usable: boolean | null
  width: number | null
  height: number | null
  created_at?: string | null
}
type OccurrenceRow = {
  asset_id: string
  ingest_run_id: string
  source_post_url: string | null
  source_post_key: string
  source_timestamp: string | null
  caption: string | null
  slide_index: number
  slide_count: number
}

/**
 * Every row a query names, `ROW_PAGE` at a time, up to `ceiling` — or an error, never a short set
 * passed off as complete. `truncated` means the ceiling was reached with the last page still full:
 * there may be more. Offset pages, not keyset: a row landing mid-read (a scrape in progress) can
 * shift a window by one, and on a display surface the next poll heals that; the orphan sweep,
 * which deletes, pages by key for exactly that reason.
 */
async function readAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  ceiling: number,
): Promise<{ rows: T[]; truncated: boolean } | { error: string }> {
  const rows: T[] = []
  for (let from = 0; from < ceiling; from += ROW_PAGE) {
    const to = Math.min(from + ROW_PAGE, ceiling) - 1
    const { data, error } = await page(from, to)
    if (error) return { error: error.message }
    const batch = data ?? []
    rows.push(...batch)
    if (batch.length < to - from + 1) return { rows, truncated: false }
  }
  return { rows, truncated: true }
}

const ASSET_COLUMNS = 'id, storage_path, kind, source_url, ingest_run_id, width, height, is_usable, created_at'

/**
 * The gallery's pictures, newest first: every picture that is not a style round's painted slide (a painted slide
 * made the logo included), the painted slides a saved set shows, and those the style selection names. ENG-2417 — a round's unused previews (the letters nobody saved) are never read, so
 * they never take the gallery's room (`MAX_GALLERY_ASSETS`) from the brand's real pictures.
 */
async function readGalleryAssets(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ rows: AssetRow[]; truncated: boolean } | { error: string }> {
  const [own, setPreviews, kit] = await Promise.all([
    readAllRows<AssetRow>(
      (from, to) =>
        client
          .from('brand_kit_assets')
          .select(ASSET_COLUMNS)
          .eq('client_workspace_id', workspaceId)
          // A painted slide made the logo (or anything but an image) keeps its place in the gallery.
          .or(`storage_path.not.like.${STYLE_SET_STORAGE_LIKE.replace(/%/g, '*')},kind.neq.image`)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to),
      MAX_GALLERY_ASSETS,
    ),
    readAllRows<AssetRow & { brand_kit_reference_set_items?: unknown }>(
      (from, to) =>
        client
          .from('brand_kit_assets')
          .select(`${ASSET_COLUMNS}, brand_kit_reference_set_items!inner(asset_id)`)
          .eq('client_workspace_id', workspaceId)
          .like('storage_path', STYLE_SET_STORAGE_LIKE)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to),
      MAX_GALLERY_ASSETS,
    ),
    client.from('brand_kits').select('visual_identity').eq('client_workspace_id', workspaceId).maybeSingle(),
  ])
  if ('error' in own) return own
  if ('error' in setPreviews) return setPreviews
  if (kit.error) return { error: kit.error.message }
  // A painted slide the brand's style selection names is shown too, in a set or not: it is in use.
  const seen = new Set([...own.rows, ...setPreviews.rows].map((row) => row.id))
  const styleIds = (kit.data as { visual_identity?: { style_reference_asset_ids?: unknown } } | null)?.visual_identity?.style_reference_asset_ids
  const selectedIds = (Array.isArray(styleIds) ? styleIds : []).filter((id): id is string => typeof id === 'string' && !seen.has(id))
  let selected: AssetRow[] = []
  if (selectedIds.length > 0) {
    const read = await client.from('brand_kit_assets').select(ASSET_COLUMNS).eq('client_workspace_id', workspaceId).in('id', selectedIds)
    if (read.error) return { error: read.error.message }
    selected = (read.data ?? []) as AssetRow[]
  }
  const ownIds = new Set(own.rows.map((row) => row.id))
  const previews = [
    ...setPreviews.rows.map(({ brand_kit_reference_set_items: _items, ...row }) => row as AssetRow),
    ...selected,
  ].filter((row) => !ownIds.has(row.id))
  if (previews.length === 0) return own
  // Newest first, as the database orders them: by time, then id.
  const time = (row: AssetRow) => (row.created_at ? Date.parse(row.created_at) : 0)
  const rows = [...own.rows, ...previews].sort((a, b) => time(b) - time(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
  return { rows: rows.slice(0, MAX_GALLERY_ASSETS), truncated: own.truncated || setPreviews.truncated || rows.length > MAX_GALLERY_ASSETS }
}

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

  // ENG-772 — every run of the workspace, newest first, is the spine of the response: the status
  // feed is its first ten, and the source rows below are grouped from it. Before this the source
  // list was derived from a newest-120 page of PICTURES, so a handle whose pictures had aged out
  // of the page had no row at all — "121 images from 3 sources" over 477 pictures from 8 reads.
  const [runsRead, assetsRead, kitResult, referenceSets] = await Promise.all([
    readAllRows<RunRow>(
      (from, to) =>
        client
          .from('brand_kit_ingest_runs')
          .select(
            'id, source_type, source_ref, status, item_count, failure_reason, image_attempted_count, image_mirrored_count, image_reused_count, image_skipped_count, image_truncated_count, created_at, updated_at',
          )
          .eq('client_workspace_id', workspaceId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to),
      MAX_GALLERY_ASSETS,
    ),
    readGalleryAssets(client, workspaceId),
    // The visual identity read from the scrape (Stage 2b) — what the agent learns of the client's
    // look. Null until a scrape has been read.
    client
      .from('brand_kits')
      .select('visual_identity')
      .eq('client_workspace_id', workspaceId)
      .maybeSingle(),
    // ENG-785 — the workspace's reference SETS (named, ordered, with roles), for the set cards.
    loadReferenceSets(client, workspaceId).catch((error: Error) => ({ error: error.message })),
  ])
  if ('error' in referenceSets) {
    console.error('[brand-kit/assets] failed to load reference sets:', referenceSets.error)
    return NextResponse.json({ error: 'Failed to load brand assets' }, { status: 500 })
  }
  if ('error' in runsRead || 'error' in assetsRead || kitResult.error) {
    const message =
      ('error' in runsRead && runsRead.error) ||
      ('error' in assetsRead && assetsRead.error) ||
      kitResult.error?.message
    console.error('[brand-kit/assets] failed to load gallery:', message)
    return NextResponse.json({ error: 'Failed to load brand assets' }, { status: 500 })
  }

  const allRuns = runsRead.rows
  const runRows = allRuns.slice(0, RECENT_RUNS_SHOWN)
  // ENG-1893 — slides copied from someone else's post for one chat piece are not the brand's
  // pictures: they stay out of the gallery (their one-off set is already out of `referenceSets`). A
  // failed read shows them rather than failing the screen.
  const copiedOnly = await loadOneOffOnlyAssetIds(client, workspaceId).catch((error: Error) => {
    console.warn('[brand-kit/assets] could not read the copied looks; their slides are shown:', error.message)
    return new Set<string>()
  })
  const assets = copiedOnly.size > 0 ? assetsRead.rows.filter((asset) => !copiedOnly.has(asset.id)) : assetsRead.rows
  const kitRow = kitResult.data

  // Occurrences by RUN, not by the loaded asset ids: the run ids are the workspace's own (scoped
  // above), the column is the leading key of the table's unique index, and the list is a few
  // dozen ids where the asset list is hundreds. An occurrence whose picture is not loaded (past
  // the ceiling, or a row removed mid-read) is simply never looked up.
  const allRunIds = allRuns.map((run) => run.id)
  const occurrencesRead =
    allRunIds.length === 0
      ? { rows: [] as OccurrenceRow[], truncated: false }
      : await readAllRows<OccurrenceRow>(
          (from, to) =>
            client
              .from('brand_kit_asset_sources')
              .select(
                'asset_id, ingest_run_id, source_post_url, source_post_key, source_timestamp, caption, slide_index, slide_count',
              )
              .in('ingest_run_id', allRunIds)
              .order('source_timestamp', { ascending: false, nullsFirst: false })
              .order('slide_index', { ascending: true })
              .order('id', { ascending: true })
              .range(from, to),
          MAX_GALLERY_ASSETS * 2,
        )
  if ('error' in occurrencesRead) {
    console.error('[brand-kit/assets] failed to load gallery occurrences:', occurrencesRead.error)
    return NextResponse.json({ error: 'Failed to load brand assets' }, { status: 500 })
  }
  const sources = occurrencesRead.rows
  const truncated = assetsRead.truncated || occurrencesRead.truncated
  const latestSourceByAsset = new Map<string, (typeof sources)[number]>()
  for (const source of sources) {
    if (!latestSourceByAsset.has(source.asset_id)) latestSourceByAsset.set(source.asset_id, source)
  }

  const runsById = new Map<string, RunRow>()
  for (const run of allRuns) runsById.set(run.id, run)

  // Sign every path in one batch rather than N round-trips. `createSignedUrls` returns one entry
  // per input path. ENG-204 — a path that fails to sign (its object is gone, or the path drifted)
  // is left out and counted in `unavailable`, so one orphaned row cannot take the whole gallery
  // down; only a failed signing call, where nothing signed, fails the request.
  let signed: Array<{
    id: string
    url: string
    kind: string
    sourceUrl: string | null
    uploaded: boolean
    stylePreview: boolean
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
  let unavailable = 0
  if (assets.length > 0) {
    // One signing call per page of paths, so the request body stays bounded at the ceiling; at
    // today's sizes (hundreds) that is still the single call it always was.
    const urlByPath = new Map<string, string>()
    const paths = assets.map((a) => a.storage_path)
    for (let from = 0; from < paths.length; from += ROW_PAGE) {
      const { data: signedList, error: signingError } = await client.storage
        .from(BRAND_KIT_BUCKET)
        .createSignedUrls(paths.slice(from, from + ROW_PAGE), 3600)
      if (signingError) {
        console.error('[brand-kit/assets] failed to sign gallery assets:', signingError.message)
        return NextResponse.json({ error: 'Failed to load brand asset files' }, { status: 502 })
      }
      for (const s of signedList ?? []) {
        if (s.signedUrl && !s.error) urlByPath.set(s.path as string, s.signedUrl)
      }
    }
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
        // ENG-481 round 2 — the run that first mirrored these bytes, so a legacy row with no
        // `brand_kit_asset_sources` occurrence can still be grouped under its source.
        ingestRunId: a.ingest_run_id ?? null,
        // No ingest run ⇒ a staff member uploaded this directly (vs. the Instagram/YouTube scrape),
        // unless a style round painted it (ENG-2416): that is the round's preview, shown only on its set.
        uploaded: a.ingest_run_id === null && !isStyleSetStoragePath(a.storage_path),
        stylePreview: isStyleSetStoragePath(a.storage_path),
        // NULL fails OPEN (unscored/legacy = usable), exactly as loadClientImageBranding reads it.
        usable: a.is_usable !== false,
        width: a.width,
        height: a.height,
      }))
      .filter((a) => a.url)
    unavailable = assets.length - signed.length
    if (unavailable > 0) {
      console.error(`[brand-kit/assets] ${unavailable} object(s) could not be signed`)
    }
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

  // ENG-481 round 2 — references grouped by SOURCE: one group per (source_type, source_ref),
  // spanning every run of that source (a re-scrape is a second run of the same handle). A SHA-1
  // shared asset appears under every source that brought it in, as it does in the carousels.
  // Grouped here, not in the client, because only the server sees every occurrence row.
  const sourceGroups = new Map<
    string,
    {
      key: string
      sourceType: string
      sourceRef: string
      runIds: Set<string>
      assetIds: Set<string>
      latestRunAt: string
      latestStatus: string
    }
  >()
  const noteOccurrence = (runId: string, assetId: string) => {
    const run = runsById.get(runId)
    if (!run || !signedById.has(assetId)) return
    const key = `${run.source_type}:${run.source_ref}`
    const group = sourceGroups.get(key) ?? {
      key,
      sourceType: run.source_type,
      sourceRef: run.source_ref,
      runIds: new Set<string>(),
      assetIds: new Set<string>(),
      latestRunAt: run.created_at,
      latestStatus: run.status,
    }
    group.runIds.add(run.id)
    group.assetIds.add(assetId)
    if (run.created_at > group.latestRunAt) {
      group.latestRunAt = run.created_at
      group.latestStatus = run.status
    }
    sourceGroups.set(key, group)
  }
  for (const source of sources) noteOccurrence(source.ingest_run_id, source.asset_id)
  for (const a of assets) if (a.ingest_run_id) noteOccurrence(a.ingest_run_id, a.id)
  const sourceList = Array.from(sourceGroups.values())
    .map((group) => ({
      key: group.key,
      sourceType: group.sourceType,
      sourceRef: group.sourceRef,
      runIds: Array.from(group.runIds),
      assetIds: Array.from(group.assetIds),
      latestRunAt: group.latestRunAt,
      latestStatus: group.latestStatus,
    }))
    .sort((a, b) => b.latestRunAt.localeCompare(a.latestRunAt))
  const uploads = { assetIds: signed.filter((a) => a.uploaded).map((a) => a.id) }

  return NextResponse.json({
    assets: signed,
    carousels,
    runs: runRows,
    visualIdentity,
    sources: sourceList,
    uploads,
    referenceSets,
    // ENG-772 — true when the workspace holds more pictures than one response carries
    // (`MAX_GALLERY_ASSETS`); the screen says so rather than presenting a page as the whole.
    truncated,
    // ENG-204 — pictures left out because their file could not be signed (0 when all are fine).
    unavailable,
  })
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
    {
      const capabilityDenial = await forbidIfExternal(actor.client, user.id)
      if (capabilityDenial) return capabilityDenial
    }
    const { client } = actor // service client — authorization already done

    const formData = await request.formData()
    const file = formData.get('file') as File | null
    const requestedKind = formData.get('kind')
    const kind = requestedKind === 'logo' ? 'logo' : 'image'
    if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    // ENG-785 — a file uploaded INTO a set joins it as it lands (appended last). The set is made
    // first, then each file is sent with its id, so a failed file leaves a hole, not a broken set.
    const requestedSetId = formData.get('set_id')
    const setId = typeof requestedSetId === 'string' && requestedSetId.length > 0 ? requestedSetId : null
    if (setId !== null && (!isUuid(setId) || kind !== 'image')) {
      return NextResponse.json({ error: 'set_id must be the id of a reference set, and a logo cannot join one' }, { status: 400 })
    }

    if (file.size > MAX_AVATAR_SIZE) {
      return NextResponse.json({ error: 'File must be under 10MB' }, { status: 400 })
    }
    if (!ALLOWED_AVATAR_TYPES.includes(file.type)) {
      return NextResponse.json({ error: 'File must be PNG, JPEG, WebP, or GIF' }, { status: 400 })
    }

    // Validate file magic bytes (Content-Type is attacker-controlled) — same check as the avatar route.
    const buffer = Buffer.from(await file.arrayBuffer())
    // ENG-2131: the one raster check (PNG, JPEG, GIF, WebP; never SVG or a page), shared with my_brand.
    if (!sniffRasterImage(buffer)) {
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

    // ENG-2131: the shared helper also reuses a kit made for this workspace but never linked.
    let brandKitId: string
    try {
      brandKitId = await ensureWorkspaceBrandKitId(client, workspaceId, (workspace?.brand_kit_id as string | null | undefined) ?? null)
    } catch (kitError) {
      console.error('[brand-kit/assets] failed to create brand kit:', (kitError as Error).message)
      return NextResponse.json({ error: 'Failed to create brand kit' }, { status: 500 })
    }

    // A set that is not this workspace's is "not found" BEFORE the bytes are stored, so a bad id
    // never leaves a loose picture behind that the person meant to be a slide.
    if (setId && !(await loadReferenceSet(client, workspaceId, setId))) {
      return NextResponse.json({ error: 'Set not found' }, { status: 404 })
    }

    // ENG-2173 — one brand photo (not into a set): the same write my_brand makes from chat, which stores
    // the file, saves its row and grades it for text (#345; an unscored photo fails open).
    if (kind === 'image' && !setId) {
      try {
        const saved = await saveWorkspaceReferenceImage(client, {
          workspaceId,
          brandKitId,
          bytes: buffer,
          mime: file.type,
          ext,
          sourceUrl: '',
        })
        // ENG-2419 — the bytes of a style round's unsaved painted slide: nothing was added.
        if (saved.placement.kind === 'style_preview') {
          return NextResponse.json({ success: true, kind, asset_id: saved.id, stylePreview: true, message: STYLE_PREVIEW_REPLY })
        }
        return NextResponse.json({ success: true, kind, asset_id: saved.id })
      } catch (saveError) {
        if (saveError instanceof ReferenceImageSaveError && saveError.stage === 'upload') {
          console.error('[brand-kit/assets] upload failed:', saveError.message)
          return NextResponse.json({ error: 'Failed to upload image' }, { status: 500 })
        }
        console.error('[brand-kit/assets] persist failed:', (saveError as Error).message)
        return NextResponse.json({ error: 'Failed to save image' }, { status: 500 })
      }
    }

    // A logo, or a picture into a set. Content-addressed, workspace-keyed path (NEVER user-keyed — see
    // the {userId} trap in mirror-images.ts); re-uploading the same file is one asset (sha1 dedup in
    // persistAsset). ENG-2173: the same store my_brand uses.
    let asset: Awaited<ReturnType<typeof storeBrandPicture>>
    try {
      asset = await storeBrandPicture(client, { workspaceId, brandKitId, bytes: buffer, mime: file.type, ext, sourceUrl: '' })
    } catch (uploadError) {
      console.error('[brand-kit/assets] upload failed:', (uploadError as Error).message)
      return NextResponse.json({ error: 'Failed to upload image' }, { status: 500 })
    }

    let persistedId: string | null = null
    let wasSwitchedOff = false
    try {
      if (kind === 'logo') {
        // A workspace has one active primary logo: the previous one is switched off, and a picture
        // already stored as an image is promoted. ENG-2131: the same write my_brand makes from chat.
        persistedId = (await saveWorkspaceLogo(client, { workspaceId, brandKitId, asset })).id
      } else {
        // Into a set (a loose single picture returned above). `ingestRunId: null` marks an upload.
        const persisted = await persistAsset(
          client,
          { brandKitId, clientWorkspaceId: workspaceId, ingestRunId: null, sourceUrl: '', kind, caption: null },
          asset,
        )
        persistedId = persisted.id
        // Content-addressed dedupe may have found a row the grader had switched off; the set item
        // records that it came back on by joining (ENG-788).
        const { data: priorRow } = await client
          .from('brand_kit_assets')
          .select('is_usable')
          .eq('id', persisted.id)
          .maybeSingle()
        wasSwitchedOff = (priorRow as { is_usable?: boolean | null } | null)?.is_usable === false
      }
    } catch (persistError) {
      console.error('[brand-kit/assets] persist failed:', (persistError as Error).message)
      // ENG-2173 review: never remove a file another row of the same bytes uses.
      await removeUnusedPicture(client, asset.storagePath)
      return NextResponse.json({ error: 'Failed to save image' }, { status: 500 })
    }

    // ENG-785 — join the set. The picture is stored either way; a failure here is reported as one
    // (the screen re-tries the join), never as a lost upload.
    //
    // ENG-788 — a set slide is NEVER switched off by the text grader: carousel slides are
    // text-heavy by design. It joins switched on with the grader's attempt already stamped, so
    // the upload-time scorer below is skipped and the backlog cron (which also leaves set members
    // alone) has nothing to decide. The set's per-slide eye is the only way it goes dark.
    if (setId && persistedId) {
      try {
        await restoreSwitchedOffPictures(client, workspaceId, [persistedId])
        await appendReferenceSetItem(client, workspaceId, setId, persistedId, { restoredFromGrader: wasSwitchedOff })
      } catch (setError) {
        if (setError instanceof ReferenceSetError) {
          return NextResponse.json({ error: setError.message, asset_id: persistedId }, { status: setError.status })
        }
        console.error('[brand-kit/assets] upload stored but could not join the set:', (setError as Error).message)
        return NextResponse.json({ error: 'The picture was saved but could not join the set', asset_id: persistedId }, { status: 500 })
      }
    }

    return NextResponse.json({ success: true, kind, asset_id: persistedId, ...(setId ? { set_id: setId } : {}) })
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
    {
      const capabilityDenial = await forbidIfExternal(actor.client, user.id)
      if (capabilityDenial) return capabilityDenial
    }
    const { client } = actor

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    // `dryRun` answers "what would this remove?" with the SAME pass that does the removing, so the
    // number the operator confirms cannot disagree with the number that is deleted. The gallery's
    // own count stops at `MAX_GALLERY_ASSETS` and counts a shared picture once per source.
    const dryRun = body.dryRun === true

    // ─── ENG-481 round 2: remove a whole SOURCE, or every upload ───
    //
    // Andre, after seeing the gallery grow with every scrape: "there's no way for you to delete
    // any of these brand references". A source is (type, ref) across all of its runs; what it
    // brought in is every asset with an occurrence row for those runs. An asset ALSO brought in by
    // a surviving source (SHA-1 shared) is kept, and so is an upload that later matched a scraped
    // image — deleting under one source what another still relies on would be the silent removal
    // this route exists to avoid.
    const source = body.source as { sourceType?: unknown; sourceRef?: unknown } | undefined
    if (source && typeof source === 'object') {
      const sourceType = typeof source.sourceType === 'string' ? source.sourceType : ''
      const sourceRef = typeof source.sourceRef === 'string' ? source.sourceRef : ''
      if (!sourceType || !sourceRef) {
        return NextResponse.json({ error: 'source.sourceType and source.sourceRef are required' }, { status: 400 })
      }
      const removed = await removeSource(client, workspaceId, { sourceType, sourceRef }, { dryRun })
      if ('error' in removed) return NextResponse.json({ error: removed.error }, { status: removed.status })
      return respondAfterRemoval(client, removed)
    }
    if (body.loose === true) {
      const removed = await removeLoosePictures(client, workspaceId, { dryRun })
      if ('error' in removed) return NextResponse.json({ error: removed.error }, { status: removed.status })
      return respondAfterRemoval(client, removed)
    }
    if (body.uploads === true) {
      const removed = await removeUploads(client, workspaceId, { dryRun })
      if ('error' in removed) return NextResponse.json({ error: removed.error }, { status: removed.status })
      return respondAfterRemoval(client, removed)
    }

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

    // BEFORE the row goes: a selection naming a deleted id is the dangling-reference bug the
    // carousel renderer trips over (`carousel-style-profile.ts` treats a non-empty list of dead
    // ids as "a selection exists" and skips its default path).
    const priorIdentity = await dropStyleReferences(client, workspaceId, [id])

    const { error: deleteError } = await client
      .from('brand_kit_assets')
      .delete()
      .eq('id', id)
      .eq('client_workspace_id', workspaceId)
    if (deleteError) {
      console.error('[brand-kit/assets] delete failed:', deleteError.message)
      await restoreVisualIdentity(client, priorIdentity)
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
    if (error instanceof StyleReferenceConflictError) {
      return NextResponse.json(
        { error: 'The brand kit was being updated while you removed this — nothing was removed. Try again.', retry: true },
        { status: 409 },
      )
    }
    console.error('Error in DELETE /api/w/[workspaceId]/brand-kit/assets:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * `kept` = shared with a surviving source (or an upload a scrape reused). `inSets` = would have
 * gone, but the picture is a slide in a reference set (ENG-807), so it stays.
 */
type RemovalOutcome =
  | { removed: number; kept: number; inSets: number; inStyle?: number; dryRun: true }
  /** The rows are gone; these objects are still in the bucket and are deleted after the response. */
  | { removed: number; kept: number; inSets: number; inStyle?: number; storagePaths: string[] }
  | { error: string; status: number }

/**
 * ENG-710 — the rows are already gone, so the screen is consistent on its next load whatever
 * happens next; the storage objects go AFTER the response, so a slow bucket can never turn a
 * finished removal into a 504. A failed or cut-short delete leaves orphans that the sweep in
 * `ingest-reconcile` removes within ten minutes — so the response says "removed", not
 * "removed, files pending", and never claims a storage count it has not seen.
 */
function respondAfterRemoval(client: SupabaseClient, outcome: Exclude<RemovalOutcome, { error: string }>) {
  if ('dryRun' in outcome) return NextResponse.json({ success: true, ...outcome })
  const { storagePaths, ...counts } = outcome
  if (storagePaths.length > 0) {
    after(async () => {
      const failed = await removeStorageObjects(client, storagePaths)
      if (failed > 0) {
        console.error(`[brand-kit/assets] ${failed} object(s) left in storage after removal (rows already gone); the orphan sweep will collect them`)
      }
    })
  }
  return NextResponse.json({ success: true, ...counts })
}

/**
 * Delete objects in batches of 100 (the storage API's cap). Returns how many were NOT removed.
 *
 * Re-reads the rows first: paths are content-addressed and every writer upserts, so a picture
 * re-uploaded between the response and this trailing delete has a fresh row on the very path
 * about to go. A path a row names again is skipped — a row pointing at a missing file is the
 * one state nothing can repair.
 */
async function removeStorageObjects(client: SupabaseClient, storagePaths: string[]): Promise<number> {
  let failed = 0
  // Chunked at 100 for BOTH calls: the storage API removes at most 100 objects per call, and the
  // re-read puts every path in the query string (~130 bytes each), which a big source would push
  // past the URL limit and turn the whole trailing delete into a no-op.
  for (let i = 0; i < storagePaths.length; i += 100) {
    const chunk = storagePaths.slice(i, i + 100)
    const { data: reused, error: rereadError } = await client
      .from('brand_kit_assets')
      .select('storage_path')
      .in('storage_path', chunk)
    if (rereadError) {
      // Cannot tell which paths are live again: delete none of these, let the sweep judge by age.
      console.error('[brand-kit/assets] could not re-check rows before the trailing delete; leaving the objects to the sweep:', rereadError.message)
      failed += chunk.length
      continue
    }
    const live = new Set(((reused ?? []) as Array<{ storage_path: string | null }>).map((r) => r.storage_path))
    const batch = chunk.filter((path) => !live.has(path))
    if (batch.length === 0) continue
    const { error } = await client.storage.from(BRAND_KIT_BUCKET).remove(batch)
    if (error) {
      failed += batch.length
      console.error('[brand-kit/assets] object remove failed:', error.message)
    }
  }
  return failed
}

/**
 * Assets a bulk removal may touch: never a LOGO.
 *
 * The gallery groups exclude `kind = 'logo'` (`BrandSources.tsx` filters it out of
 * `ungroupedAssets`), so a logo appears in no group's count and in no group's tiles. A bulk delete
 * that removed it anyway would destroy the Primary Logo — the exact layer carousels and editable
 * exports use — from a control that showed the operator nothing about it. The logo has its own
 * "Replace logo" affordance; it is not collateral for "Remove source".
 */
const BULK_REMOVABLE_KINDS_FILTER = 'logo'

/**
 * ENG-807 — which of `assetIds` are slides in a reference set. A bulk removal never takes them.
 *
 * `brand_kit_reference_set_items.asset_id` is ON DELETE CASCADE, so deleting the picture's row
 * silently takes the slide out of a set the person built by hand — and since ENG-786 uploading
 * several files at once MAKES a set, so "Remove all" under "Uploaded by you" emptied every upload
 * set. Deleting the set, or one slide with its own bin, is how a set picture goes. `assetIds` are
 * already scoped to the workspace by the caller's read. Returns null when the read fails: a
 * removal that cannot tell what is in a set must not guess.
 */
async function loadSetMemberIds(client: SupabaseClient, assetIds: string[]): Promise<Set<string> | null> {
  const members = new Set<string>()
  // Chunked: every id goes into the query string.
  for (let i = 0; i < assetIds.length; i += 100) {
    const { data, error } = await client
      .from('brand_kit_reference_set_items')
      .select('asset_id')
      .in('asset_id', assetIds.slice(i, i + 100))
    if (error) {
      console.error('[brand-kit/assets] could not read set membership; removing nothing:', error.message)
      return null
    }
    for (const row of (data ?? []) as Array<{ asset_id: string }>) members.add(row.asset_id)
  }
  return members
}

/**
 * Remove one source — every run of (type, ref) — and what it alone brought in.
 *
 * Order matters, and it is the reverse of what reads well: prune the selection FIRST (a failure
 * after a row delete would leave dead ids in `visual_identity`), then the rows (the tiles go), then
 * the objects (best effort, counted), then re-point survivors and drop the run rows. The run rows
 * are deleted LAST and only after every surviving shared asset has been re-pointed to another run
 * it belongs to — `brand_kit_assets.ingest_run_id` is ON DELETE SET NULL, and NULL means "a staff
 * member uploaded this", so a cascade would relabel a scraped image as an upload.
 *
 * `dryRun` answers "what would this remove?" without writing anything. The confirm on the screen
 * asks for it, so the number the operator agrees to is computed by the SAME pass that does the
 * deleting — the gallery's own count stops at `MAX_GALLERY_ASSETS` and counts a shared picture
 * once per source, so it is not the number of rows a removal touches.
 *
 * Removing the website source also drops `visual_identity.website_signal`. The colours and
 * typefaces already merged from it stay — the blob is one merged document, not per-source — and
 * the confirm copy on the screen says so.
 */
async function removeSource(
  client: SupabaseClient,
  workspaceId: string,
  source: { sourceType: string; sourceRef: string },
  options: { dryRun?: boolean } = {},
): Promise<RemovalOutcome> {
  const { data: runRows, error: runError } = await client
    .from('brand_kit_ingest_runs')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('source_type', source.sourceType)
    .eq('source_ref', source.sourceRef)
  if (runError) return { error: 'Failed to read the source', status: 500 }
  const removedRunIds = new Set((runRows ?? []).map((row) => (row as { id: string }).id))
  if (removedRunIds.size === 0) return { error: 'Source not found', status: 404 }

  // Every occurrence row for this workspace's assets, so "brought in by a surviving source" can
  // be answered per asset.
  const { data: assetRows, error: assetError } = await client
    .from('brand_kit_assets')
    .select('id, storage_path, ingest_run_id')
    .eq('client_workspace_id', workspaceId)
    .neq('kind', BULK_REMOVABLE_KINDS_FILTER)
  if (assetError) return { error: 'Failed to read the references', status: 500 }
  const assets = (assetRows ?? []) as Array<{ id: string; storage_path: string; ingest_run_id: string | null }>
  const { data: occurrenceRows, error: occurrenceError } = assets.length
    ? await client
        .from('brand_kit_asset_sources')
        .select('asset_id, ingest_run_id')
        .in('asset_id', assets.map((a) => a.id))
    : { data: [], error: null }
  if (occurrenceError) return { error: 'Failed to read the references', status: 500 }
  const occurrencesByAsset = new Map<string, Set<string>>()
  for (const row of (occurrenceRows ?? []) as Array<{ asset_id: string; ingest_run_id: string }>) {
    const set = occurrencesByAsset.get(row.asset_id) ?? new Set<string>()
    set.add(row.ingest_run_id)
    occurrencesByAsset.set(row.asset_id, set)
  }

  const wouldDelete: Array<{ id: string; storage_path: string; ingest_run_id: string | null }> = []
  const toRepoint: Array<{ id: string; runId: string }> = []
  let kept = 0
  for (const asset of assets) {
    const runs = occurrencesByAsset.get(asset.id) ?? new Set<string>()
    if (asset.ingest_run_id) runs.add(asset.ingest_run_id)
    const fromThisSource = Array.from(runs).some((runId) => removedRunIds.has(runId))
    if (!fromThisSource) continue
    const surviving = Array.from(runs).filter((runId) => !removedRunIds.has(runId))
    // An upload that later matched a scraped image carries a NULL run of its own: keep it.
    if (surviving.length > 0 || asset.ingest_run_id === null) {
      kept += 1
      if (asset.ingest_run_id && removedRunIds.has(asset.ingest_run_id) && surviving[0]) {
        toRepoint.push({ id: asset.id, runId: surviving[0] })
      }
      continue
    }
    wouldDelete.push(asset)
  }

  const setMembers = await loadSetMemberIds(client, wouldDelete.map((a) => a.id))
  if (!setMembers) return { error: 'Failed to read the references', status: 500 }
  const toDelete = wouldDelete.filter((a) => !setMembers.has(a.id))
  const inSets = wouldDelete.filter((a) => setMembers.has(a.id))
  // A set picture that stays keeps the run it hangs from: `ingest_run_id` is ON DELETE SET NULL
  // and NULL reads as "uploaded", so dropping that run would relabel a scraped slide an upload.
  // The source therefore stays on the screen, showing only what its sets still use.
  const runsKeptForSets = new Set(
    inSets.map((a) => a.ingest_run_id).filter((runId): runId is string => runId !== null && removedRunIds.has(runId)),
  )

  if (options.dryRun) {
    return { removed: toDelete.length, kept, inSets: inSets.length, dryRun: true }
  }

  const priorIdentity = await dropStyleReferences(
    client,
    workspaceId,
    toDelete.map((a) => a.id),
    { dropWebsiteSignal: source.sourceType === 'website' },
  )

  if (toDelete.length > 0) {
    const { error: deleteError } = await client
      .from('brand_kit_assets')
      .delete()
      .eq('client_workspace_id', workspaceId)
      .in('id', toDelete.map((a) => a.id))
    if (deleteError) {
      // The prune already ran. `style_reference_complete` and `_kind` are operator DECLARATIONS,
      // not values anything recomputes — losing them silently changes how the reference conditions
      // generation. Put the selection back before reporting the failure.
      await restoreVisualIdentity(client, priorIdentity)
      return { error: 'Failed to remove the references', status: 500 }
    }
  }

  // Storage objects are NOT deleted here — see `respondAfterRemoval`. Every database step runs
  // first so the source is gone from the screen before anything slow starts.

  // Re-point BEFORE the run rows go, and only delete them if every re-point landed. The FK is
  // ON DELETE SET NULL and a NULL run reads as "a staff member uploaded this", so a survivor left
  // pointing at a deleted run would be relabelled an upload — and the next "Remove all" on the
  // uploads row would destroy it.
  let repointFailed = false
  for (const { id, runId } of toRepoint) {
    const { error: repointError } = await client
      .from('brand_kit_assets')
      .update({ ingest_run_id: runId })
      .eq('id', id)
      .eq('client_workspace_id', workspaceId)
    if (repointError) {
      repointFailed = true
      console.error('[brand-kit/assets] could not re-point a shared reference:', repointError.message)
    }
  }

  if (repointFailed) {
    // The references are gone, which is what was asked. Keeping the run rows is the safe half of
    // a half-done job: they render as spent scrape history, where a NULL run would silently
    // reclassify someone's scraped image as their upload.
    return { error: 'Removed the references, but the source could not be cleared. Reload and try again.', status: 500 }
  }

  const runsToDelete = Array.from(removedRunIds).filter((runId) => !runsKeptForSets.has(runId))
  if (runsToDelete.length > 0) {
    const { error: runDeleteError } = await client
      .from('brand_kit_ingest_runs')
      .delete()
      .eq('client_workspace_id', workspaceId)
      .in('id', runsToDelete)
    if (runDeleteError) {
      console.error('[brand-kit/assets] run rows could not be removed (references already gone):', runDeleteError.message)
    }
  }

  return { removed: toDelete.length, kept, inSets: inSets.length, storagePaths: toDelete.map((a) => a.storage_path) }
}

/**
 * Every reference a staff member uploaded directly — and ONLY those.
 *
 * `ingest_run_id IS NULL` is how an upload is recognised everywhere, but it is not sufficient on
 * its own: `persistAsset` de-duplicates on SHA-1, so a later scrape that mirrors the same bytes
 * REUSES the upload's row and adds an occurrence row rather than inserting a second asset. That
 * image is now load-bearing for a live Instagram carousel while still looking like an upload.
 * Removing it here would take a slide out of a source nobody asked to touch, so an upload with
 * any occurrence row is kept and counted, exactly as `removeSource` keeps a shared asset.
 */
async function removeUploads(
  client: SupabaseClient,
  workspaceId: string,
  options: { dryRun?: boolean } = {},
): Promise<RemovalOutcome> {
  const { data: rows, error } = await client
    .from('brand_kit_assets')
    .select('id, storage_path')
    .eq('client_workspace_id', workspaceId)
    .neq('kind', BULK_REMOVABLE_KINDS_FILTER)
    .is('ingest_run_id', null)
  if (error) return { error: 'Failed to read the uploads', status: 500 }
  // ENG-2416 — a style round's painted slides are its previews, not uploads: kept for when a letter is saved as a set.
  const candidates = ((rows ?? []) as Array<{ id: string; storage_path: string }>).filter((row) => !isStyleSetStoragePath(row.storage_path))
  if (candidates.length === 0) {
    return options.dryRun ? { removed: 0, kept: 0, inSets: 0, dryRun: true } : { removed: 0, kept: 0, inSets: 0, storagePaths: [] }
  }

  const { data: occurrenceRows, error: occurrenceError } = await client
    .from('brand_kit_asset_sources')
    .select('asset_id')
    .in('asset_id', candidates.map((a) => a.id))
  if (occurrenceError) return { error: 'Failed to read the uploads', status: 500 }
  const shared = new Set(
    ((occurrenceRows ?? []) as Array<{ asset_id: string }>).map((row) => row.asset_id),
  )
  const unshared = candidates.filter((a) => !shared.has(a.id))
  const kept = candidates.length - unshared.length
  const setMembers = await loadSetMemberIds(client, unshared.map((a) => a.id))
  if (!setMembers) return { error: 'Failed to read the uploads', status: 500 }
  const uploads = unshared.filter((a) => !setMembers.has(a.id))
  const inSets = unshared.length - uploads.length

  if (options.dryRun) {
    return { removed: uploads.length, kept, inSets, dryRun: true }
  }
  if (uploads.length === 0) return { removed: 0, kept, inSets, storagePaths: [] }

  const priorIdentity = await dropStyleReferences(client, workspaceId, uploads.map((a) => a.id))
  const { error: deleteError } = await client
    .from('brand_kit_assets')
    .delete()
    .eq('client_workspace_id', workspaceId)
    .in('id', uploads.map((a) => a.id))
  if (deleteError) {
    await restoreVisualIdentity(client, priorIdentity)
    return { error: 'Failed to remove the uploads', status: 500 }
  }

  // Storage objects go after the response — see `respondAfterRemoval`.
  return { removed: uploads.length, kept, inSets, storagePaths: uploads.map((a) => a.storage_path) }
}

/** Sources whose pictures are the brand's Instagram accounts and post links: never "loose". */
const INSTAGRAM_SOURCE_TYPES = ['instagram', 'instagram_post']

/**
 * ENG-804 — "Clear old loose pictures": every reference picture that is NOT a logo, NOT a slide in
 * a set, and NOT from an Instagram account or post link. What is left is the pile Andre showed the
 * team and said to ignore — old uploads, website pictures, earlier reads — which since sets
 * (ENG-786) no longer shape anything unless someone picked one as the style by hand.
 *
 * Read in pages (PostgREST clips a single read at 1,000 rows without saying so) and filtered in
 * chunks. `inStyle` says how many of them the chosen style points at, so the confirm can warn
 * before `dropStyleReferences` empties that selection.
 */
async function removeLoosePictures(
  client: SupabaseClient,
  workspaceId: string,
  options: { dryRun?: boolean } = {},
): Promise<RemovalOutcome> {
  const PAGE = 1000
  const assets: Array<{ id: string; storage_path: string; ingest_run_id: string | null }> = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client
      .from('brand_kit_assets')
      .select('id, storage_path, ingest_run_id')
      .eq('client_workspace_id', workspaceId)
      .neq('kind', BULK_REMOVABLE_KINDS_FILTER)
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) return { error: 'Failed to read the references', status: 500 }
    const page = (data ?? []) as typeof assets
    assets.push(...page)
    if (page.length < PAGE) break
  }
  if (assets.length === 0) {
    return options.dryRun ? { removed: 0, kept: 0, inSets: 0, inStyle: 0, dryRun: true } : { removed: 0, kept: 0, inSets: 0, inStyle: 0, storagePaths: [] }
  }

  const { data: instagramRuns, error: runError } = await client
    .from('brand_kit_ingest_runs')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .in('source_type', INSTAGRAM_SOURCE_TYPES)
  if (runError) return { error: 'Failed to read the sources', status: 500 }
  const instagramRunIds = new Set(((instagramRuns ?? []) as Array<{ id: string }>).map((row) => row.id))

  // An asset brought in by an Instagram run — as its own run, or as an occurrence (a picture two
  // sources share keeps one row) — belongs to that account and stays.
  const fromInstagram = new Set(assets.filter((a) => a.ingest_run_id && instagramRunIds.has(a.ingest_run_id)).map((a) => a.id))
  const rest = assets.filter((a) => !fromInstagram.has(a.id))
  for (let i = 0; i < rest.length && instagramRunIds.size > 0; i += 100) {
    const { data, error } = await client
      .from('brand_kit_asset_sources')
      .select('asset_id, ingest_run_id')
      .in('asset_id', rest.slice(i, i + 100).map((a) => a.id))
    if (error) return { error: 'Failed to read the references', status: 500 }
    for (const row of (data ?? []) as Array<{ asset_id: string; ingest_run_id: string }>) {
      if (instagramRunIds.has(row.ingest_run_id)) fromInstagram.add(row.asset_id)
    }
  }
  // ENG-2416 — a style round's painted slides are its previews, kept for when one of its letters is saved as a set.
  const candidates = rest.filter((a) => !fromInstagram.has(a.id) && !isStyleSetStoragePath(a.storage_path))
  const setMembers = await loadSetMemberIds(client, candidates.map((a) => a.id))
  if (!setMembers) return { error: 'Failed to read the references', status: 500 }
  const loose = candidates.filter((a) => !setMembers.has(a.id))
  const inSets = candidates.length - loose.length
  const kept = assets.filter((a) => !isStyleSetStoragePath(a.storage_path)).length - loose.length - inSets

  const { data: kitRow } = await client
    .from('brand_kits')
    .select('visual_identity')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  const styleIds = new Set(
    ((kitRow as { visual_identity?: { style_reference_asset_ids?: unknown } } | null)?.visual_identity?.style_reference_asset_ids as string[] | undefined) ?? [],
  )
  const inStyle = loose.filter((a) => styleIds.has(a.id)).length

  if (options.dryRun) return { removed: loose.length, kept, inSets, inStyle, dryRun: true }
  if (loose.length === 0) return { removed: 0, kept, inSets, inStyle, storagePaths: [] }

  const priorIdentity = await dropStyleReferences(client, workspaceId, loose.map((a) => a.id))
  for (let i = 0; i < loose.length; i += 100) {
    const { error: deleteError } = await client
      .from('brand_kit_assets')
      .delete()
      .eq('client_workspace_id', workspaceId)
      .in('id', loose.slice(i, i + 100).map((a) => a.id))
    if (deleteError) {
      // Earlier chunks may already be gone; put the style declarations back and say so — the
      // screen reloads, so what it then shows is the truth.
      await restoreVisualIdentity(client, priorIdentity)
      return { error: 'Failed to clear the loose pictures — reload to see what is left', status: 500 }
    }
  }
  return { removed: loose.length, kept, inSets, inStyle, storagePaths: loose.map((a) => a.storage_path) }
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
    {
      const capabilityDenial = await forbidIfExternal(actor.client, user.id)
      if (capabilityDenial) return capabilityDenial
    }
    const { client } = actor

    const body = await request.json().catch(() => ({}))

    // ─── ENG-785: a SET is the chosen style ───
    //
    // The caller names the set; the server derives everything else from the set's rows (enabled
    // slides in position order, Cover / Ending where set, `content` for the rest) — never from
    // request fields. The database re-derives the same on every later write of the kit
    // (migration 20260922_01), so what is stored here is what every later read finds.
    if (body?.style_reference_set_id !== undefined) {
      const setId = body.style_reference_set_id
      if (!isUuid(setId)) {
        return NextResponse.json({ error: 'style_reference_set_id must be the id of a reference set' }, { status: 400 })
      }
      let selected: Awaited<ReturnType<typeof selectReferenceSetAsStyle>>
      try {
        selected = await selectReferenceSetAsStyle(client, workspaceId, setId)
      } catch (error) {
        if (error instanceof ReferenceSetError) return NextResponse.json({ error: error.message }, { status: error.status })
        console.error('[brand-kit/assets] could not select the set as the style:', (error as Error).message)
        return NextResponse.json({ error: 'Failed to save style references' }, { status: 500 })
      }
      const { stored, selection, switchedOffNow } = selected
      return NextResponse.json({
        success: true,
        ...(switchedOffNow.length > 0 ? { switched_off_asset_ids: switchedOffNow } : {}),
        style_reference_asset_ids: Array.isArray(stored.style_reference_asset_ids) ? stored.style_reference_asset_ids : [],
        style_reference_slide_count: stored.style_reference_slide_count ?? null,
        style_reference_complete: stored.style_reference_complete ?? false,
        style_reference_kind: stored.style_reference_kind ?? null,
        style_reference_assignments: stored.style_reference_assignments ?? [],
        style_reference_set_id: stored.style_reference_set_id ?? null,
        style_reference_set_name: stored.style_reference_set_name ?? null,
        // Cover / Ending are optional: the screen warns, the renderer falls back brand-safe.
        missing_roles: selection.missingRoles,
      })
    }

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
        .select('id, is_usable')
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
      // ENG-705 — a picture switched off for AI cannot be a style. The Look screen disables the
      // controls; this is the same rule for a caller that skips the screen.
      const switchedOff = ((ownedAssets ?? []) as Array<{ id: string; is_usable: boolean | null }>)
        .filter((asset) => asset.is_usable === false)
        .map((asset) => asset.id)
      if (switchedOff.length > 0) {
        return NextResponse.json(
          {
            error: `${switchedOff.length === 1 ? 'This picture is' : 'These pictures are'} switched off for AI — turn ${switchedOff.length === 1 ? 'it' : 'them'} on to use ${switchedOff.length === 1 ? 'it' : 'them'} as a style: ${switchedOff.join(', ')}`,
            switched_off_asset_ids: switchedOff,
          },
          { status: 400 },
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
      // ENG-785 — a set-backed selection's keys go with it: a flat selection is not a set.
      const {
        carousel_style_profile: _staleProfile,
        style_reference_assignments: _staleAssignments,
        style_reference_set_id: _staleSetId,
        style_reference_set_name: _staleSetName,
        ...identityWithoutProfile
      } = currentIdentity
      // ENG-705 — the eye was checked above, but the background scorer could switch one of these
      // off between that check and this write. The database holds the rule (migration
      // 20260917_03): the BEFORE trigger strips a switched-off picture as the row is written, and
      // RETURNING runs after it — so the row that comes back IS the stored selection. The response
      // echoes that, never the request.
      const { data: storedRows, error: updateError } = await client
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
        .select('visual_identity')
      if (updateError) {
        return NextResponse.json({ error: 'Failed to save style references' }, { status: 500 })
      }
      const stored = ((storedRows ?? []) as Array<{ visual_identity?: Record<string, unknown> | null }>)[0]?.visual_identity ?? {}
      const storedIds = Array.isArray(stored.style_reference_asset_ids) ? (stored.style_reference_asset_ids as string[]) : []
      const switchedOffNow = requestedIds.filter((id) => !storedIds.includes(id))
      return NextResponse.json({
        success: true,
        ...(switchedOffNow.length > 0 ? { switched_off_asset_ids: switchedOffNow } : {}),
        style_reference_asset_ids: storedIds,
        style_reference_slide_count: stored.style_reference_slide_count ?? null,
        style_reference_complete: stored.style_reference_complete ?? false,
        style_reference_kind: stored.style_reference_kind ?? null,
        ...('style_reference_assignments' in stored ? { style_reference_assignments: stored.style_reference_assignments } : {}),
      })
    }

    const id = typeof body?.id === 'string' ? body.id : ''
    const usable = body?.is_usable
    if (!id || typeof usable !== 'boolean') {
      return NextResponse.json({ error: 'id and a boolean is_usable are required' }, { status: 400 })
    }

    // ENG-705 — switched off for AI means it cannot hold a style role. Pruned FIRST, on the same
    // path a delete uses, so the flag never lands while the role is still there; if the flag then
    // fails to land, the prune is put back. Named in the response so the screen can say so.
    const dropped = usable ? null : await dropStyleReferences(client, workspaceId, [id])

    const { data: updated, error: updateError } = await client
      .from('brand_kit_assets')
      .update({ is_usable: usable })
      .eq('id', id)
      .eq('client_workspace_id', workspaceId)
      .select('id')
    if (updateError) {
      await restoreVisualIdentity(client, dropped)
      console.error('[brand-kit/assets] usable-toggle failed:', updateError.message)
      return NextResponse.json({ error: 'Failed to update the reference' }, { status: 500 })
    }
    if (!updated || (updated as unknown[]).length === 0) {
      // No such picture in this workspace: whatever the prune removed was a dangling id, and a
      // dangling id in the selection is the bug the prune exists for. It stays pruned.
      return NextResponse.json({ error: 'Reference not found' }, { status: 404 })
    }

    const droppedRoles = dropped?.droppedRoles ?? []
    return NextResponse.json({
      success: true,
      is_usable: usable,
      dropped_roles: droppedRoles.map((role) => ({ asset_id: role.asset_id, slide_class: role.slide_class, label: roleLabel(role.slide_class) })),
      // The kit's identity after the prune (absent when nothing referenced the picture), so the
      // screen shows the selection as it now is without a refetch.
      ...(dropped ? { visual_identity: dropped.next } : {}),
    })
  } catch (error) {
    if (error instanceof StyleReferenceConflictError) {
      return NextResponse.json(
        { error: 'The brand kit was being updated at the same moment — nothing was changed. Try again.', retry: true },
        { status: 409 },
      )
    }
    console.error('Error in PATCH /api/w/[workspaceId]/brand-kit/assets:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
