/**
 * ENG-1543 — start a round, or save an example as-is. The workflow is enqueued by the route so
 * this file is not imported by the workflow (that would be a cycle).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { normaliseSetName, createReferenceSet, findReferenceSetByPostUrl, loadReferenceSet } from '@/lib/brand/reference-sets'
import type { StartStyleGenerationBody, StyleGenerationInputs } from '@/lib/brand/style-generation-contract'
import { StyleRoundRefusal } from '@/lib/brand/style-generation-run'
import { findRunningStyleGeneration, insertStyleGeneration } from '@/lib/brand/style-generation-store'
import { quoteStyleRound } from '@/lib/usage/style-set-billing'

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
  source: StartStyleGenerationBody['source'],
): Promise<{ referenceSetId: string; created: boolean }> {
  const kit = await brandKitId(service, workspaceId)
  if (source.referenceSetId) {
    const set = await loadReferenceSet(service, workspaceId, source.referenceSetId)
    if (!set) throw new StyleRoundRefusal('That style set was not found', 404)
    return { referenceSetId: set.id, created: false }
  }
  if (source.instagramPostUrl) {
    const set = await findReferenceSetByPostUrl(service, workspaceId, source.instagramPostUrl)
    if (!set) throw new StyleRoundRefusal('Save that Instagram post as a style set first, then choose it here.', 404)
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
  const running = await findRunningStyleGeneration(service, input.workspaceId)
  if (running) throw new StyleRoundRefusal('A style round is already running for this brand.', 409)
  const quote = await quoteStyleRound(service, {
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    now: input.now,
  })
  if (quote.blocked) throw new StyleRoundRefusal(quote.blocked.message, 429)
  const kit = await brandKitId(service, input.workspaceId)
  const inputs: StyleGenerationInputs = {
    version: 1,
    mode: 'make_it_mine',
    kind: 'image_carousel',
    stage: 'reading',
    approved: false,
    source: {
      referenceSetId: input.body.source.referenceSetId ?? null,
      assetIds: input.body.source.assetIds,
      instagramPostUrl: input.body.source.instagramPostUrl ?? null,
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
    runOnA47: input.body.runOnA47 === true,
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
  if (!round) throw new StyleRoundRefusal('A style round is already running for this brand.', 409)
  return { id: round.id, quote: inputs.quote }
}
