import type { SupabaseClient } from '@supabase/supabase-js'
import {
  detectedBrandColorRoles,
  isBrandHex,
  parseBrandColorOverrides,
  type BrandColorOverrides,
  type BrandColorRole,
} from '@/lib/brand/brand-color-overrides'
import { loadOneOffOnlyAssetIds, loadStyleSetSourceRunIds } from '@/lib/brand/reference-sets'
import { isStyleSetStoragePath } from '@/lib/content/carousel-style-reference-clean'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'
import type { OwnStorageReference } from '@/lib/workspace/workspace-references'

/**
 * Turn a client's scraped visual identity into image-generation branding.
 *
 * This is what makes generated imagery MATCH the client's look instead of a generic house style:
 *   - `paletteDirective` — a prompt fragment (palette hex + photography style + mood) folded into the
 *     Seedream image prompt.
 *   - `referenceImageUrls` — short-lived signed URLs of the client's OWN photos (`brand_kit_assets`),
 *     passed to Seedream as reference images so it echoes their real style. QUALITY-ranked: operator
 *     uploads (curated) are preferred over scraped assets, and scraped YouTube thumbnails (text/face
 *     heavy) rank last — reference quality is what makes the brand look actually land.
 *
 * Sourced from what onboarding stored (`brand_kits.visual_identity` + scraped/uploaded
 * `brand_kit_assets`), so no new capture is needed. Returns empties for a workspace with no brand
 * assets (self-serve / legacy), and never throws — image generation must never be blocked on branding.
 *
 * Reference URLs are signed at call time (the bucket is private) with a 1h TTL; generation must
 * finish inside that window, which it always does. Seedream can fetch them because
 * `isAllowedImageHost` already trusts the Supabase host.
 */

export interface ClientImageBranding {
  paletteDirective: string
  referenceImageUrls: string[]
  /** Which reference population the BRAND-KIT portion of `referenceImageUrls` came from —
   *  provenance for generation metadata (R10): operator uploads, scraped assets, or none at all.
   *  Ad-hoc references (chat attachments) are reported separately via {@link adHocCount}. */
  refTier: 'uploaded' | 'scraped' | 'none'
  /** How many ad-hoc (chat-attachment) references lead `referenceImageUrls` (plan 2026-07-22-004,
   *  R8/KTD1). 0 when nothing was attached — the brand selection fills every slot, as before. */
  adHocCount: number
}

/** Enough to steer style; more just slows Seedream (each ref adds fetch + conditioning time). */
const MAX_REFERENCE_IMAGES = 4
const SIGNED_URL_TTL_SECONDS = 3600
/**
 * ENG-772 — the newest pictures the scraped/uploaded fallback chooses from: PostgREST's own cap,
 * so the read is exactly what it asks for. Sixteen Instagram reads' worth; hand-picked style
 * references are fetched by id and never depend on it.
 */
const REFERENCE_POOL_LIMIT = 1000

export async function loadClientImageBranding(
  clientWorkspaceId: string | null | undefined,
  serviceClient: SupabaseClient,
  /** Ad-hoc references (R8/KTD1): guard-validated `{bucket, path}` pairs from the run's
   *  `metadata.ad_hoc_references`, re-validated against THIS workspace by the caller. They take
   *  the PRIORITY slots — but at least one top-ranked brand image is always kept when the kit
   *  has one, so an attachment can never displace the brand look entirely (the prompt-only
   *  essence is empty for clients with no `visual_identity`, which is why the reserve is an
   *  IMAGE slot, not a prompt line). */
  opts?: { adHocReferences?: OwnStorageReference[] },
): Promise<ClientImageBranding> {
  const empty: ClientImageBranding = { paletteDirective: '', referenceImageUrls: [], refTier: 'none', adHocCount: 0 }
  if (!clientWorkspaceId) return empty

  try {
    const { data: kit } = await serviceClient
      .from('brand_kits')
      .select('visual_identity, color_overrides')
      .eq('client_workspace_id', clientWorkspaceId)
      .maybeSingle()
    const row = kit as {
      visual_identity?: VisualIdentity | null
      color_overrides?: unknown
    } | null
    const vi = row?.visual_identity ?? null
    const colorOverrides = safeColorOverrides(row?.color_overrides)

    // Reference QUALITY is the lever for whether the brand look actually lands (verified live: a
    // busy scraped YouTube thumbnail is a poor style ref). Selection order:
    //   1. Operator UPLOADS (`ingest_run_id IS NULL`) — curated, clean brand photos. If any exist,
    //      use ONLY those: one clean ref beats four busy thumbnails, and mixing dilutes the signal.
    //   2. Otherwise SCRAPED, ranked cleanest-first by the #345 text-density score, then YouTube
    //      thumbnails (text/face/logo heavy) last.
    // Kind is still 'image' only (logos get painted INTO the output).
    //
    // ENG-772 — two reads, not one window. The operator's hand-picked style references are
    // fetched BY ID, so a picture chosen from an older read is honoured however many pictures
    // arrived after it; the fallback pool is the newest `REFERENCE_POOL_LIMIT` pictures. The old
    // single newest-30 read served both, and an Instagram read brings ~60: a selected slide older
    // than the newest thirty silently dropped out of this loader, and the fallback never saw past
    // half of the latest handle.
    type Ref = { id: string; storage_path: string; ingest_run_id: string | null; is_usable: boolean | null; text_density: number | null; source_url?: string | null }
    const preferredIds = vi?.style_reference_asset_ids ?? []
    const [{ data: rows }, { data: preferredRows }] = await Promise.all([
      serviceClient
        .from('brand_kit_assets')
        .select('id, storage_path, ingest_run_id, is_usable, text_density, source_url')
        .eq('client_workspace_id', clientWorkspaceId)
        .eq('kind', 'image')
        .order('created_at', { ascending: false })
        .limit(REFERENCE_POOL_LIMIT),
      preferredIds.length === 0
        ? Promise.resolve({ data: [] as unknown[] })
        : serviceClient
            .from('brand_kit_assets')
            .select('id, storage_path, ingest_run_id, is_usable, text_density')
            .eq('client_workspace_id', clientWorkspaceId)
            .eq('kind', 'image')
            .in('id', preferredIds)
            .order('created_at', { ascending: false }),
    ])

    // #345: EXCLUDE text-heavy refs (`is_usable === false` — a screenshot / quote-card / meme makes
    // Seedream hallucinate unreadable letterforms into the field). NULL (unscored or legacy) FAILS
    // OPEN: still usable — so a workspace with no scores yet behaves exactly as before.
    const isUsable = (r: Ref & { storage_path: string | null }): r is Ref => Boolean(r.storage_path) && r.is_usable !== false
    // ENG-1893 — slides copied from someone else's post for one chat piece (a one-off look) never
    // become this brand's references: with no run they would even count as its UPLOADS below. When
    // the copied looks cannot be read, every picture with no run but a source URL (only a copy has
    // that shape; an upload has no source URL) is left out instead.
    let copiedOnly: Set<string> | null
    try {
      copiedOnly = await loadOneOffOnlyAssetIds(serviceClient, clientWorkspaceId)
    } catch (error) {
      console.warn('[client-image-branding] copied looks unread; copied pictures are left out:', error instanceof Error ? error.message : error)
      copiedOnly = null
    }
    const notCopied = (r: Ref) => (copiedOnly ? !copiedOnly.has(r.id) : !(r.ingest_run_id == null && r.source_url))
    // ENG-2411 — a style round's painted slides are its previews: with no run they would count as UPLOADS.
    const rawRows = ((rows ?? []) as Array<Ref & { storage_path: string | null }>)
      .filter((r) => notCopied(r) && !isStyleSetStoragePath(r.storage_path))
    const usable = rawRows.filter(isUsable)
    const excludedForText = rawRows.length - usable.length

    // Rank cleanest-first: lower text_density beats higher; an unscored ref sits neutrally between a
    // known-clean and a known-busy one. Within a source this is the whole order; YouTube-last is
    // decided between SOURCES, in the scraped branch below.
    const NEUTRAL_DENSITY = 0.5
    const density = (r: Ref) => r.text_density ?? NEUTRAL_DENSITY

    const preferred = ((preferredRows ?? []) as Array<Ref & { storage_path: string | null }>).filter(isUsable)
    const uploaded = usable.filter((r) => !r.ingest_run_id)
    let scrapedSources = 0
    let chosen: Ref[]
    if (preferred.length > 0) {
      chosen = preferred
        .map((r, i) => ({ r, i }))
        .sort((a, b) => density(a.r) - density(b.r) || a.i - b.i)
        .map(({ r }) => r)
        .slice(0, MAX_REFERENCE_IMAGES)
    } else if (uploaded.length > 0) {
      chosen = uploaded
        .map((r, i) => ({ r, i }))
        .sort((a, b) => density(a.r) - density(b.r) || a.i - b.i)
        .map(({ r }) => r)
        .slice(0, MAX_REFERENCE_IMAGES)
    } else {
      // ENG-772 — the scraped fallback spans every SOURCE the workspace has read: the slots go
      // round the sources in turn, each giving its cleanest picture first. Before this the four
      // slots went to the four cleanest of the newest thirty pictures overall, and an Instagram
      // read brings sixty — so adding a handle did not widen the pool, it replaced it, and the
      // handles read before were not in the room at all. The order of turns is the #345 order
      // applied to sources: the source whose best picture is cleanest goes first (a genuinely
      // clean YouTube thumbnail still ranks on its real score), YouTube breaks an equal-density
      // tie (its thumbnails run text, face and logo heavy), and the most recent read breaks the
      // rest. Within a source: cleanest first, then most recent. A source is a run's
      // (source_type, source_ref), as the gallery groups them.
      //
      // ENG-2411 — a read a style set was built from is an example, often another company's posts:
      // never this brand's reference. When those reads cannot be found, nothing scraped is used.
      const exampleRuns = await loadStyleSetSourceRunIds(serviceClient, clientWorkspaceId).catch((error: unknown) => {
        console.warn('[client-image-branding] style set sources unread; scraped pictures are left out:', error instanceof Error ? error.message : error)
        return null
      })
      const scraped = exampleRuns ? usable.filter((r) => !r.ingest_run_id || !exampleRuns.has(r.ingest_run_id)) : []
      const runIds = Array.from(new Set(scraped.map((r) => r.ingest_run_id).filter((id): id is string => Boolean(id))))
      type Run = { id: string; source_type: string | null; source_ref: string | null; created_at: string | null }
      const runsById = new Map<string, Run>()
      if (runIds.length > 0) {
        const { data: runs } = await serviceClient
          .from('brand_kit_ingest_runs')
          .select('id, source_type, source_ref, created_at')
          .in('id', runIds)
        for (const run of (runs ?? []) as Run[]) runsById.set(run.id, run)
      }
      const runOf = (r: Ref) => (r.ingest_run_id ? runsById.get(r.ingest_run_id) : undefined)
      const byRank = (a: { r: Ref; i: number }, b: { r: Ref; i: number }) => density(a.r) - density(b.r) || a.i - b.i
      const buckets = new Map<string, { latestRunAt: string; youtube: boolean; members: Array<{ r: Ref; i: number }> }>()
      scraped.forEach((r, i) => {
        const run = runOf(r)
        const key = run?.source_ref ? `${run.source_type}:${run.source_ref}` : `run:${r.ingest_run_id}`
        const bucket = buckets.get(key) ?? { latestRunAt: '', youtube: run?.source_type === 'youtube', members: [] }
        if (run?.created_at && run.created_at > bucket.latestRunAt) bucket.latestRunAt = run.created_at
        bucket.members.push({ r, i })
        buckets.set(key, bucket)
      })
      const turns = Array.from(buckets.values())
        .map((bucket) => ({ ...bucket, members: bucket.members.sort(byRank) }))
        .sort(
          (a, b) =>
            density(a.members[0].r) - density(b.members[0].r) ||
            (a.youtube ? 1 : 0) - (b.youtube ? 1 : 0) ||
            b.latestRunAt.localeCompare(a.latestRunAt),
        )
      scrapedSources = turns.length
      chosen = []
      for (let round = 0; chosen.length < MAX_REFERENCE_IMAGES; round++) {
        let took = false
        for (const bucket of turns) {
          const next = bucket.members[round]
          if (!next) continue
          chosen.push(next.r)
          took = true
          if (chosen.length === MAX_REFERENCE_IMAGES) break
        }
        if (!took) break
      }
    }
    const paths = chosen.map((r) => r.storage_path)
    if (paths.length > 0) {
      console.log(
        `[client-image-branding] ${paths.length} reference(s) for ${clientWorkspaceId}: ` +
          `${preferred.length > 0 ? 'operator-selected style' : uploaded.length > 0 ? 'uploaded (curated)' : `scraped (text-density ranked, ${scrapedSources} source(s) in turn)`}` +
          `${excludedForText > 0 ? `; ${excludedForText} text-heavy excluded (#345)` : ''}`,
      )
    }

    let brandUrls: string[] = []
    if (paths.length > 0) {
      const { data: signed } = await serviceClient.storage
        .from(BRAND_KIT_BUCKET)
        .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS)
      brandUrls = ((signed ?? []) as Array<{ signedUrl: string | null }>)
        .map((s) => s.signedUrl)
        .filter((u): u is string => Boolean(u))
    }

    // ─── An attached reference is REFERENCE-LED: it takes every slot (Andre, 2026-08-30) ───
    //
    // This REVERSES the original R8/KTD1 rule, which reserved >=1 brand image slot so that
    // "make it like THIS" could never erase the brand look. That reserve was deliberate and its
    // reasoning was sound — for a client whose `visual_identity` was never populated the brand
    // image is the ONLY carrier of their look, because `buildPaletteDirective` returns '' for
    // them. Attaching a reference now genuinely can produce a piece that does not resemble the
    // client. That is the accepted trade: the operator asked for this look, in this conversation,
    // deliberately, and being quietly overruled by a brand slot they cannot see is the worse
    // failure — it is what made an attached reference feel ignored.
    //
    // What an attachment does NOT override is the LOGO. That never travelled through here: it is
    // applied downstream from `theme.brandMarkUrl` with its own `logo` role in the carousel
    // reference manifest, so "everything except the logo" needs no work to hold — but it does need
    // saying, because a future change here must not quietly take the logo with it.
    //
    // Scoped to attachments only. With none, this whole branch is a no-op and the brand selection
    // fills every slot exactly as before, which is every automated run and every chat turn that
    // did not attach anything.
    const adHocRefs = (opts?.adHocReferences ?? []).slice(0, MAX_REFERENCE_IMAGES)
    let adHocUrls: string[] = []
    if (adHocRefs.length > 0) {
      adHocUrls = await signAdHocReferences(serviceClient, adHocRefs)
    }
    // Brand images stand DOWN entirely — they do not merely yield the first slot. Letting them fill
    // the remainder was the same mistake in a smaller form: ONE attachment against THREE brand
    // photos is a majority vote the brand wins, and the operator gets the house look wondering why
    // their reference did nothing. Verified on prod-shaped staging 2026-08-30, where the log read
    // "1 ad-hoc reference(s) LEAD; 3 brand image(s) retained" and 8 of 9 slides came out on-brand.
    // "Supersede" has to mean the others are not in the room.
    const retainedBrandUrls = adHocUrls.length > 0
      ? []
      : brandUrls.slice(0, MAX_REFERENCE_IMAGES)
    if (adHocUrls.length > 0) {
      console.log(
        `[client-image-branding] ${adHocUrls.length} ad-hoc reference(s) LEAD for ${clientWorkspaceId}; ` +
          `${retainedBrandUrls.length} brand image(s) retained; palette directive suppressed`,
      )
    }
    const referenceImageUrls = [...adHocUrls, ...retainedBrandUrls]

    // Reports what the generation ACTUALLY received, not what the kit could have offered: with the
    // slots full of attachments no brand image is conditioning anything, and a tier of 'uploaded'
    // over zero used images would misread every downstream `ref_tier` record.
    const refTier: ClientImageBranding['refTier'] =
      retainedBrandUrls.length === 0
        ? 'none'
        : preferred.length > 0
          ? preferred.every((r) => !r.ingest_run_id) ? 'uploaded' : 'scraped'
          : uploaded.length > 0 ? 'uploaded' : 'scraped'
    return {
      // The palette directive is the brand's OTHER lever — hex palette, photography style, mood,
      // composition. Leaving it on would hand the model the client's colours while its reference
      // images say otherwise, and the operator would get a muddle of both. Replaced rather than
      // blanked: an empty directive leaves the model unguided, where this one names the reference
      // as the source of truth and protects the logo explicitly.
      paletteDirective: adHocUrls.length > 0
        ? REFERENCE_LED_DIRECTIVE
        : buildPaletteDirective(vi, colorOverrides),
      referenceImageUrls,
      refTier,
      adHocCount: adHocUrls.length,
    }
  } catch {
    return empty
  }
}

/**
 * Sign ad-hoc reference paths, preserving input order (priority = slot order). Refs are
 * guard-validated before they are stamped on the run, but the objects are TRANSIENT — the
 * cleanup cron may have expired one between the chat turn and the render. A missing object
 * signs to null and is dropped here: an expired attachment degrades to brand-only references,
 * it never fails the generation.
 */
async function signAdHocReferences(
  serviceClient: SupabaseClient,
  refs: OwnStorageReference[],
): Promise<string[]> {
  const urlByKey = new Map<string, string>()
  const pathsByBucket = new Map<string, string[]>()
  for (const ref of refs) {
    const list = pathsByBucket.get(ref.bucket) ?? []
    list.push(ref.path)
    pathsByBucket.set(ref.bucket, list)
  }
  for (const [bucket, bucketPaths] of pathsByBucket) {
    const { data: signed } = await serviceClient.storage
      .from(bucket)
      .createSignedUrls(bucketPaths, SIGNED_URL_TTL_SECONDS)
    ;((signed ?? []) as Array<{ path?: string | null; signedUrl: string | null }>).forEach((s, i) => {
      const key = `${bucket}/${s.path ?? bucketPaths[i]}`
      if (s.signedUrl) urlByKey.set(key, s.signedUrl)
    })
  }
  const ordered: string[] = []
  for (const ref of refs) {
    const url = urlByKey.get(`${ref.bucket}/${ref.path}`)
    if (url) ordered.push(url)
  }
  return ordered
}

/** Compose the palette/style directive from the visual identity. Length-capped (AI-derived text). */
/**
 * What replaces the brand palette when the operator attached a reference. Named as an instruction
 * rather than left empty so the model is steered, not merely unconstrained.
 */
const REFERENCE_LED_DIRECTIVE =
  'REFERENCE-LED LOOK (the operator attached a reference image for this piece): take the colour '
  + 'palette, typography, composition and mood from the ATTACHED REFERENCE IMAGES, not from this '
  + 'client’s usual brand look — the operator chose this reference deliberately and it wins. The '
  + 'client’s logo is applied separately and must still appear correctly and unaltered.'

function safeColorOverrides(raw: unknown): BrandColorOverrides | null {
  try {
    return parseBrandColorOverrides(raw)
  } catch {
    return null
  }
}

const PROMPT_COLOR_ROLES = ['primary', 'accent', 'background'] as const satisfies readonly BrandColorRole[]

/**
 * ENG-473: operator `color_overrides` win as named roles. Without overrides the detected
 * palette stays a flat list so existing no-override prompts do not change. Fill-in never
 * invents a hex that is not in the detected palette (detectedBrandColorRoles can).
 */
function colourDirectiveLine(
  palette: string[],
  overrides: BrandColorOverrides | null,
): string | null {
  if (!overrides) {
    return palette.length ? `Use this brand colour palette: ${palette.join(', ')}.` : null
  }

  const fill = detectedBrandColorRoles(palette)
  const inPalette = new Set(palette.map((hex) => hex.toLowerCase()))
  const pick = (role: BrandColorRole): string | undefined => {
    const manual = overrides[role] ?? (role === 'accent' ? overrides.primary : undefined)
    if (manual) return manual
    const suggested = fill[role]
    return isBrandHex(suggested) && inPalette.has(suggested.toLowerCase()) ? suggested : undefined
  }

  const roles: string[] = []
  const seen = new Set<string>()
  for (const role of PROMPT_COLOR_ROLES) {
    const hex = pick(role)
    if (!hex || seen.has(hex)) continue
    seen.add(hex)
    roles.push(`${role} ${hex}`)
  }
  const text = overrides.text
  if (text && !seen.has(text)) roles.push(`text ${text}`)

  if (roles.length) return `Use these brand colour roles: ${roles.join(', ')}.`
  return palette.length ? `Use this brand colour palette: ${palette.join(', ')}.` : null
}

function buildPaletteDirective(
  vi: VisualIdentity | null,
  overrides: BrandColorOverrides | null,
): string {
  if (!vi && !overrides) return ''
  const cap = (s: string, n = 200) => s.trim().slice(0, n)
  const parts: string[] = []

  const palette = (vi?.palette ?? []).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 6)
  const colourLine = colourDirectiveLine(palette, overrides)
  if (colourLine) parts.push(colourLine)
  if (vi?.photography_style?.trim()) parts.push(`Photography style: ${cap(vi.photography_style)}.`)
  if (vi?.mood?.trim()) parts.push(`Mood: ${cap(vi.mood)}.`)
  if (vi?.composition?.trim()) parts.push(`Composition: ${cap(vi.composition)}.`)

  if (parts.length === 0) return ''
  return `BRAND LOOK (match this client's visual identity): ${parts.join(' ')}`
}
