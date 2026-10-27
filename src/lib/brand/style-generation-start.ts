/**
 * ENG-1543 — start a round, or save an example as-is. The workflow is enqueued by the route so
 * this file is not imported by the workflow (that would be a cycle).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { normaliseSetName, createReferenceSet, loadReferenceSet, type ReferenceSet } from '@/lib/brand/reference-sets'
import type { StartFromExampleBody, StartStyleGenerationBody, StyleGenerationInputs } from '@/lib/brand/style-generation-contract'
import { roundTrendFormats } from '@/lib/brand/style-trend-library'
import { suggestTrendFormatsForBrand } from '@/lib/brand/style-trend-suggest'
import { findRunningReelRound, releaseStaleReelRound } from '@/lib/brand/reel-style-round'
import { ALREADY_RUNNING, StyleRoundRefusal, alreadyRunning, releaseStaleRound } from '@/lib/brand/style-generation-run'
import { findRunningStyleGeneration, insertStyleGeneration } from '@/lib/brand/style-generation-store'
import { quoteStyleRound } from '@/lib/usage/style-set-billing'

const NOT_SAVED = 'Save that Instagram post as a style set first, then choose it here.'

/** The ways one post's link is written: as pasted, and as the scraper stores it (`/p/<code>/`, no query). */
export function instagramLinkForms(link: string): string[] {
  const forms = new Set([link.trim()])
  try {
    const url = new URL(link.trim())
    const code = /\/(?:p|reel|tv)\/([\w-]+)/.exec(url.pathname)?.[1]
    if (/(^|\.)instagram\.com$/i.test(url.hostname) && code) {
      forms.add(`https://www.instagram.com/p/${code}/`)
      forms.add(`https://www.instagram.com/reel/${code}/`)
    }
  } catch {
    // Not a URL: only the pasted text can match.
  }
  return [...forms]
}

/** The style set an Instagram post was saved as, whichever way its link was pasted. */
async function setForInstagramLink(service: SupabaseClient, workspaceId: string, link: string): Promise<ReferenceSet> {
  const { data, error } = await service
    .from('brand_kit_reference_sets')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .in('source_post_url', instagramLinkForms(link))
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`reference sets: could not look the post up: ${error.message}`)
  const set = data ? await loadReferenceSet(service, workspaceId, (data as { id: string }).id) : null
  if (!set) throw new StyleRoundRefusal(NOT_SAVED, 404)
  return set
}

async function brandKitId(service: SupabaseClient, workspaceId: string): Promise<string> {
  const { data, error } = await service
    .from('client_workspaces')
    .select('brand_kit_id')
    .eq('id', workspaceId)
    .maybeSingle()
  if (error) throw new Error(`style generations: could not read the brand kit: ${error.message}`)
  const id = (data as { brand_kit_id?: string | null } | null)?.brand_kit_id
  if (!id) throw new StyleRoundRefusal('The brand kit was not found', 404)
  return id
}

export async function saveExampleAsIs(
  service: SupabaseClient,
  workspaceId: string,
  source: StartFromExampleBody['source'],
): Promise<{ referenceSetId: string; created: boolean }> {
  const kit = await brandKitId(service, workspaceId)
  if (source.referenceSetId) {
    const set = await loadReferenceSet(service, workspaceId, source.referenceSetId)
    if (!set) throw new StyleRoundRefusal('That style set was not found', 404)
    return { referenceSetId: set.id, created: false }
  }
  if (source.instagramPostUrl) {
    const set = await setForInstagramLink(service, workspaceId, source.instagramPostUrl)
    return { referenceSetId: set.id, created: false }
  }
  const name = normaliseSetName('Uploaded example') ?? 'Uploaded example'
  const set = await createReferenceSet(service, {
    workspaceId,
    brandKitId: kit,
    name,
    origin: 'upload',
    assetIds: source.assetIds ?? [],
  })
  return { referenceSetId: set.id, created: true }
}

export async function openStyleRound(
  service: SupabaseClient,
  input: {
    workspaceId: string
    actorUserId: string
    body: StartStyleGenerationBody
    now?: number
  },
): Promise<{ id: string; quote: StyleGenerationInputs['quote'] }> {
  const now = input.now ?? Date.now()
  const running = await findRunningStyleGeneration(service, input.workspaceId)
  if (running && !(await releaseStaleRound(service, running, now))) throw alreadyRunning(running.id)
  // ENG-1548 — one round of either kind per brand: a reel round blocks a picture round too.
  const reel = await findRunningReelRound(service, input.workspaceId)
  if (reel && !(await releaseStaleReelRound(service, reel, now))) throw alreadyRunning(reel.id)
  const body = input.body
  // ENG-1550 — a trends round: the formats picked, then suggestions until there are five.
  const trends = body.mode === 'trends'
    ? roundTrendFormats(body.source.trendFormatIds ?? [], (await suggestTrendFormatsForBrand(service, input.workspaceId)).formatIds)
    : null
  const source = body.mode === 'trends' ? null : body.source
  // A link is checked here, before the round exists: an unsaved post must not cost a wait.
  const linkedSet = source && !source.referenceSetId && !source.assetIds?.length && source.instagramPostUrl
    ? await setForInstagramLink(service, input.workspaceId, source.instagramPostUrl)
    : null
  const quote = await quoteStyleRound(service, {
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    now: input.now,
  })
  if (quote.blocked) throw new StyleRoundRefusal(quote.blocked.message, 429)
  const kit = await brandKitId(service, input.workspaceId)
  const inputs: StyleGenerationInputs = {
    version: 1,
    mode: trends ? 'trends' : 'make_it_mine',
    ...(trends ? { trends: { formatIds: trends.formatIds, filled: trends.filled } } : {}),
    kind: 'image_carousel',
    stage: 'reading',
    approved: false,
    source: {
      referenceSetId: source?.referenceSetId ?? linkedSet?.id ?? null,
      assetIds: source?.assetIds,
      instagramPostUrl: source?.instagramPostUrl ?? null,
    },
    reference: null,
    brand: null,
    story: null,
    layout: [],
    reading: null,
    quote: {
      usageCents: quote.usageCents,
      minutes: quote.minutes,
      roundsLeftThisWeek: Math.max(0, quote.roundsLeftThisWeek - 1),
    },
    runOnA47: body.runOnA47 === true,
    error: null,
  }
  const round = await insertStyleGeneration(service, {
    workspaceId: input.workspaceId,
    brandKitId: kit,
    actorUserId: input.actorUserId,
    inputs,
    paidBy: quote.billing.paidBy,
    billingPublisherId: quote.billing.billingPublisherId,
    a47Reason: quote.billing.a47Reason,
  })
  if (!round) {
    const other = await findRunningStyleGeneration(service, input.workspaceId) ?? await findRunningReelRound(service, input.workspaceId)
    throw other ? alreadyRunning(other.id) : new StyleRoundRefusal(ALREADY_RUNNING, 409)
  }
  return { id: round.id, quote: inputs.quote }
}
