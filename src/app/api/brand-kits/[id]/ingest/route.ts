import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'
import { isApifyConfigured, normalizeInstagramUsername, startIngest } from '@/lib/ingest/apify'
import { extractWebsiteBrand, type WebsiteBrandSignal } from '@/lib/ingest/website'
import {
  mergeWebsiteIntoIdentity,
  visualIdentityFromWebsite,
} from '@/lib/ingest/visual-identity-from-website'
import { publicBaseUrl } from '@/lib/net/public-base-url'

/**
 * POST /api/brand-kits/[id]/ingest
 *
 * Start brand-kit ingestion from Instagram/YouTube or website.
 */

export const maxDuration = 60

const bodySchema = z.object({
  sourceType: z.enum(['instagram', 'youtube', 'website']),
  sourceRef: z.string().trim().min(1).max(500),
})

interface RouteOutcome {
  alreadyRunning?: boolean
  runId?: string
  ingestRunId?: string
  externalRunId?: string
  sourceType?: 'website'
  status?: 'completed' | 'failed'
  itemCount?: number
  websiteSignal?: PersistedWebsiteSignal
  error?: string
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
  if (parsed.data.sourceType !== 'website' && !webhookSecret) {
    return NextResponse.json(
      { error: 'Ingestion is not configured (APIFY_WEBHOOK_SECRET is unset).' },
      { status: 503 },
    )
  }

  const service = await createServiceClient()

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
