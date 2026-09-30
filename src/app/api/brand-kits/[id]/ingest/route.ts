import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'
import { isApifyConfigured, normalizeInstagramUsername, startIngest } from '@/lib/ingest/apify'
import { extractWebsiteBrand, type WebsiteBrandSignal } from '@/lib/ingest/website'
import {
  mergeWebsiteIntoIdentity,
  visualIdentityFromWebsite,
} from '@/lib/ingest/visual-identity-from-website'
import { publicBaseUrl } from '@/lib/net/public-base-url'
import { mirrorAll, mirrorRunUpdate, type MirrorInput } from '@/lib/ingest/mirror-images'
import { canonicalInstagramPostUrl, isInstagramReelUrl, resolveSocialPostMedia } from '@/lib/ingest/social-post-media'
import {
  findReferenceSetByPostUrl,
  materialiseCarouselSet,
  ReferenceSetError,
  selectReferenceSetAsStyle,
  type ReferenceSet,
} from '@/lib/brand/reference-sets'

/**
 * POST /api/brand-kits/[id]/ingest
 *
 * Start brand-kit ingestion from Instagram/YouTube or website.
 */

export const maxDuration = 60

const bodySchema = z.object({
  sourceType: z.enum(['instagram', 'instagram_post', 'youtube', 'website']),
  sourceRef: z.string().trim().min(1).max(500),
})

/** ENG-787 — what the Look screen says when a reel link is pasted as a style. Refused for free. */
export const REEL_REFUSAL = "Reels can't be a style. Paste a photo or carousel post."
/** A `/p/` link that turns out to be a single video, found out after the (bounded, ≤ $0.05) read. */
export const VIDEO_POST_REFUSAL = 'That post is a video, not a photo or carousel — it can\'t be a style.'

interface RouteOutcome {
  alreadyRunning?: boolean
  runId?: string
  ingestRunId?: string
  externalRunId?: string
  sourceType?: 'website' | 'instagram_post'
  status?: 'completed' | 'failed' | 'partial'
  itemCount?: number
  websiteSignal?: PersistedWebsiteSignal
  error?: string
  /** ENG-787 — the set a post link became, selected as the style. */
  set?: ReferenceSet
  /** ENG-787 — the same post pasted again: the set that already existed was re-selected, nothing paid. */
  reused?: boolean
  /** ENG-787 — how many slides were a video, kept as their cover frame. */
  videoCoverCount?: number
  /** ENG-787 — the roles nobody holds after the pull (the screen warns; the renderer falls back). */
  missingRoles?: string[]
  /** ENG-787 — the HTTP status a synchronous read answers with. */
  httpStatus?: number
}

/**
 * What lands in `brand_kits.visual_identity.website_signal`.
 *
 * `logoUrl` is persisted (the Brand Book's Look chapter and its PDF cover render it), but the
 * site chose that string: `findLogo` resolves whatever the page declared, and `new URL()` happily
 * returns `javascript:` or `data:` unchanged. Anything but http(s) is dropped at this boundary
 * rather than at each of the surfaces that render it.
 */
type PersistedWebsiteSignal = WebsiteBrandSignal

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: brandKitId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid ingest request' }, { status: 400 })
  }

  let actorSourceRef = parsed.data.sourceRef
  let sourceRef = parsed.data.sourceRef

  if (parsed.data.sourceType === 'instagram') {
    try {
      actorSourceRef = normalizeInstagramUsername(parsed.data.sourceRef)
    } catch (error) {
      return NextResponse.json({ error: (error as Error).message }, { status: 400 })
    }
  } else if (parsed.data.sourceType === 'instagram_post') {
    // ENG-787 — a reel is refused before anything is paid for; only a `/p/<code>` link goes on.
    if (isInstagramReelUrl(parsed.data.sourceRef) || isInstagramReelUrl(`https://${parsed.data.sourceRef}`)) {
      return NextResponse.json({ error: REEL_REFUSAL }, { status: 400 })
    }
    const canonical = canonicalInstagramPostUrl(parsed.data.sourceRef)
    if (!canonical) {
      return NextResponse.json({ error: 'Paste one Instagram post link, like instagram.com/p/… (a photo or a carousel).' }, { status: 400 })
    }
    sourceRef = canonical
    actorSourceRef = canonical
  } else if (parsed.data.sourceType === 'website') {
    const prefixed = /^https?:\/\//i.test(parsed.data.sourceRef.trim())
      ? parsed.data.sourceRef.trim()
      : `https://${parsed.data.sourceRef.trim()}`

    try {
      new URL(prefixed)
    } catch {
      return NextResponse.json({ error: 'Enter a valid website URL.' }, { status: 400 })
    }

    sourceRef = prefixed
  }

  if (parsed.data.sourceType !== 'website' && !isApifyConfigured()) {
    return NextResponse.json(
      { error: 'Ingestion is not configured (APIFY_TOKEN is unset).' },
      { status: 503 },
    )
  }

  const webhookSecret = process.env.APIFY_WEBHOOK_SECRET
  // A post link is read synchronously in the route (as a website is); no webhook is involved.
  if (parsed.data.sourceType !== 'website' && parsed.data.sourceType !== 'instagram_post' && !webhookSecret) {
    return NextResponse.json(
      { error: 'Ingestion is not configured (APIFY_WEBHOOK_SECRET is unset).' },
      { status: 503 },
    )
  }

  const service = await createServiceClient()
  const externalDenial = await forbidIfExternal(service, user.id)
  if (externalDenial) return externalDenial

  const { data: kit } = await service
    .from('brand_kits')
    .select('id, client_workspace_id, publisher_id')
    .eq('id', brandKitId)
    .maybeSingle()

  if (!kit) return NextResponse.json({ error: 'Brand kit not found' }, { status: 404 })

  const scopedKit = kit as { client_workspace_id: string | null; publisher_id: string | null }
  const clientWorkspaceId = scopedKit.client_workspace_id
  if (clientWorkspaceId) {
    const actor = await resolveWorkspaceActor(clientWorkspaceId, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
  } else if (scopedKit.publisher_id !== user.id) {
    // Legacy personal kits predate workspace scoping. The service client bypasses RLS, so retain
    // the old publisher ownership boundary here and conceal whether a cross-user kit exists.
    return NextResponse.json({ error: 'Brand kit not found' }, { status: 404 })
  }

  /**
   * ENG-477 — the lease is per SOURCE, not per kit.
   *
   * It used to be keyed on the brand kit alone, and the only invariant it protects is one row down
   * from that: the in-flight check and the INSERT below both filter by `source_type`, so a website
   * read and an Instagram read can never conflict with each other. Keying them together made them
   * conflict anyway — the loser got a 409 and, because the run row is inserted INSIDE the lease,
   * left no row for the board to show or retry. A client with both a website and an Instagram
   * (the normal case) could not be onboarded at all.
   *
   * The intake works around this by kicking the two reads one after the other, but that is only
   * the intake. The board's "Try again" button kicks its own read at a moment nobody controls, and
   * a website read holds the lease for its ENTIRE synchronous fetch-and-derive — so a retry landing
   * in that window hit the same dead end. Serialising callers cannot fix a key that is wider than
   * what it guards; narrowing the key can, and does it for every caller at once.
   *
   * Same source type still contends, which is exactly the duplicate this exists to refuse.
   */
  // ENG-787 — the same post pasted again costs nothing: the set it made is re-selected. Checked
  // BEFORE the lease and the run row, so a repeat leaves no run behind.
  if (parsed.data.sourceType === 'instagram_post' && clientWorkspaceId) {
    const existing = await findReferenceSetByPostUrl(service, clientWorkspaceId, sourceRef)
    if (existing) {
      try {
        const selected = await selectReferenceSetAsStyle(service, clientWorkspaceId, existing.id)
        return NextResponse.json({
          sourceType: 'instagram_post',
          status: 'completed',
          reused: true,
          set: selected.set,
          itemCount: selected.set.items.length,
          missingRoles: selected.selection.missingRoles,
        })
      } catch (error) {
        if (error instanceof ReferenceSetError) return NextResponse.json({ error: error.message }, { status: error.status })
        throw error
      }
    }
  }
  if (parsed.data.sourceType === 'instagram_post' && !clientWorkspaceId) {
    return NextResponse.json({ error: 'A post link needs a client workspace' }, { status: 400 })
  }

  const outcome = await withAdvisoryLock(
    service,
    hashLockKey(`brand-kit-ingest:${brandKitId}:${parsed.data.sourceType}`),
    async () => {
      const { data: inFlight } = await service
        .from('brand_kit_ingest_runs')
        .select('id')
        .eq('brand_kit_id', brandKitId)
        .eq('source_type', parsed.data.sourceType)
        .in('status', ['running', 'ingesting'])
        .limit(1)
        .maybeSingle()

      if (inFlight) {
        return { alreadyRunning: true, runId: (inFlight as { id: string }).id } as const
      }

      const { data: run, error: insertError } = await service
        .from('brand_kit_ingest_runs')
        .insert({
          brand_kit_id: brandKitId,
          client_workspace_id: clientWorkspaceId,
          actor_user_id: user.id,
          source_type: parsed.data.sourceType,
          source_ref: sourceRef,
          status: 'running',
        })
        .select('id')
        .single()

      if (insertError || !run) {
        throw new Error(`Failed to record ingest run: ${insertError?.message}`)
      }

      if (parsed.data.sourceType === 'website') {
        return await completeWebsiteIngest(service, brandKitId, run.id, sourceRef)
      }
      if (parsed.data.sourceType === 'instagram_post') {
        return await completePostLinkIngest(service, {
          brandKitId,
          workspaceId: clientWorkspaceId as string,
          actorUserId: user.id,
          ingestRunId: run.id,
          postUrl: sourceRef,
        })
      }

      try {
        const started = await startIngest({
          sourceType: parsed.data.sourceType,
          sourceRef: actorSourceRef,
          webhookUrl: `${publicBaseUrl()}/api/webhook/apify`,
          webhookSecret: webhookSecret as string,
        })

        await service
          .from('brand_kit_ingest_runs')
          .update({
            external_run_id: started.externalRunId,
            actor_id: started.actorId,
            updated_at: new Date().toISOString(),
          })
          .eq('id', run.id)

        return { ingestRunId: run.id, externalRunId: started.externalRunId }
      } catch (e) {
        await service
          .from('brand_kit_ingest_runs')
          .update({
            status: 'failed',
            failure_reason: 'actor_start_failed',
            updated_at: new Date().toISOString(),
          })
          .eq('id', run.id)
        throw e
      }
    },
  )

  if (!outcome.acquired) {
    return NextResponse.json(
      { error: 'Another request for this brand kit is in progress. Try again in a moment.' },
      { status: 409 },
    )
  }

  const result = outcome.result as RouteOutcome

  if (result.alreadyRunning) {
    return NextResponse.json(
      {
        error: 'An ingest is already running for this brand kit. Wait for it to finish.',
        ingestRunId: result.runId,
      },
      { status: 409 },
    )
  }

  if (result.sourceType === 'website') {
    return NextResponse.json(result, {
      status: result.status === 'completed' ? 200 : 502,
    })
  }
  if (result.sourceType === 'instagram_post') {
    const { httpStatus, ...body } = result
    return NextResponse.json(body, { status: httpStatus ?? (result.status === 'failed' ? 502 : 200) })
  }

  return NextResponse.json(result, { status: 202 })
}

async function completeWebsiteIngest(
  service: Awaited<ReturnType<typeof createServiceClient>>,
  brandKitId: string,
  ingestRunId: string,
  sourceRef: string,
): Promise<RouteOutcome> {
  try {
    const websiteSignal = persistedWebsiteSignal(await extractWebsiteBrand(sourceRef))
    const itemCount = websiteSignal.colors.length

    const { data: kit } = await service
      .from('brand_kits')
      .select('visual_identity')
      .eq('id', brandKitId)
      .maybeSingle()

    const currentIdentity = asRecord((kit as { visual_identity?: unknown } | null)?.visual_identity)

    /**
     * ENG-477 — DERIVE a visual identity here, not just stash the raw signal.
     *
     * This used to store `website_signal` and stop. The vision pass that produces `palette` and
     * `typography` runs only over MIRRORED IMAGES (`store-visual-identity.ts` returns early on
     * `assets.length === 0`), so a client with a website and no Instagram ended up with a brand kit
     * that had read their site and learned nothing from it.
     *
     * Measured on prod 2026-09-01: four of fourteen kits were in exactly that state — and they are
     * the same four whose missing `palette` crashed the editorial guideline.
     *
     * `mergeWebsiteIntoIdentity` fills gaps only, so a client who also has Instagram keeps the
     * richer reading. And the derivation supplies only what a stylesheet honestly knows — colours
     * and typefaces. Composition, mood, photography and subjects stay empty rather than being
     * guessed at from CSS.
     */
    const derived = mergeWebsiteIntoIdentity(
      currentIdentity as Parameters<typeof mergeWebsiteIntoIdentity>[0],
      visualIdentityFromWebsite(websiteSignal),
    )

    const { error: identityUpdateError } = await service
      .from('brand_kits')
      .update({
        visual_identity: {
          ...derived,
          website_signal: websiteSignal,
        },
        updated_at: new Date().toISOString(),
      })
      .eq('id', brandKitId)
    if (identityUpdateError) {
      throw new Error(`Failed to store website brand signal: ${identityUpdateError.message}`)
    }

    const { error: runUpdateError } = await service
      .from('brand_kit_ingest_runs')
      .update({
        status: 'completed',
        failure_reason: null,
        item_count: itemCount,
        updated_at: new Date().toISOString(),
      })
      .eq('id', ingestRunId)
    if (runUpdateError) {
      throw new Error(`Failed to complete website ingest: ${runUpdateError.message}`)
    }

    return {
      ingestRunId,
      sourceType: 'website',
      status: 'completed',
      itemCount,
      websiteSignal,
    }
  } catch (error) {
    await service
      .from('brand_kit_ingest_runs')
      .update({
        status: 'failed',
        failure_reason: 'website_extract_failed',
        item_count: 0,
        updated_at: new Date().toISOString(),
      })
      .eq('id', ingestRunId)

    return {
      ingestRunId,
      sourceType: 'website',
      status: 'failed',
      itemCount: 0,
      error: error instanceof Error ? error.message : 'Website extraction failed.',
    }
  }
}

/**
 * ENG-787 — one Instagram post, read synchronously with the chat's bounded single-post reader
 * (`apify/instagram-scraper`, one result, 75 s wait, ≤ $0.05), mirrored under this run so every
 * slide gets a `brand_kit_asset_sources` row with its position, made into a set, and selected as
 * the style. A video slide inside a carousel is kept as its cover frame (Andre's decision 03); a
 * post that is itself a video is refused after the read (the row is the only way to know).
 *
 * Text density is not scored here: a set member is never switched off by the grader (ENG-788),
 * so the read would only be spend.
 */
async function completePostLinkIngest(
  service: Awaited<ReturnType<typeof createServiceClient>>,
  input: { brandKitId: string; workspaceId: string; actorUserId: string; ingestRunId: string; postUrl: string },
): Promise<RouteOutcome> {
  const fail = async (failureReason: string, error: string, httpStatus: number): Promise<RouteOutcome> => {
    await service
      .from('brand_kit_ingest_runs')
      .update({ status: 'failed', failure_reason: failureReason, item_count: 0, updated_at: new Date().toISOString() })
      .eq('id', input.ingestRunId)
    return { ingestRunId: input.ingestRunId, sourceType: 'instagram_post', status: 'failed', itemCount: 0, error, httpStatus }
  }
  try {
    const costs: Array<{ cost_usd: number }> = []
    // The chat's own cost sink writes `workspace_cost_ledger`; the run row records the same number.
    const sink = {
      service: {
        from: (table: string) => ({
          insert: async (row: { cost_usd?: number }) => {
            if (typeof row.cost_usd === 'number') costs.push({ cost_usd: row.cost_usd })
            return service.from(table).insert(row)
          },
        }),
      } as unknown as Awaited<ReturnType<typeof createServiceClient>>,
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
    }
    const media = await resolveSocialPostMedia(input.postUrl, sink)
    const costUsd = costs.reduce((total, row) => total + row.cost_usd, 0)
    if (costs.length > 0) {
      await service.from('brand_kit_ingest_runs').update({ cost_usd: costUsd }).eq('id', input.ingestRunId)
    }
    if (!media) return fail('private_or_unavailable', 'That post could not be read — it may be private or unavailable.', 502)
    if (media.kind === 'video') return fail('not_a_photo_post', VIDEO_POST_REFUSAL, 400)

    const slides = media.slides
      .map((slide) => (slide.kind === 'image'
        ? { url: slide.url, fromVideo: false }
        : slide.posterUrl ? { url: slide.posterUrl, fromVideo: true } : null))
      .filter((slide): slide is { url: string; fromVideo: boolean } => slide !== null)
    if (slides.length === 0) return fail('no_images', 'That post has no picture to use as a style.', 400)
    const videoCoverCount = slides.filter((slide) => slide.fromVideo).length

    const inputs: MirrorInput[] = slides.map((slide, index) => ({
      brandKitId: input.brandKitId,
      clientWorkspaceId: input.workspaceId,
      ingestRunId: input.ingestRunId,
      sourceUrl: slide.url,
      kind: 'image',
      caption: media.caption ?? null,
      sourceType: 'instagram_post',
      sourcePostUrl: input.postUrl,
      sourcePostKey: input.postUrl,
      sourceTimestamp: media.postedAt ?? null,
      slideIndex: index,
      slideCount: slides.length,
    }))
    const mirrored = await mirrorAll(service, inputs)
    const runUpdate = mirrorRunUpdate(mirrored)
    await service
      .from('brand_kit_ingest_runs')
      .update({ ...runUpdate, item_count: slides.length, updated_at: new Date().toISOString() })
      .eq('id', input.ingestRunId)
    if (mirrored.mirrored + mirrored.reused === 0) {
      return fail('mirror_failed', 'The post was read but none of its pictures could be saved.', 502)
    }

    const when = media.postedAt ? new Date(media.postedAt) : new Date()
    const name = `${media.authorHandle ?? 'Instagram post'} · ${when.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][when.getUTCMonth()]}`
    const made = await materialiseCarouselSet(service, {
      workspaceId: input.workspaceId,
      brandKitId: input.brandKitId,
      ingestRunId: input.ingestRunId,
      postKey: input.postUrl,
      name,
      origin: 'instagram_post',
    })
    const selected = await selectReferenceSetAsStyle(service, input.workspaceId, made.set.id)
    return {
      ingestRunId: input.ingestRunId,
      sourceType: 'instagram_post',
      status: runUpdate.status,
      itemCount: slides.length,
      set: selected.set,
      reused: false,
      videoCoverCount,
      missingRoles: selected.selection.missingRoles,
      httpStatus: 200,
    }
  } catch (error) {
    console.error('[brand-kit/ingest] post link read failed:', error)
    return fail('post_read_failed', error instanceof Error ? error.message : 'The post could not be read.', 502)
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function persistedWebsiteSignal(signal: WebsiteBrandSignal): PersistedWebsiteSignal {
  return {
    url: signal.url,
    title: signal.title,
    description: signal.description,
    colors: signal.colors,
    fonts: signal.fonts,
    logoUrl: safeLogoUrl(signal.logoUrl),
    tokens: signal.tokens,
    extracted_at: signal.extracted_at,
  }
}

function safeLogoUrl(candidate: string | null): string | null {
  if (!candidate) return null
  try {
    const parsed = new URL(candidate)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    return null
  }
}
