/**
 * ENG-1543 — start a round, or save an example as-is. The workflow is enqueued by the route so
 * this file is not imported by the workflow (that would be a cycle).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { normaliseSetName, createReferenceSet, keepOneOffSet, loadReferenceSet, type ReferenceSet } from '@/lib/brand/reference-sets'
import { REEL_REFUSAL, instagramLinkForms, savePostLinkAsSet } from '@/lib/brand/instagram-post-set'
import { canonicalInstagramPostUrl, isInstagramReelUrl } from '@/lib/ingest/social-post-media'
import type { StartFromExampleBody, StartStyleGenerationBody, StyleGenerationInputs, StyleRoundStartInfo } from '@/lib/brand/style-generation-contract'
import { roundTrendFormats } from '@/lib/brand/style-trend-library'
import { suggestTrendFormatsForBrand } from '@/lib/brand/style-trend-suggest'
import { findRunningReelRound, reelRoundIsStale, releaseStaleReelRound } from '@/lib/brand/reel-style-round'
import { ALREADY_RUNNING, StyleRoundRefusal, alreadyRunning, releaseStaleRound } from '@/lib/brand/style-generation-run'
import { findRunningStyleGeneration, insertStyleGeneration } from '@/lib/brand/style-generation-store'
import { NO_APPROVED_POST, loadPreviewStory } from '@/lib/brand/style-preview-story'
import { quoteStyleRound } from '@/lib/usage/style-set-billing'

const NOT_A_POST = 'Paste a link to an Instagram photo or carousel post.'

// ENG-1893 — moved beside the post reader, which the chat's copied look shares.
export { instagramLinkForms }

/** The style set an Instagram post was saved as, whichever way its link was pasted. Null when it is not saved. */
async function savedSetForLink(service: SupabaseClient, workspaceId: string, link: string): Promise<ReferenceSet | null> {
  const { data, error } = await service
    .from('brand_kit_reference_sets')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .in('source_post_url', instagramLinkForms(link))
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`reference sets: could not look the post up: ${error.message}`)
  return data ? await loadReferenceSet(service, workspaceId, (data as { id: string }).id) : null
}

/**
 * ENG-1760 — the set for a pasted post: the saved one, else the post read now and saved as a set
 * (as the Look screen's link does, ≤ $0.05, up to about a minute), without making it the brand's
 * style. A reel link, a video post or a private post is refused in words.
 */
async function setForInstagramLink(
  service: SupabaseClient,
  input: { workspaceId: string; actorUserId: string; link: string; saved?: ReferenceSet | null },
): Promise<ReferenceSet> {
  const saved = input.saved !== undefined ? input.saved : await savedSetForLink(service, input.workspaceId, input.link)
  if (saved) return saved
  const withScheme = /^https?:\/\//i.test(input.link.trim()) ? input.link.trim() : `https://${input.link.trim()}`
  if (isInstagramReelUrl(withScheme)) throw new StyleRoundRefusal(REEL_REFUSAL, 400)
  const postUrl = canonicalInstagramPostUrl(input.link)
  if (!postUrl) throw new StyleRoundRefusal(NOT_A_POST, 400)
  const read = await savePostLinkAsSet(service, {
    brandKitId: await brandKitId(service, input.workspaceId),
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    postUrl,
  })
  if (!read.ok) throw new StyleRoundRefusal(read.error, read.httpStatus)
  return read.set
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
  actorUserId: string,
): Promise<{ referenceSetId: string; created: boolean }> {
  const kit = await brandKitId(service, workspaceId)
  if (source.referenceSetId) {
    const set = await loadReferenceSet(service, workspaceId, source.referenceSetId)
    if (!set) throw new StyleRoundRefusal('That style set was not found', 404)
    // ENG-1893 — saving a look copied in chat as it is keeps it: it shows among the brand's sets.
    await keepOneOffSet(service, workspaceId, set)
    return { referenceSetId: set.id, created: false }
  }
  if (source.instagramPostUrl) {
    const saved = await savedSetForLink(service, workspaceId, source.instagramPostUrl)
    if (saved) {
      await keepOneOffSet(service, workspaceId, saved)
      return { referenceSetId: saved.id, created: false }
    }
    const set = await setForInstagramLink(service, { workspaceId, actorUserId, link: source.instagramPostUrl, saved: null })
    return { referenceSetId: set.id, created: true }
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

/**
 * ENG-1782 — the price and rounds left before Start. Only reads: no round, no hold. A running reel
 * round blocks too (one round of either kind per brand); the screen shows a running picture round itself.
 */
export async function styleRoundStartInfo(service: SupabaseClient, workspaceId: string, actorUserId: string, now: number = Date.now()): Promise<StyleRoundStartInfo> {
  const [quote, reel, story] = await Promise.all([
    quoteStyleRound(service, { workspaceId, actorUserId, now }),
    findRunningReelRound(service, workspaceId),
    loadPreviewStory(service, workspaceId),
  ])
  const reelRunning = reel && !reelRoundIsStale(reel, now)
  // ENG-2510 — a picture round is previewed on an approved post: with none, say so before Paint.
  const needsApprovedPost = !quote.blocked && !story
  return {
    quote: { usageCents: quote.usageCents, minutes: quote.minutes, roundsLeftThisWeek: quote.roundsLeftThisWeek, resetsAt: quote.resetsAt },
    blocked: quote.blocked?.message ?? (needsApprovedPost ? NO_APPROVED_POST : reelRunning ? REEL_ROUND_RUNNING : null),
    ...(needsApprovedPost ? { needsApprovedPost: true } : {}),
  }
}

export const REEL_ROUND_RUNNING = 'A reel style round is running for this brand. Start this one when it finishes.'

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
  // A link is looked up before the round exists; a post that is not saved yet is read and saved only
  // once the round is allowed (a blocked round must not cost a read).
  const link = source && !source.referenceSetId && !source.assetIds?.length && source.instagramPostUrl ? source.instagramPostUrl : null
  const savedForLink = link ? await savedSetForLink(service, input.workspaceId, link) : null
  const quote = await quoteStyleRound(service, {
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    now: input.now,
  })
  if (quote.blocked) throw new StyleRoundRefusal(quote.blocked.message, 429)
  // ENG-2510 — the round would stop at its reading with no approved post to preview on; refuse it
  // here, before a pasted post is read or a round is counted.
  if (!(await loadPreviewStory(service, input.workspaceId))) throw new StyleRoundRefusal(NO_APPROVED_POST, 400)
  const linkedSet = link ? await setForInstagramLink(service, { workspaceId: input.workspaceId, actorUserId: input.actorUserId, link, saved: savedForLink }) : null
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
    ...(body.mode !== 'trends' && body.paintAfterReading ? { paintAfterReading: true } : {}),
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
