import { z } from 'zod'

import { ARTICLE_ID_RESCUE_REASONS } from '@/lib/agent/durable/message-store'
import { ARTICLE_LENGTHS } from '@/lib/content/article-length'
import { carouselQaSummarySchema } from '@/lib/content/carousel-qa-snapshot'
import { CAROUSEL_STYLE_CONTRACT_REASONS } from '@/lib/content/carousel-style-contract-reasons'
import { SOURCE_CLASSES } from '@/lib/content/sources'
import { SOURCE_DROP_REASONS } from '@/lib/ai/source-quality-types'
import type { AgentToolName } from './tool-registry-types'
import { RESEARCH_SOURCE_URL_LIMIT } from '@/lib/agent/research-source-limits'
import { MAX_LINKS_PER_TOPIC, MAX_SCAN_TOPICS, SCAN_PLATFORMS } from '@/lib/agent/scan-trending'
// From `tool-costs.ts`, NOT from `ingest/instagram-account-posts.ts` — this module is compiled into
// the workflow bundle and that one reaches `./apify` and `node:crypto`. See ENG-577 there.
import { ACCOUNT_POST_CAPTION_CHARS, ACCOUNT_POSTS_MAX } from '@/lib/agent/tool-costs'
import { MAX_CITED_SET_SIZE } from '@/lib/content/source-budget'
import {
  PIECE_CAPTION_MAX_CHARS,
  PIECE_SOURCE_NAME_MAX_CHARS,
  PIECE_SOURCE_URL_MAX_CHARS,
} from '@/lib/agent/piece-caption-sources'

const failureOutputSchema = z.object({
  success: z.literal(false),
  error: z.string().min(1).max(8_000),
  errorId: z.string().uuid().optional(),
})
const sourceOutputSchema = z.looseObject({
  url: z.string(),
  title: z.string().optional(),
  source_name: z.string().optional(),
  // ENG-276 R7/KTD7 — declared HERE and in the safe projection below, following the `published_date`
  // precedent. This layer is loose, so the field would survive it either way; the SAFE layer is
  // strict and would delete it, and a field that reaches only one of the two never reaches the model.
  source_class: z.enum(SOURCE_CLASSES).optional(),
})
const statusValue = z.union([z.string(), z.number(), z.boolean(), z.null()])
const looseStatusObject = z.record(z.string(), statusValue)
const carouselStyleContractOutputSchema = z.object({
  slideCount: z.number().int().min(1).max(20),
  requestedSlideCount: z.number().int().min(1).max(20),
  requestedSlideCountSource: z.enum(['operator_request', 'format_preset', 'system_default']),
  selectedReferenceCount: z.number().int().min(0).max(20),
  referenceSlideCount: z.number().int().min(0).max(100),
  referenceComplete: z.boolean().nullable(),
  source: z.enum(['selected_style', 'request_or_preset']),
  fidelityMode: z.enum(['exact_reference', 'brand_adapted']),
  countMismatch: z.boolean(),
  exactPositionMapping: z.boolean(),
  // ENG-420 — derived, never restated. A missing member here rejects the whole
  // generate_full_pipeline result at finalize.
  reasonCode: z.enum(CAROUSEL_STYLE_CONTRACT_REASONS),
  warning: z.string().max(1_000).nullable(),
})

/**
 * ENG-335 R12 — the per-run recency window the model reads.
 *
 * Declared once and used by both contract layers below, so the two cannot drift into disagreeing
 * about which fields survive — the exact failure mode this pair of layers keeps producing.
 */
const recencyWindowOutputSchema = z.object({
  requested_days: z.number().nullable(),
  effective_days: z.number().nullable(),
  widened: z.boolean(),
  newest_source_date: z.string().nullable(),
  posture: z.enum(['evergreen', 'current_news']),
  forced_news: z.boolean(),
  note: z.string().max(8_000),
})

/**
 * ENG-276 R8/R11 — the per-run source-quality report the model reads.
 *
 * Declared once and used by both contract layers below, so the two cannot drift into disagreeing
 * about which fields survive — the exact failure mode this pair of layers keeps producing.
 */
const sourceQualityOutputSchema = z.object({
  dropped_count: z.number(),
  reasons: z.array(z.enum(SOURCE_DROP_REASONS)),
  refill_ran: z.boolean(),
  refill_skipped_no_budget: z.boolean(),
  final_searched_count: z.number(),
  note: z.string().max(8_000),
})

const articleIdRescueOutputSchema = z.object({
  corrected: z.literal(true),
  reason: z.enum(ARTICLE_ID_RESCUE_REASONS),
  suppliedArticleId: z.string().nullable(),
  articleId: z.string(),
  note: z.string().max(8_000),
})

/**
 * ENG-1003 — the piece's saved caption and its stored sources (`piece-caption-sources.ts`).
 * Declared once for `generate_full_pipeline` and `list_content_feed`, and twinned in the safe layer
 * below: a field in only one of the two layers is deleted before the model reads it.
 */
const pieceCaptionSourcesOutputFields = {
  caption: z.string().max(PIECE_CAPTION_MAX_CHARS).optional(),
  captionTruncated: z.literal(true).optional(),
  sources: z.array(z.object({
    name: z.string().max(PIECE_SOURCE_NAME_MAX_CHARS),
    url: z.string().max(PIECE_SOURCE_URL_MAX_CHARS),
  })).max(MAX_CITED_SET_SIZE).optional(),
}

const seedreamLayerJobStatusSchema = z.enum([
  'queued', 'processing', 'provider_unknown', 'persisting', 'ready',
  'persistence_incomplete', 'failed', 'expired',
])
const seedreamLayerJobSizeSchema = z.enum(['auto', '1K', '1.5K', '2K'])
const seedreamLayerBillingStatusSchema = z.enum(['reserved', 'reconciliation_required', 'charged', 'released'])

function outputSchema<D extends z.ZodTypeAny>(
  data: D,
  options?: { completed?: boolean },
): z.ZodType<unknown> {
  const success = z.object({
    success: z.literal(true),
    ...(options?.completed ? { completed: z.literal(true) } : {}),
    data,
  })
  return z.union([success, failureOutputSchema])
}

export const TOOL_OUTPUT_SCHEMAS: Record<AgentToolName, z.ZodType<unknown>> = {
  research_topic: outputSchema(z.object({
    article_id: z.string(),
    title: z.string(),
    summary: z.string(),
    source_count: z.number().int().nonnegative(),
    sources: z.array(sourceOutputSchema),
    // ENG-335 R12 — the window report, declared HERE and in `TOOL_SAFE_OUTPUT_CONTRACTS` below. A
    // field in only one of the two is deleted before the model sees it while the prompt keeps
    // pointing at it; that is how the queued-graphic markers went missing.
    //
    // Optional because a durable replay of a `research` checkpoint written before the field existed
    // legitimately carries no window — not because the block is sometimes uninteresting.
    recency: recencyWindowOutputSchema.optional(),
    // ENG-276 R11 — same pairing rule as `recency` above: declared HERE and in
    // `TOOL_SAFE_OUTPUT_CONTRACTS` below, or the model never sees it. Optional for the same reason
    // too — a durable replay of a `research` checkpoint written before the field existed carries no
    // report, which is not the same as a run that dropped nothing.
    source_quality: sourceQualityOutputSchema.optional(),
    // ENG-335 KD8 / KTD9 — the five advisory fields BOTH producers have always emitted and both
    // contract layers have always stripped, while three separate prompt rules pointed at them by
    // name ("REPORT BOTH HALVES", the `unverified_reason` rule, KTD21's thin-read metadata). The
    // recency block would have joined them silently; co-fixing them is the same one-line change in
    // the same two places.
    read_urls: z.array(z.string()).optional(),
    unread_urls: z.array(z.string()).optional(),
    thin_urls: z.array(z.string()).optional(),
    unverified_reason: z.string().optional(),
    unverified_note: z.string().optional(),
    // ENG-890 follow-up (PR #1247 round 3) — declared HERE and in TOOL_SAFE_OUTPUT_CONTRACTS, or the
    // model never sees that a background part is missing or that this article replaced another.
    background_not_researched: z.object({
      parts: z.array(z.object({ part: z.string(), reason: z.string() })),
      note: z.string(),
    }).optional(),
    replaced_research: z.object({ title: z.string(), note: z.string() }).optional(),
  })),
  search_articles: outputSchema(z.object({
    articles: z.array(z.looseObject({
      id: z.string(),
      title: z.string(),
      summary: z.string().nullish(),
      date: z.string().nullish(),
      // ENG-336 — the links the agent pins into research_topic. Declared in BOTH layers, per the
      // note below: without this the array is stripped and a library hit is unusable, which is the
      // state that made the library not worth searching in the first place.
      source_urls: z.array(z.string()).optional(),
    })),
    count: z.number().int().nonnegative(),
    // ENG-298 R1/AE7 — declared HERE as well as in TOOL_SAFE_OUTPUT_CONTRACTS. Each layer strips
    // what it was not told about, so a block declared in only one of the two is deleted before the
    // model reads it, while the tool description keeps pointing at it (the ENG-217 failure).
    sourcing: z.object({
      excluded_unsourced: z.number().int().nonnegative(),
      scanned: z.number().int().nonnegative(),
      exhausted: z.boolean(),
      note: z.string(),
    }).optional(),
    // ENG-336 — same two-layer rule as `sourcing` above.
    next_step: z.object({
      chainable: z.number().int().nonnegative(),
      note: z.string(),
    }).optional(),
  })),
  generate_full_pipeline: outputSchema(z.object({
    runId: z.string(),
    // ENG-708 — the piece and its selected render variant, so a follow-up edit_carousel_image call
    // has the ids it needs. Declared in BOTH layers, like every field below.
    contentOutputId: z.string().optional(),
    variantId: z.string().optional(),
    format: z.string(),
    reviewStatus: z.string(),
    article: z.string(),
    gatedForApproval: z.boolean(),
    // ENG-179 U5 / ENG-217 — the queued-graphic honesty markers. Both producers
    // (`executeGenerateFullPipeline` and durable finalize) set these when the picture is still
    // rendering, and this schema STRIPS what it does not declare — so omitting them deleted them
    // before the model ever saw them, while the prompt's GRAPHICS HONESTY rule points at a
    // `queued: true` field that then never arrived. The agent reported a queued graphic as created.
    queued: z.literal(true).optional(),
    queuedWork: z.literal('graphic_image').optional(),
    status: z.literal('queued').optional(),
    note: z.string().max(8_000).optional(),
    // ENG-548 — the requested length REPLACED one the client confirmed. Declared here for the same
    // reason the queued markers above are: this schema strips what it does not declare, so omitting
    // it would delete the notice before the model ever saw it.
    lengthOverride: z.object({
      requested: z.number(),
      confirmedBand: z.string().max(200),
    }).optional(),
    // ENG-992 — the operator's short / standard / in-depth choice and the band used. Declared in
    // BOTH layers, like `lengthOverride`; either alone deletes it before the model reads it.
    articleLength: z.object({
      choice: z.enum(ARTICLE_LENGTHS),
      band: z.string().max(200),
      words: z.number().int().nonnegative().optional(),
      said: z.string().max(2_000),
    }).optional(),
    carouselStyleContract: carouselStyleContractOutputSchema.optional(),
    articleIdRescue: articleIdRescueOutputSchema.optional(),
    // ENG-859 — the article came back before its pictures. Declared in BOTH layers, like every
    // field here; either layer alone deletes it before the model reads it.
    coverPicture: z.object({
      status: z.enum(['pending', 'failed']),
      note: z.string().max(2_000),
    }).optional(),
    // ENG-217 — declared HERE as well as in TOOL_SAFE_OUTPUT_CONTRACTS. Finalize emits this when
    // carousel QA is available (or a synthetic unknown summary when it is not); either layer alone
    // strips it before the model sees it.
    carouselQa: carouselQaSummarySchema.optional(),
    // ENG-917 — a chat-made "no illustrations" carousel's text-only slides, and the choices the chat
    // offers for them. Declared in BOTH layers, like every field here.
    noPhotoSlides: z.object({
      variantId: z.string(),
      slides: z.array(z.number().int().min(1).max(20)).max(20),
      choices: z.array(z.enum(['artwork', 'text_only'])).max(2),
      ask: z.string().max(2_000),
    }).optional(),
    // ENG-893 — the piece was made from the operator's own copy, and which of its claims no source
    // backed. Declared in BOTH layers, like every field here.
    ownCopy: z.object({
      claimsFlagged: z.array(z.string().max(200)).max(12),
      claimsOffSlides: z.array(z.string().max(200)).max(12),
      claimsNotNamed: z.number().int().min(0).max(10_000),
      note: z.string().max(2_000),
    }).optional(),
    // ENG-980 — the brand's own claims (labelled for the team, not fact-checked against the news) and
    // the sentences about the brand that stay checked. Declared in BOTH layers, like every field here.
    brandClaims: z.object({
      labelled: z.array(z.object({ text: z.string().max(200), label: z.enum(['Opinion', 'Brand claim']) })).max(8),
      checked: z.array(z.object({ text: z.string().max(200), why: z.string().max(80) })).max(8),
      note: z.string().max(2_000),
    }).optional(),
    // ENG-1547 — the operator named a style set this brand does not have. Declared in BOTH layers.
    styleSetNotice: z.string().max(300).optional(),
    // ENG-1003 — the saved caption and the stored sources. Declared in BOTH layers, like every field
    // here; either layer alone deletes it before the model reads it.
    ...pieceCaptionSourcesOutputFields,
  })),
  edit_carousel_image: outputSchema(z.object({
    editId: z.string(),
    contentOutputId: z.string(),
    sourceVariantId: z.string(),
    slideNumber: z.number().int().min(1).max(20),
    status: z.literal('queued'),
    reservedCredits: z.literal(1),
    model: z.literal('seedream-pro'),
    note: z.string().max(1_000),
  })),
  resolve_no_photo_slides: outputSchema(z.object({
    contentOutputId: z.string(),
    sourceVariantId: z.string(),
    slides: z.array(z.number().int().min(1).max(20)).max(20),
    choice: z.enum(['artwork', 'text_only']),
    status: z.enum(['recorded', 'rendered', 'failed']),
    variantId: z.string().optional(),
    renderedCount: z.number().int().nonnegative().optional(),
    expectedCount: z.number().int().nonnegative().optional(),
    note: z.string().max(1_000),
  })),
  change_carousel_slides: outputSchema(z.object({
    contentOutputId: z.string(),
    sourceVariantId: z.string(),
    action: z.enum(['add', 'redo']),
    slides: z.array(z.number().int().min(1).max(20)).max(20),
    // ENG-921 — `no_photo_found`: a search again found no photo that passed; nothing was changed.
    status: z.enum(['rendered', 'failed', 'no_photo_found']),
    variantId: z.string().optional(),
    slideCount: z.number().int().nonnegative(),
    renderedCount: z.number().int().nonnegative(),
    expectedCount: z.number().int().nonnegative(),
    note: z.string().max(1_000),
  })),
  decompose_carousel_image: outputSchema(z.object({
    decompositionId: z.string(),
    contentOutputId: z.string(),
    sourceVariantId: z.string(),
    slideNumber: z.number().int().min(1).max(20),
    status: seedreamLayerJobStatusSchema,
    size: seedreamLayerJobSizeSchema,
    reservedCredits: z.literal(5),
    note: z.string().max(1_000),
  })),
  get_carousel_layer_decompositions: outputSchema(z.object({
    contentOutputId: z.string(),
    sourceVariantId: z.string(),
    slideNumber: z.number().int().min(1).max(20),
    decompositions: z.array(z.object({
      decompositionId: z.string(),
      status: seedreamLayerJobStatusSchema,
      prompt: z.string().nullable(),
      size: seedreamLayerJobSizeSchema,
      assetCount: z.number().int().min(2).max(17).nullable(),
      createdAt: z.string(),
      completedAt: z.string().nullable(),
      errorMessage: z.string().nullable(),
      billingStatus: seedreamLayerBillingStatusSchema.nullable(),
      creditsCharged: z.number().int().min(0).max(5).nullable(),
    })).max(20),
    note: z.string().max(1_000),
  })),
  // ENG-1527 — declared in BOTH layers, or the passages are stripped before the model reads them.
  search_knowledge: outputSchema(z.object({
    status: z.enum(['ok', 'nothing_found', 'unavailable']),
    passages: z.array(z.object({ item_title: z.string(), item_kind: z.string(), location: z.string(), text: z.string() })),
    count: z.number().int().nonnegative(),
    note: z.string(),
  })),
  get_workspace_status: outputSchema(z.object({
    stats: looseStatusObject,
    recentContent: z.array(z.looseObject({
      id: z.string(),
      title: z.string(),
      format: z.string(),
      status: z.string(),
    })),
  })),
  // ENG-404 U8 (R29) — what the writer reads, mirroring the operator's panel. `entries` are loose
  // because the manifest gains sections over time (confirmed facts land in U10) and a strict shape
  // here would reject a payload the panel renders fine.
  get_writer_inputs: outputSchema(z.object({
    inputs: z.array(z.looseObject({
      section: z.string(),
      label: z.string(),
      present: z.boolean(),
      state: z.enum(['live', 'not_live', 'awaiting_first_use', 'rebuilding', 'absent']),
    })),
    lastGeneration: z.looseObject({
      runId: z.string(),
      recordedAt: z.string(),
      entries: z.array(z.looseObject({ section: z.string(), present: z.boolean() })),
    }).nullable(),
    hasNotLiveInput: z.boolean(),
    pendingFactsAwaitingConfirmation: z.number().nullable(),
  })),
  review_content: outputSchema(z.object({
    contentOutputId: z.string(),
    action: z.enum(['approve', 'reject']),
    newStatus: z.string(),
    reason: z.string().nullable(),
  })),
  list_content_feed: outputSchema(z.object({
    items: z.array(z.looseObject({
      id: z.string(),
      title: z.string(),
      format: z.string(),
      status: z.string(),
      // ENG-427 Defect 2 — declared HERE and in the safe projection below. This layer is loose so
      // the field would survive it either way; the SAFE layer is strict and deletes what it does not
      // declare, and a field that reaches only one of the two never reaches the model. That is
      // exactly how the queued-graphic markers went missing while the prompt pointed at them.
      fromThisConversation: z.boolean().optional(),
      // ENG-1658 — another row in this listing has the same title (declared in both layers).
      sameTitle: z.literal(true).optional(),
      // ENG-1003 — same two-layer rule. Chat history carries only text between turns, so a later
      // "what does the caption say?" reaches the piece through this list or not at all.
      ...pieceCaptionSourcesOutputFields,
    })),
    count: z.number().int().nonnegative(),
    // ENG-1658 — how to reach this chat's own pieces when none of these rows is one. Both layers.
    note: z.string().max(500).optional(),
  })),
  publish_content: outputSchema(z.object({
    contentOutputId: z.string(),
    platforms: z.array(z.string()),
    status: z.string(),
  })),
  get_video_assembly: outputSchema(z.looseObject({
    id: z.string(),
    assemblyId: z.string(),
    version: z.number().int().positive(),
    title: z.string(),
    format: z.string(),
    videoUrl: z.string().nullable(),
    totalDuration: z.number().nonnegative(),
    sceneCount: z.number().int().nonnegative(),
    reviewStatus: z.string().nullable(),
    videoStatus: z.string().nullable(),
    videoStage: z.string().nullable(),
    assemblyState: z.string(),
    scenes: z.array(z.looseObject({
      index: z.number().int().nonnegative(),
      sceneId: z.string().uuid(),
    })),
    sceneDetails: z.array(z.looseObject({
      index: z.number().int().nonnegative(),
      sceneId: z.string().uuid(),
    })),
  })),
  reorder_video_scenes: outputSchema(z.object({
    assemblyId: z.string(),
    previousVersion: z.number().int().positive(),
    version: z.number().int().positive(),
    orderedSceneIds: z.array(z.string().uuid()),
  })),
  render_video: outputSchema(z.object({
    contentOutputId: z.string(),
    status: z.string(),
  })),
  generate_video: outputSchema(z.looseObject({
    route: z.enum(['multi_scene', 'single_scene']),
  })),
  resolve_partial_video: outputSchema(z.looseObject({
    contentOutputId: z.string(),
    action: z.enum(['retry_failed', 'accept_partial']),
  })),
  reframe_as_opinion: outputSchema(z.object({
    reframed: z.literal(true),
    research_derived: z.literal(false),
    sources: z.array(sourceOutputSchema).max(0),
    instruction: z.string(),
  })),
  read_image_url: outputSchema(z.object({
    description: z.string(),
    // ENG-1893 — absent when the read saved the example as a look: then `style_set_id` is the one id
    // offered (staging, 4 Nov: the model passed the cover file's uuid from `path` as the look's id).
    url: z.string().optional(),
    path: z.string().optional(),
    bytes: z.number().int().nonnegative(),
    note: z.string(),
    // ENG-1893 — the one-off look saved from a carousel given as the style. Declared in BOTH layers:
    // undeclared, it was stripped and the model never saw it.
    style_set_id: z.string().uuid().optional(),
    // ENG-176 B emitted this and both layers stripped it; declared now, with the ENG-567 fields, in
    // BOTH halves or the model sees none of them. All optional: a single image carries none.
    resolved_from_post: z.string().optional(),
    caption: z.string().optional(),
    author: z.string().optional(),
    slide_count: z.number().int().positive().optional(),
    slides: z.array(z.object({
      index: z.number().int().positive(),
      on_screen_text: z.string(),
      description: z.string(),
    })).optional(),
    narrative: z.string().optional(),
    style: z.string().optional(),
    video_slides: z.array(z.number().int().positive()).optional(),
    unread_slides: z.array(z.number().int().positive()).optional(),
  })),
  // ENG-775 — declared in BOTH layers or the model sees nothing of the post it asked about.
  read_social_post: outputSchema(z.object({
    platform: z.enum(['x', 'threads']),
    url: z.string(),
    text: z.string(),
    author: z.string(),
    author_handle: z.string().nullable(),
    posted_at: z.string().nullable(),
    outbound_links: z.array(z.string()),
    // ENG-776 — optional: a replay of a result recorded before threads existed carries neither.
    thread_count: z.number().int().positive().optional(),
    thread_truncated: z.boolean().optional(),
    thread_lookup: z.enum(['ok', 'throttled', 'failed', 'not_attempted']).optional(),
    // ENG-774 — a Threads post's photos, for read_image_url to describe.
    image_urls: z.array(z.string()).optional(),
    note: z.string(),
  })),
  read_attachment: outputSchema(z.object({
    description: z.string(),
    path: z.string(),
    // ENG-978 — an attached PDF or Word report's text. Declared HERE and in the safe half below, or the
    // model never sees it. Optional: an image read has none.
    document: z.object({
      name: z.string(),
      kind: z.enum(['pdf', 'docx']),
      total_pages: z.number().int().nonnegative().nullable(),
      pages_read: z.number().int().nonnegative().nullable(),
      truncated: z.boolean(),
      sections: z.array(z.object({ label: z.string(), text: z.string() })),
    }).optional(),
    note: z.string(),
  })),
  make_reel: outputSchema(z.object({
    reelId: z.string(),
    status: z.string(),
    note: z.string(),
  })),
  make_slideshow: outputSchema(z.object({
    status: z.string(),
    note: z.string(),
  })),
  reel_status: outputSchema(z.object({
    reels: z.array(z.object({
      reelId: z.string(),
      step: z.string(),
      reason: z.string().nullable(),
      contentOutputId: z.string().nullable(),
      creditedTo: z.string().nullable(),
      sourcePostUrl: z.string().nullable(),
      // ENG-1617 — optional: a durable replay from before it was added has none.
      sourceNote: z.string().nullable().optional(),
    })).max(5),
    note: z.string(),
  })),
  // ENG-1936 — the model gets a count and the moments, never the stills' paths: the gallery shows
  // them, the model has not seen them.
  find_video_stills: outputSchema(z.object({
    stills: z.number().int().nonnegative(),
    requested: z.number().int().positive(),
    moments: z.array(z.number().int().nonnegative()).max(6),
    refunded: z.boolean(),
    // ENG-1941 — the part a topic named, in seconds.
    part: z.object({ start: z.number().int().nonnegative(), end: z.number().int().nonnegative() }).optional(),
    note: z.string(),
    // ENG-2358 — the stored stills, declared in THIS layer only: the safe twin below has no `paths`,
    // so the model never reads them, while an MCP run keeps them to sign links (`agent-tools.ts`).
    // Optional: a durable replay recorded before this line carries none.
    paths: z.array(z.object({ path: z.string(), at: z.number().nonnegative() })).max(6).optional(),
  })),
  watch_video: outputSchema(z.object({
    transcript: z.string(),
    breakdown: z.string(),
    // ENG-577 — optional for the same reason the ENG-83 fields below are: a durable replay of a
    // result recorded before this section existed carries none.
    on_screen_text: z.string().optional(),
    source_url: z.string(),
    // ENG-83 — declared HERE and in the safe half below, or the model sees neither. Optional because
    // a durable replay of a version-1 result carries none of them.
    platform: z.enum(['youtube', 'tiktok', 'instagram', 'facebook', 'x', 'upload']).optional(),
    author: z.string().optional(),
    caption: z.string().optional(),
    duration_seconds: z.number().int().nonnegative().optional(),
    model: z.string(),
    // ENG-778 — optional for the durable-replay reason above: a result recorded before the flag
    // existed carries neither, and an absent `partial` reads as "not known to be cut off".
    partial: z.boolean().optional(),
    // ENG-1925 — why `partial` is true; `not_watched` means caption/captions only, nothing watched.
    partial_reason: z.enum(['finish_reason', 'no_breakdown', 'oversize', 'not_watched', 'duration_cap']).optional(),
    transcript_mode: z.enum(['verbatim', 'condensed']).optional(),
    note: z.string(),
  })),
  /**
   * ENG-482 — note what is NOT here: no `article_id`, no `source_urls`, no `sources`. The scan is
   * structurally incapable of being handed to generation as if it were research, which is the
   * property the issue asks for. `discussion_links` is chatter and is named so it cannot be
   * mistaken for the source list every other tool calls `source_urls`.
   */
  scan_trending: outputSchema(z.object({
    status: z.enum(['found', 'nothing_found', 'uncorroborated', 'no_subject', 'platform_unreadable']),
    platform: z.enum(SCAN_PLATFORMS),
    platform_label: z.string(),
    window_hours: z.number(),
    window_enforced: z.boolean(),
    topics: z.array(z.object({
      rank: z.number(),
      topic: z.string(),
      why_trending: z.string(),
      traction: z.string(),
      discussion_links: z.array(z.string()),
    })),
    unreadable_reason: z.string().optional(),
    discarded_uncorroborated: z.number().optional(),
    // ENG-2138 — Instagram/TikTok: the words searched, and the plain reason on `nothing_found`.
    keywords_searched: z.array(z.string()).optional(),
    nothing_found_reason: z.string().optional(),
    // ENG-482 follow-up — the beat block. Declared in BOTH layers or the model never sees it.
    subject_scanned: z.string(),
    subject_source: z.enum(['operator', 'workspace_beat']),
    beat: z.string().nullable(),
    off_beat: z.boolean(),
    note: z.string(),
  })),
  /**
   * ENG-577 — same absence as `scan_trending` above, and for the same reason: no `article_id`, no
   * `source_urls`, no `sources`. A listing of somebody's posts is chatter, and the shape is what
   * makes that true rather than a sentence asking nicely.
   *
   * `likes` and `comments` are NULLABLE on purpose. Instagram does not always report them, and a
   * null that gets rendered as 0 becomes a factual claim about an account's engagement that nobody
   * measured — so the absence survives all the way to the model, which is told to say so.
   */
  read_social_account: outputSchema(z.object({
    platform: z.literal('instagram'),
    account: z.string(),
    window_hours: z.number(),
    status: z.enum(['ok', 'nothing_in_window', 'unavailable', 'indeterminate', 'not_configured']),
    ranked_by: z.literal('likes'),
    posts_returned: z.number(),
    posts: z.array(z.object({
      rank: z.number(),
      account: z.string(),
      owner_confirmed: z.boolean(),
      post_url: z.string(),
      posted_at: z.string().nullable(),
      post_type: z.string().nullable(),
      likes: z.number().nullable(),
      comments: z.number().nullable(),
      caption: z.string(),
    })),
    note: z.string(),
  })),
  remember_desk_habit: outputSchema(z.object({
    kept: z.boolean(),
    status: z.enum(['recorded', 'duplicate', 'dropped']),
    rule_text: z.string(),
    signature: z.string(),
    drop_reason: z.string(),
    operator_note: z.string(),
  })),
  // ENG-478. `answers` is the prose the model acts on; `skipped` tells it to say what it assumed
  // rather than quietly inventing an answer the operator never gave.
  ask_operator: outputSchema(z.object({
    answers: z.string(),
    skipped: z.boolean(),
  })),
  complete_task: outputSchema(z.object({ summary: z.string() }), { completed: true }),
}

type SafeShape = Readonly<{
  projection: z.ZodTypeAny
  strict: z.ZodTypeAny
}>

type SafeOutputContract = Readonly<{
  projectionSchema: z.ZodType<unknown>
  safeOutputSchema: z.ZodType<unknown>
}>

function safeValue(schema: z.ZodTypeAny): SafeShape {
  return { projection: schema, strict: schema }
}

/**
 * ENG-789 — the marker a clipped string ends with, so the model can SAY a field was cut instead of
 * describing text it never saw. `max` is the budget the field was clipped to.
 */
export function clipMarker(max: number): string {
  return ` … [cut at ${max.toLocaleString('en-US')} characters]`
}

/**
 * ENG-789 — clip `value` to `max` characters and NAME the cut.
 *
 * Every string in a tool result was `slice`d to its budget in silence; a `watch_video` transcript
 * over ~10 minutes of speech was always cut at word 1,300 and the model narrated the rest from
 * memory (the 2026-09-21 audit measured the vendor's cap and never saw this one behind it). The
 * marker sits INSIDE the budget, so the strict twin (`.max(max)`) and the durable ledger's own
 * 8,000-per-string ceiling (`safe-effect-result.ts`) accept the clipped value unchanged. A budget
 * too small to hold both the marker and at least as much text again (labels, ids, enum-like
 * strings) keeps the bare slice — a 40-character label that is mostly marker names nothing.
 */
export function clipString(value: string, max: number): string {
  if (value.length <= max) return value
  const marker = clipMarker(max)
  if (marker.length * 2 > max) return value.slice(0, max)
  return value.slice(0, max - marker.length) + marker
}

function safeString(max: number, min = 0): SafeShape {
  return {
    projection: z.string().min(min).transform((value) => clipString(value, max)),
    strict: z.string().min(min).max(max),
  }
}

function safeObject(fields: Readonly<Record<string, SafeShape>>): SafeShape {
  const projection: Record<string, z.ZodTypeAny> = {}
  const strict: Record<string, z.ZodTypeAny> = {}
  for (const [key, field] of Object.entries(fields)) {
    projection[key] = field.projection
    strict[key] = field.strict
  }
  return {
    projection: z.object(projection),
    strict: z.object(strict).strict(),
  }
}

function safeArray(item: SafeShape, max = 100): SafeShape {
  return {
    projection: z.array(item.projection).max(max),
    strict: z.array(item.strict).max(max),
  }
}

function safeOptional(item: SafeShape): SafeShape {
  return {
    projection: item.projection.optional(),
    strict: item.strict.optional(),
  }
}

function safeNullable(item: SafeShape): SafeShape {
  return {
    projection: item.projection.nullable(),
    strict: item.strict.nullable(),
  }
}

function safeNullish(item: SafeShape): SafeShape {
  return {
    projection: item.projection.nullish(),
    strict: item.strict.nullish(),
  }
}

function safeUnion(items: readonly SafeShape[]): SafeShape {
  const projection = items.map((item) => item.projection)
  const strict = items.map((item) => item.strict)
  return {
    projection: z.union(projection as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]),
    strict: z.union(strict as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]),
  }
}

function safeOutputContract(
  data: SafeShape,
  options?: { completed?: boolean },
): SafeOutputContract {
  const success = safeObject({
    success: safeValue(z.literal(true)),
    ...(options?.completed ? { completed: safeValue(z.literal(true)) } : {}),
    data,
  })
  const failure = safeObject({
    success: safeValue(z.literal(false)),
    error: safeString(8_000, 1),
    errorId: safeOptional(safeValue(z.string().uuid())),
  })
  return {
    projectionSchema: z.union([success.projection, failure.projection]),
    safeOutputSchema: z.union([success.strict, failure.strict]),
  }
}

const safeId = safeString(500, 1)
const safeStatus = safeString(500)
const safeShortText = safeString(1_000)
const safeText = safeString(8_000)
const safeUrl = safeString(4_000)
const safeCount = safeValue(z.number().int().nonnegative().max(1_000_000_000))
const safeNumber = safeValue(z.number().finite())
const safeBoolean = safeValue(z.boolean())
const safeUuid = safeValue(z.string().uuid())
const safeSource = safeObject({
  url: safeUrl,
  title: safeOptional(safeShortText),
  source_name: safeOptional(safeShortText),
  // ENG-335 KTD9 — the source's OWN publish date. It has always been produced (`research-topic.ts`
  // carries it through to the citation-only projection) and always deleted here, which made the
  // prompt's standing rule — "describe it as recent only when source dates support that claim" —
  // literally unsatisfiable: the model was told to check dates it could not see. Adding it costs one
  // short string per source and is the whole reason the recency block can be trusted downstream.
  published_date: safeOptional(safeShortText),
  // ENG-276 R7/KTD7 — the structured label, so the model can tell the operator "one of these is the
  // company's own announcement" instead of presenting five sources as five independent reports. A
  // closed enum rather than `safeShortText`: the value is server-derived, and validating it as the
  // enum is what keeps a hand-edited legacy row from rendering an unknown class into a reply.
  source_class: safeOptional(safeValue(z.enum(SOURCE_CLASSES))),
})

/** ENG-1003 — the safe twin of `pieceCaptionSourcesOutputFields`. */
const safePieceCaptionSourcesFields = {
  caption: safeOptional(safeString(PIECE_CAPTION_MAX_CHARS)),
  captionTruncated: safeOptional(safeValue(z.literal(true))),
  sources: safeOptional(safeArray(safeObject({
    name: safeString(PIECE_SOURCE_NAME_MAX_CHARS),
    url: safeString(PIECE_SOURCE_URL_MAX_CHARS),
  }), MAX_CITED_SET_SIZE)),
}

/** The window report's safe shape — the strict twin of `recencyWindowOutputSchema` (R12/KTD7). */
const safeRecencyWindow = safeObject({
  requested_days: safeNullable(safeNumber),
  effective_days: safeNullable(safeNumber),
  widened: safeBoolean,
  newest_source_date: safeNullable(safeShortText),
  posture: safeValue(z.enum(['evergreen', 'current_news'])),
  forced_news: safeBoolean,
  note: safeText,
})
/** The gate report's safe shape — the strict twin of `sourceQualityOutputSchema` (R11/KTD10). */
const safeSourceQuality = safeObject({
  dropped_count: safeCount,
  reasons: safeArray(safeValue(z.enum(SOURCE_DROP_REASONS)), SOURCE_DROP_REASONS.length),
  refill_ran: safeBoolean,
  refill_skipped_no_budget: safeBoolean,
  final_searched_count: safeCount,
  note: safeText,
})

const safeArticleSummary = safeObject({
  id: safeId,
  title: safeShortText,
  summary: safeNullish(safeText),
  date: safeNullish(safeStatus),
  // ENG-336 — capped at the same ceiling `research_topic` accepts, so this layer can never widen a
  // list past what the next call will take.
  source_urls: safeOptional(safeArray(safeUrl, RESEARCH_SOURCE_URL_LIMIT)),
})
const safeCreator = safeObject({
  id: safeId,
  name: safeString(80, 1),
})
const safeFeedItem = safeObject({
  id: safeId,
  title: safeShortText,
  summary: safeOptional(safeShortText),
  format: safeStatus,
  status: safeStatus,
  createdAt: safeNullish(safeStatus),
  creator: safeNullable(safeCreator),
  /**
   * ENG-427 Defect 2 — whether THIS conversation produced the row. Optional so a caller with no
   * conversation context still validates, but the executor always emits it, and emits `false` when
   * it cannot tell. The prompt's honesty rule is unusable without it: the agent claimed another
   * chat's carousel as its own precisely because the list could not answer "is this mine?".
   */
  fromThisConversation: safeOptional(safeBoolean),
  /** ENG-1658 — another row in this listing has the same title: the agent asks which one. */
  sameTitle: safeOptional(safeBoolean),
  // ENG-1003 — declared HERE and in TOOL_OUTPUT_SCHEMAS; one layer alone deletes it.
  ...safePieceCaptionSourcesFields,
})
const safeRecentContent = safeObject({
  id: safeId,
  title: safeShortText,
  format: safeStatus,
  status: safeStatus,
  createdAt: safeNullish(safeStatus),
  creator: safeNullable(safeCreator),
})
const safeCounts = safeObject({
  completed: safeCount,
  failed: safeCount,
  pending: safeCount,
})
const safePartialAccept = safeObject({
  droppedIndexes: safeArray(safeValue(z.number().int().nonnegative()), 100),
  acceptedBy: safeId,
  acceptedAt: safeStatus,
  via: safeValue(z.enum(['route', 'agent'])),
  agentTaskId: safeNullish(safeId),
})
const safeVideoScene = safeObject({
  index: safeValue(z.number().int().nonnegative()),
  sceneId: safeUuid,
  title: safeOptional(safeShortText),
  duration: safeOptional(safeValue(z.number().nonnegative().finite())),
  renderStatus: safeOptional(safeNullable(safeStatus)),
  error: safeOptional(safeNullable(safeText)),
  clipReady: safeOptional(safeBoolean),
  narrationReady: safeOptional(safeBoolean),
  clipUrl: safeOptional(safeNullable(safeUrl)),
  narrationUrl: safeOptional(safeNullable(safeUrl)),
})
const safeVideoSceneDetails = safeObject({
  index: safeValue(z.number().int().nonnegative()),
  sceneId: safeUuid,
  startTime: safeOptional(safeValue(z.number().nonnegative().finite())),
  caption: safeOptional(safeShortText),
  confidence: safeOptional(safeNullable(safeNumber)),
})
/**
 * The safe-projection twin of `articleIdRescueOutputSchema`. Both layers or the field is deleted:
 * this contract projects first and then re-validates strictly, so a key declared in only one of them
 * never reaches the model — while the system prompt goes on telling it to relay the field.
 */
const safeArticleIdRescueShape = safeObject({
  corrected: safeValue(z.literal(true)),
  reason: safeValue(z.enum(ARTICLE_ID_RESCUE_REASONS)),
  suppliedArticleId: safeNullable(safeId),
  articleId: safeId,
  note: safeText,
})

const safeGenerateVideo: SafeShape = {
  projection: z.discriminatedUnion('route', [
    z.object({
      route: z.literal('single_scene'),
      generationId: safeId.projection,
      articleIdRescue: safeArticleIdRescueShape.projection.optional(),
    }),
    z.object({
      route: z.literal('multi_scene'),
      needsReview: z.literal(true),
      contentOutputId: safeId.projection,
      articleIdRescue: safeArticleIdRescueShape.projection.optional(),
      sceneCount: safeCount.projection,
      reason: safeShortText.projection,
      message: safeText.projection,
    }),
  ]),
  strict: z.discriminatedUnion('route', [
    z.object({
      route: z.literal('single_scene'),
      generationId: safeId.strict,
      articleIdRescue: safeArticleIdRescueShape.strict.optional(),
    }).strict(),
    z.object({
      route: z.literal('multi_scene'),
      needsReview: z.literal(true),
      contentOutputId: safeId.strict,
      articleIdRescue: safeArticleIdRescueShape.strict.optional(),
      sceneCount: safeCount.strict,
      reason: safeShortText.strict,
      message: safeText.strict,
    }).strict(),
  ]),
}

export const TOOL_SAFE_OUTPUT_CONTRACTS: Record<AgentToolName, SafeOutputContract> = {
  research_topic: safeOutputContract(safeObject({
    article_id: safeId,
    title: safeShortText,
    summary: safeText,
    source_count: safeCount,
    sources: safeArray(safeSource),
    // ENG-335 — declared here AND in TOOL_OUTPUT_SCHEMAS. This layer projects and then re-validates
    // strictly, so a field declared in only one of the two is still deleted before the model sees it.
    recency: safeOptional(safeRecencyWindow),
    source_quality: safeOptional(safeSourceQuality),
    read_urls: safeOptional(safeArray(safeUrl, 20)),
    unread_urls: safeOptional(safeArray(safeUrl, 20)),
    thin_urls: safeOptional(safeArray(safeUrl, 20)),
    unverified_reason: safeOptional(safeStatus),
    unverified_note: safeOptional(safeText),
    background_not_researched: safeOptional(safeObject({
      parts: safeArray(safeObject({ part: safeShortText, reason: safeStatus }), 10),
      note: safeText,
    })),
    replaced_research: safeOptional(safeObject({ title: safeShortText, note: safeText })),
  })),
  search_articles: safeOutputContract(safeObject({
    articles: safeArray(safeArticleSummary),
    count: safeCount,
    // ENG-298 R1/AE7 — the sourced-only honesty block; see the note in TOOL_OUTPUT_SCHEMAS above.
    sourcing: safeOptional(safeObject({
      excluded_unsourced: safeCount,
      scanned: safeCount,
      exhausted: safeBoolean,
      note: safeText,
    })),
    // ENG-336 — declared in BOTH layers, same rule as `sourcing`.
    next_step: safeOptional(safeObject({
      chainable: safeCount,
      note: safeText,
    })),
  })),
  generate_full_pipeline: safeOutputContract(safeObject({
    runId: safeId,
    contentOutputId: safeOptional(safeId),
    variantId: safeOptional(safeId),
    format: safeStatus,
    reviewStatus: safeStatus,
    article: safeText,
    gatedForApproval: safeBoolean,
    // ENG-179 U5 — declared HERE as well as in TOOL_OUTPUT_SCHEMAS. This layer strips on the
    // projection pass and then re-validates strictly, so a field declared in only one of the two
    // is still deleted before the model sees it.
    queued: safeOptional(safeValue(z.literal(true))),
    queuedWork: safeOptional(safeValue(z.literal('graphic_image'))),
    status: safeOptional(safeValue(z.literal('queued'))),
    note: safeOptional(safeText),
    // ENG-548 — declared HERE TOO, for the reason stated four lines up. It was declared only in
    // TOOL_OUTPUT_SCHEMAS at first, and this layer duly deleted it: the operator still got the
    // `note` (declared in both) but the model never saw the FIELD. That is the wrong half to lose —
    // the field exists precisely because a model compresses a two-part result into the shape it
    // already knows, and prose is the part that gets compressed away.
    lengthOverride: safeOptional(safeObject({
      requested: safeCount,
      confirmedBand: safeStatus,
    })),
    // ENG-992 — declared HERE as well as in TOOL_OUTPUT_SCHEMAS (see `lengthOverride` above).
    articleLength: safeOptional(safeObject({
      choice: safeValue(z.enum(ARTICLE_LENGTHS)),
      band: safeStatus,
      words: safeOptional(safeCount),
      said: safeText,
    })),
    carouselStyleContract: safeOptional(safeObject({
      slideCount: safeCount,
      requestedSlideCount: safeCount,
      requestedSlideCountSource: safeStatus,
      selectedReferenceCount: safeCount,
      referenceSlideCount: safeCount,
      referenceComplete: safeNullable(safeBoolean),
      source: safeStatus,
      fidelityMode: safeStatus,
      countMismatch: safeBoolean,
      exactPositionMapping: safeBoolean,
      reasonCode: safeStatus,
      warning: safeNullable(safeString(1_000)),
    })),
    articleIdRescue: safeOptional(safeArticleIdRescueShape),
    // ENG-859 — declared HERE as well as in TOOL_OUTPUT_SCHEMAS; this layer projects then
    // re-validates strictly, so a one-layer declaration never reaches the model.
    coverPicture: safeOptional(safeObject({
      status: safeValue(z.enum(['pending', 'failed'])),
      note: safeText,
    })),
    // ENG-217 — declared HERE as well as in TOOL_OUTPUT_SCHEMAS. Finalize emits carouselQa; this
    // layer strips on projection and re-validates strictly, so omitting it deletes the field before
    // the model reads it.
    carouselQa: safeOptional(safeObject({
      status: safeStatus,
      renderedCount: safeCount,
      expectedCount: safeCount,
      reasonCodes: safeArray(safeStatus, 50),
      safeSummary: safeText,
    })),
    // ENG-917 — declared HERE as well as in TOOL_OUTPUT_SCHEMAS; one layer alone deletes it.
    noPhotoSlides: safeOptional(safeObject({
      variantId: safeId,
      slides: safeArray(safeValue(z.number().int().min(1).max(20)), 20),
      choices: safeArray(safeStatus, 2),
      ask: safeString(2_000),
    })),
    // ENG-893 — declared HERE as well as in TOOL_OUTPUT_SCHEMAS; one layer alone deletes it.
    ownCopy: safeOptional(safeObject({
      claimsFlagged: safeArray(safeString(200), 12),
      claimsOffSlides: safeArray(safeString(200), 12),
      claimsNotNamed: safeCount,
      note: safeString(2_000),
    })),
    // ENG-980 — declared HERE as well as in TOOL_OUTPUT_SCHEMAS; one layer alone deletes it.
    brandClaims: safeOptional(safeObject({
      labelled: safeArray(safeObject({ text: safeString(200), label: safeStatus }), 8),
      checked: safeArray(safeObject({ text: safeString(200), why: safeString(80) }), 8),
      note: safeString(2_000),
    })),
    // ENG-1547 — declared HERE as well as in TOOL_OUTPUT_SCHEMAS; one layer alone deletes it.
    styleSetNotice: safeOptional(safeString(300)),
    // ENG-1003 — declared HERE as well as in TOOL_OUTPUT_SCHEMAS; one layer alone deletes it.
    ...safePieceCaptionSourcesFields,
  })),
  edit_carousel_image: safeOutputContract(safeObject({
    editId: safeId,
    contentOutputId: safeId,
    sourceVariantId: safeId,
    slideNumber: safeValue(z.number().int().min(1).max(20)),
    status: safeValue(z.literal('queued')),
    reservedCredits: safeValue(z.literal(1)),
    model: safeValue(z.literal('seedream-pro')),
    note: safeShortText,
  })),
  resolve_no_photo_slides: safeOutputContract(safeObject({
    contentOutputId: safeId,
    sourceVariantId: safeId,
    slides: safeArray(safeValue(z.number().int().min(1).max(20)), 20),
    choice: safeStatus,
    status: safeStatus,
    variantId: safeOptional(safeId),
    renderedCount: safeOptional(safeCount),
    expectedCount: safeOptional(safeCount),
    note: safeShortText,
  })),
  change_carousel_slides: safeOutputContract(safeObject({
    contentOutputId: safeId,
    sourceVariantId: safeId,
    action: safeStatus,
    slides: safeArray(safeValue(z.number().int().min(1).max(20)), 20),
    status: safeStatus,
    variantId: safeOptional(safeId),
    slideCount: safeCount,
    renderedCount: safeCount,
    expectedCount: safeCount,
    note: safeShortText,
  })),
  decompose_carousel_image: safeOutputContract(safeObject({
    decompositionId: safeId,
    contentOutputId: safeId,
    sourceVariantId: safeId,
    slideNumber: safeValue(z.number().int().min(1).max(20)),
    status: safeStatus,
    size: safeStatus,
    reservedCredits: safeValue(z.literal(5)),
    note: safeShortText,
  })),
  get_carousel_layer_decompositions: safeOutputContract(safeObject({
    contentOutputId: safeId,
    sourceVariantId: safeId,
    slideNumber: safeValue(z.number().int().min(1).max(20)),
    decompositions: safeArray(safeObject({
      decompositionId: safeId,
      status: safeStatus,
      prompt: safeNullable(safeString(4_000)),
      size: safeStatus,
      assetCount: safeNullable(safeValue(z.number().int().min(2).max(17))),
      createdAt: safeStatus,
      completedAt: safeNullable(safeStatus),
      errorMessage: safeNullable(safeString(2_000)),
      billingStatus: safeNullable(safeStatus),
      creditsCharged: safeNullable(safeValue(z.number().int().min(0).max(5))),
    }), 20),
    note: safeShortText,
  })),
  search_knowledge: safeOutputContract(safeObject({
    status: safeStatus,
    passages: safeArray(safeObject({ item_title: safeShortText, item_kind: safeStatus, location: safeShortText, text: safeText }), 6),
    count: safeCount,
    note: safeText,
  })),
  get_workspace_status: safeOutputContract(safeObject({
    stats: safeObject({
      draft_count: safeNullish(safeCount),
      pending_review_count: safeNullish(safeCount),
      approved_count: safeNullish(safeCount),
      published_count: safeNullish(safeCount),
    }),
    recentContent: safeArray(safeRecentContent, 10),
  })),
  get_writer_inputs: safeOutputContract(safeObject({
    inputs: safeArray(
      safeObject({
        section: safeStatus,
        label: safeShortText,
        present: safeValue(z.boolean()),
        state: safeValue(z.enum(['live', 'not_live', 'awaiting_first_use', 'rebuilding', 'absent'])),
        // Operator-authored text reaches the model through these, so they are bounded like every
        // other free-text field that crosses this seam.
        stateReason: safeNullish(safeShortText),
        version: safeNullish(safeCount),
        savedAt: safeNullish(safeStatus),
        contentHash: safeNullish(safeStatus),
        sourceId: safeNullish(safeId),
        sourceTable: safeNullish(safeStatus),
      }),
      40,
    ),
    lastGeneration: safeNullable(
      safeObject({
        runId: safeId,
        contentOutputId: safeNullish(safeId),
        surface: safeStatus,
        recordedAt: safeStatus,
        // Carried, not stripped: PARITY with the operator's panel is the point of this tool, and a
        // payload missing what fed the last piece would let the agent and their screen disagree
        // about exactly the question both exist to answer. Bounded like every other array here.
        entries: safeArray(
          safeObject({
            section: safeStatus,
            label: safeShortText,
            present: safeValue(z.boolean()),
            version: safeNullish(safeCount),
            savedAt: safeNullish(safeStatus),
            contentHash: safeNullish(safeStatus),
            sourceId: safeNullish(safeId),
            sourceTable: safeNullish(safeStatus),
          }),
          40,
        ),
      }),
    ),
    hasNotLiveInput: safeValue(z.boolean()),
    pendingFactsAwaitingConfirmation: safeNullable(safeCount),
  })),
  review_content: safeOutputContract(safeObject({
    contentOutputId: safeId,
    action: safeValue(z.enum(['approve', 'reject'])),
    newStatus: safeStatus,
    reason: safeNullable(safeString(2_000)),
  })),
  list_content_feed: safeOutputContract(safeObject({
    items: safeArray(safeFeedItem, 10),
    count: safeCount,
    note: safeOptional(safeText),
  })),
  publish_content: safeOutputContract(safeObject({
    contentOutputId: safeId,
    platforms: safeArray(safeStatus, 6),
    status: safeStatus,
  })),
  get_video_assembly: safeOutputContract(safeObject({
    id: safeId,
    assemblyId: safeId,
    version: safeValue(z.number().int().positive()),
    title: safeShortText,
    format: safeStatus,
    videoUrl: safeNullable(safeUrl),
    totalDuration: safeValue(z.number().nonnegative().finite()),
    sceneCount: safeCount,
    reviewStatus: safeNullable(safeStatus),
    videoStatus: safeNullable(safeStatus),
    videoStage: safeNullable(safeStatus),
    assemblyState: safeStatus,
    counts: safeOptional(safeCounts),
    partialAccept: safeOptional(safeNullable(safePartialAccept)),
    scenes: safeArray(safeVideoScene),
    sceneDetails: safeArray(safeVideoSceneDetails),
  })),
  reorder_video_scenes: safeOutputContract(safeObject({
    assemblyId: safeId,
    previousVersion: safeValue(z.number().int().positive()),
    version: safeValue(z.number().int().positive()),
    orderedSceneIds: safeArray(safeUuid),
  })),
  render_video: safeOutputContract(safeObject({
    contentOutputId: safeId,
    status: safeStatus,
  })),
  generate_video: safeOutputContract(safeGenerateVideo),
  resolve_partial_video: safeOutputContract(safeObject({
    contentOutputId: safeId,
    action: safeValue(z.enum(['retry_failed', 'accept_partial'])),
    alreadyStitching: safeOptional(safeValue(z.boolean())),
    stitchedScenes: safeOptional(safeCount),
    droppedScenes: safeOptional(safeCount),
    droppedIndexes: safeOptional(safeArray(safeValue(z.number().int().nonnegative()), 100)),
    submitted: safeOptional(safeCount),
    remaining: safeOptional(safeCount),
    message: safeOptional(safeText),
  })),
  reframe_as_opinion: safeOutputContract(safeObject({
    reframed: safeValue(z.literal(true)),
    research_derived: safeValue(z.literal(false)),
    sources: safeArray(safeSource, 0),
    instruction: safeText,
  })),
  read_image_url: safeOutputContract(safeObject({
    description: safeText,
    url: safeOptional(safeUrl),
    path: safeOptional(safeUrl),
    bytes: safeValue(z.number().int().nonnegative().max(10 * 1024 * 1024)),
    note: safeText,
    /** ENG-1893 — the strict twin of `style_set_id` above. */
    style_set_id: safeOptional(safeUuid),
    /** ENG-567 — the strict twin of the carousel fields above. */
    resolved_from_post: safeOptional(safeUrl),
    caption: safeOptional(safeText),
    author: safeOptional(safeStatus),
    slide_count: safeOptional(safeValue(z.number().int().positive().max(20))),
    slides: safeOptional(safeArray(safeObject({
      index: safeValue(z.number().int().positive().max(20)),
      on_screen_text: safeText,
      description: safeText,
    }), 20)),
    narrative: safeOptional(safeText),
    style: safeOptional(safeText),
    video_slides: safeOptional(safeArray(safeValue(z.number().int().positive().max(20)), 20)),
    unread_slides: safeOptional(safeArray(safeValue(z.number().int().positive().max(20)), 20)),
  })),
  /** ENG-775 — the strict twin of the loose shape above. */
  read_social_post: safeOutputContract(safeObject({
    platform: safeValue(z.enum(['x', 'threads'])),
    url: safeUrl,
    text: safeText,
    author: safeStatus,
    author_handle: safeNullable(safeStatus),
    posted_at: safeNullable(safeStatus),
    outbound_links: safeArray(safeUrl, 60),
    /** ENG-776 — the strict twin. */
    thread_count: safeOptional(safeCount),
    thread_truncated: safeOptional(safeBoolean),
    thread_lookup: safeOptional(safeValue(z.enum(['ok', 'throttled', 'failed', 'not_attempted']))),
    image_urls: safeOptional(safeArray(safeUrl, 20)),
    note: safeText,
  })),
  read_attachment: safeOutputContract(safeObject({
    description: safeText,
    path: safeUrl,
    /** ENG-978 — the strict twin. CHAT_DOCUMENT_MAX_TEXT_BYTES at most, in sections of 6,000 characters or fewer. */
    document: safeOptional(safeObject({
      name: safeStatus,
      kind: safeValue(z.enum(['pdf', 'docx'])),
      total_pages: safeNullable(safeCount),
      pages_read: safeNullable(safeCount),
      truncated: safeBoolean,
      sections: safeArray(safeObject({ label: safeStatus, text: safeText }), 100),
    })),
    note: safeText,
  })),
  make_reel: safeOutputContract(safeObject({
    reelId: safeStatus,
    status: safeStatus,
    note: safeText,
  })),
  make_slideshow: safeOutputContract(safeObject({
    status: safeStatus,
    note: safeText,
  })),
  reel_status: safeOutputContract(safeObject({
    reels: safeArray(safeObject({
      reelId: safeStatus,
      step: safeStatus,
      reason: safeNullable(safeText),
      contentOutputId: safeNullable(safeStatus),
      creditedTo: safeNullable(safeStatus),
      sourcePostUrl: safeNullable(safeUrl),
      sourceNote: safeOptional(safeNullable(safeText)),
    }), 5),
    note: safeText,
  })),
  /** ENG-1936 — the strict twin: no paths reach the model. */
  find_video_stills: safeOutputContract(safeObject({
    stills: safeCount,
    requested: safeCount,
    moments: safeArray(safeValue(z.number().int().nonnegative().max(24 * 3600)), 6),
    refunded: safeBoolean,
    part: safeOptional(safeObject({ start: safeValue(z.number().int().nonnegative().max(24 * 3600)), end: safeValue(z.number().int().nonnegative().max(24 * 3600)) })),
    note: safeText,
  })),
  watch_video: safeOutputContract(safeObject({
    transcript: safeText,
    breakdown: safeText,
    source_url: safeUrl,
    /** ENG-83 — the strict twin of the four fields above. */
    platform: safeOptional(safeValue(z.enum(['youtube', 'tiktok', 'instagram', 'facebook', 'x', 'upload']))),
    author: safeOptional(safeStatus),
    caption: safeOptional(safeText),
    /** ENG-577 — declared in BOTH layers or the model never sees it. */
    on_screen_text: safeOptional(safeText),
    duration_seconds: safeOptional(safeValue(z.number().int().nonnegative().max(24 * 3600))),
    model: safeStatus,
    /** ENG-778 — the strict twin; both layers or the model never sees the cut-off flag. */
    partial: safeOptional(safeBoolean),
    /** ENG-1925 — the strict twin of `partial_reason`. */
    partial_reason: safeOptional(safeValue(z.enum(['finish_reason', 'no_breakdown', 'oversize', 'not_watched', 'duration_cap']))),
    transcript_mode: safeOptional(safeValue(z.enum(['verbatim', 'condensed']))),
    note: safeText,
  })),
  /** ENG-482 — the strict twin of the loose shape above. Both layers or the model sees neither. */
  scan_trending: safeOutputContract(safeObject({
    status: safeValue(z.enum(['found', 'nothing_found', 'uncorroborated', 'no_subject', 'platform_unreadable'])),
    platform: safeValue(z.enum(SCAN_PLATFORMS)),
    platform_label: safeString(40),
    window_hours: safeCount,
    window_enforced: safeBoolean,
    topics: safeArray(safeObject({
      rank: safeCount,
      topic: safeString(200),
      why_trending: safeString(500),
      traction: safeString(200),
      discussion_links: safeArray(safeUrl, MAX_LINKS_PER_TOPIC),
    }), MAX_SCAN_TOPICS),
    unreadable_reason: safeOptional(safeText),
    discarded_uncorroborated: safeOptional(safeCount),
    keywords_searched: safeOptional(safeArray(safeString(80), 2)),
    nothing_found_reason: safeOptional(safeShortText),
    // 400, not 200: on a generic ask this field carries the BEAT, capped at BEAT_MAX_CHARS = 400.
    // `safeString(200)` silently `slice`d it mid-word, so the model was shown a fragment of the
    // subject it searched while the adjacent `beat` field showed the full string — two contradictory
    // values in one result, with nothing raising an error.
    subject_scanned: safeString(400),
    subject_source: safeValue(z.enum(['operator', 'workspace_beat'])),
    beat: safeNullable(safeString(400)),
    off_beat: safeBoolean,
    note: safeText,
  })),
  /** ENG-577 — the strict twin of the loose shape above. Both layers or the model sees neither. */
  read_social_account: safeOutputContract(safeObject({
    platform: safeValue(z.literal('instagram')),
    account: safeString(120),
    window_hours: safeCount,
    status: safeValue(
      z.enum(['ok', 'nothing_in_window', 'unavailable', 'indeterminate', 'not_configured']),
    ),
    ranked_by: safeValue(z.literal('likes')),
    posts_returned: safeCount,
    posts: safeArray(safeObject({
      rank: safeCount,
      account: safeString(120),
      owner_confirmed: safeBoolean,
      post_url: safeUrl,
      posted_at: safeNullable(safeString(40)),
      post_type: safeNullable(safeString(40)),
      // `safeNullable`, never `safeCount` alone: an unreported like count must reach the model as
      // null. Coercing it to 0 would rank a post nobody measured against posts that were.
      likes: safeNullable(safeCount),
      comments: safeNullable(safeCount),
      caption: safeString(ACCOUNT_POST_CAPTION_CHARS),
    }), ACCOUNT_POSTS_MAX),
    note: safeText,
  })),
  remember_desk_habit: safeOutputContract(safeObject({
    kept: safeValue(z.boolean()),
    status: safeValue(z.enum(['recorded', 'duplicate', 'dropped'])),
    rule_text: safeString(200),
    signature: safeString(64),
    drop_reason: safeString(120),
    operator_note: safeString(400),
  })),
  ask_operator: safeOutputContract(safeObject({
    answers: safeString(8_000),
    skipped: safeValue(z.boolean()),
  })),
  complete_task: safeOutputContract(
    safeObject({ summary: safeString(4_000) }),
    { completed: true },
  ),
}
