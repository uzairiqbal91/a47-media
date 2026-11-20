import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  AGENT_TOOL_REGISTRY,
  EXPECTED_AGENT_TOOLS,
  getAgentToolRegistration,
  HEADLESS_FORBIDDEN_TOOLS,
  offeredAgentTools,
} from '@/lib/agent/tool-registry'
import { AGENT_TOOL_DEFINITIONS } from '@/lib/agent/tool-definitions'
import { resolveEnabledTools, toolDefinitionsFor } from '@/lib/agent/tool-policy'
import {
  MAX_CLARIFYING_OPTION_CHARS,
  MAX_CLARIFYING_QUESTION_CHARS,
} from '@/lib/agent/clarifying-questions'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { READ_SOCIAL_POST_CENTS, SEEDREAM_EDIT_CENTS, SEEDREAM_LAYER_RESERVE_CENTS, imageUsageCents } from '@/lib/usage/prices'
import {
  MAX_VIDEO_SOURCES_PER_RESEARCH,
  READ_ATTACHMENT_CREDIT_COST,
  READ_IMAGE_URL_CREDIT_COST,
  READ_SOCIAL_ACCOUNT_CREDIT_COST,
  SCAN_TRENDING_CREDIT_COST,
  WATCH_VIDEO_CREDIT_COST,
  WATCH_VIDEO_MAX_CREDIT_COST,
} from '@/lib/agent/tool-costs'
import { MAX_SCENES, MAX_SCENE_SECONDS } from '@/lib/agent/video/build-storyboard'
import {
  CAROUSEL_STYLE_CONTRACT_REASONS,
  resolveCarouselStyleContract,
} from '@/lib/content/carousel-style-contract'

const SAFE_SUCCESS_DATA: Record<string, unknown> = {
  // ENG-482 — deliberately carries NO article_id and NO source_urls. A scan is discovery: if this
  // fixture ever grows either field, the round-trip suites below would start proving the opposite of
  // the property the tool exists to guarantee.
  scan_trending: {
    status: 'found',
    platform: 'x',
    platform_label: 'X',
    window_hours: 48,
    window_enforced: true,
    topics: [{
      rank: 1,
      topic: 'UAE open finance licensing',
      why_trending: 'CBUAE published new participant rules.',
      traction: 'low',
      discussion_links: ['https://x.com/a/status/1'],
    }],
    subject_scanned: 'UAE banking and fintech regulation',
    subject_source: 'operator',
    beat: 'banking, fintech — for GCC finance professionals',
    off_beat: false,
    note: 'Leads, not sources.',
  },
  // ENG-577 — like the scan above, deliberately carries NO article_id and NO source_urls: a listing
  // of somebody's posts is chatter. `likes: null` on one row is load-bearing — Instagram does not
  // always report the count, and the contract must round-trip the absence rather than coerce a 0.
  read_social_account: {
    platform: 'instagram',
    account: '@lovindubai',
    window_hours: 24,
    status: 'ok',
    ranked_by: 'likes',
    posts_returned: 2,
    posts: [
      {
        rank: 1,
        account: '@lovindubai',
        owner_confirmed: true,
        post_url: 'https://www.instagram.com/p/Dabc123/',
        posted_at: '2026-09-08T04:00:00.000Z',
        post_type: 'Sidecar',
        likes: 4210,
        comments: 118,
        caption: 'Nine new openings in Dubai this week',
      },
      {
        rank: 2,
        account: '@lovindubai',
        owner_confirmed: false,
        post_url: 'https://www.instagram.com/p/Ddef456/',
        posted_at: null,
        post_type: null,
        likes: null,
        comments: null,
        caption: 'A collab repost the row did not attribute',
      },
    ],
    note: 'Leads, not sources.',
  },
  research_topic: {
    article_id: 'a',
    title: 't',
    summary: 's',
    source_count: 1,
    // ENG-335 KTD9 — `published_date` is part of the citation projection now. It was always produced
    // and always stripped here, which made the prompt's "describe it as recent only when source dates
    // support that claim" rule unsatisfiable: the model was told to check a date it could not see.
    sources: [{
      url: 'https://example.com',
      title: 'Source',
      source_name: 'Example',
      published_date: '2026-08-18',
      // ENG-276 R7/KTD7 — the structured label rides the citation projection, so it belongs in the
      // shape the exhaustive contract suites below round-trip. A field declared in the schemas but
      // absent from this fixture is one no layer is ever asked to preserve.
      source_class: 'press_release',
    }],
    // ENG-335 R12 — the window report rides on every success, so it belongs in the shape the
    // exhaustive contract suites below round-trip.
    recency: {
      requested_days: 2,
      effective_days: 30,
      widened: true,
      newest_source_date: '2026-08-01',
      posture: 'current_news',
      forced_news: true,
      note: 'Nothing was published in the requested window; the search widened.',
    },
    // ENG-276 R8/R11 — the gate report rides on every success, for the same reason `recency` does.
    source_quality: {
      dropped_count: 2,
      reasons: ['off_topic', 'paid_placement'],
      refill_ran: true,
      refill_skipped_no_budget: false,
      final_searched_count: 3,
      note: 'The source quality gate removed 2 sources before writing.',
    },
  },
  search_articles: {
    articles: [{ id: 'a', title: 't', summary: 's', date: '2026-07-23' }],
    count: 1,
  },
  read_social_post: {
    platform: 'x', url: 'https://x.com/NASA/status/1', text: 'Greetings from astronaut camp!', author: 'NASA',
    author_handle: 'NASA', posted_at: '2026-09-20T12:00:00.000Z', outbound_links: ['https://www.nasa.gov/x'], note: 'n',
  },
  generate_full_pipeline: {
    runId: 'r',
    format: 'text',
    reviewStatus: 'draft',
    article: 'a',
    gatedForApproval: false,
  },
  edit_carousel_image: {
    editId: '00000000-0000-4000-8000-000000000004',
    contentOutputId: 'content-1',
    sourceVariantId: '00000000-0000-4000-8000-000000000001',
    slideNumber: 1,
    status: 'queued',
    reservedCredits: 1,
    model: 'seedream-pro',
    note: 'The targeted edit is queued in the background. It is not ready yet.',
  },
  resolve_no_photo_slides: {
    contentOutputId: 'content-1',
    sourceVariantId: '00000000-0000-4000-8000-000000000001',
    slides: [2],
    choice: 'artwork',
    status: 'rendered',
    variantId: '00000000-0000-4000-8000-000000000005',
    renderedCount: 3,
    expectedCount: 3,
    note: 'Slide 2 was painted as artwork in the style set\'s look, as the operator chose.',
  },
  change_carousel_slides: {
    contentOutputId: 'content-1',
    sourceVariantId: '00000000-0000-4000-8000-000000000001',
    action: 'add',
    slides: [4],
    status: 'rendered',
    variantId: '00000000-0000-4000-8000-000000000006',
    slideCount: 5,
    renderedCount: 5,
    expectedCount: 5,
    note: 'Added slide 4 to the carousel, which now has 5 slides.',
  },
  decompose_carousel_image: {
    decompositionId: '00000000-0000-4000-8000-000000000003',
    contentOutputId: 'content-1',
    sourceVariantId: '00000000-0000-4000-8000-000000000001',
    slideNumber: 1,
    status: 'queued',
    size: 'auto',
    reservedCredits: 5,
    note: 'Layer decomposition is queued in the background. It is not ready yet.',
  },
  get_carousel_layer_decompositions: {
    contentOutputId: 'content-1',
    sourceVariantId: '00000000-0000-4000-8000-000000000001',
    slideNumber: 1,
    decompositions: [{
      decompositionId: '00000000-0000-4000-8000-000000000003',
      status: 'ready',
      prompt: 'Separate the presenter',
      size: 'auto',
      assetCount: 3,
      createdAt: '2026-09-08T00:00:00.000Z',
      completedAt: '2026-09-08T00:01:00.000Z',
      errorMessage: null,
      billingStatus: 'charged',
      creditsCharged: 1,
    }],
    note: 'The selected layer bundle is ready in Mission Control.',
  },
  get_workspace_status: {
    stats: {
      draft_count: 1,
      pending_review_count: 2,
      approved_count: 3,
      published_count: 4,
    },
    recentContent: [{
      id: 'c',
      title: 't',
      format: 'text',
      status: 'draft',
      createdAt: '2026-07-23T00:00:00.000Z',
      creator: { id: 'publisher-1', name: 'Publisher' },
    }],
  },
  search_knowledge: {
    status: 'ok',
    passages: [{ item_title: 'Field guide.docx', item_kind: 'file', location: 'section 1', text: 'We use the LAMP method.' }],
    count: 1,
    note: 'Background only.',
  },
  get_writer_inputs: {
    inputs: [{
      section: 'house_lens',
      label: 'House Lens',
      present: true,
      state: 'not_live',
      stateReason: 'A newer Master Lens draft (v5) is saved.',
      version: 3,
      savedAt: '2026-08-01T00:00:00.000Z',
      sourceId: 'lv-1',
      sourceTable: 'lens_versions',
      contentHash: null,
    }],
    lastGeneration: {
      runId: '00000000-0000-4000-8000-000000000009',
      contentOutputId: 'co-1',
      surface: 'pipeline_writer',
      recordedAt: '2026-08-02T00:00:00.000Z',
      entries: [{
        section: 'editorial_guideline',
        label: 'Editorial guideline',
        present: true,
        version: null,
        savedAt: null,
        contentHash: 'abc123def456',
        sourceId: 'gv-1',
        sourceTable: 'editorial_guideline_versions',
      }],
    },
    hasNotLiveInput: true,
    // null until U10 ships the company-fact sheet — NOT zero, which would assert a fact about an
    // unbuilt feature.
    pendingFactsAwaitingConfirmation: null,
  },
  review_content: {
    contentOutputId: 'c',
    action: 'approve',
    newStatus: 'approved',
    reason: null,
  },
  list_content_feed: {
    items: [{
      id: 'c',
      title: 't',
      summary: 's',
      format: 'text',
      status: 'draft',
      createdAt: '2026-07-23T00:00:00.000Z',
      creator: { id: 'publisher-1', name: 'Publisher' },
    }],
    count: 1,
  },
  publish_content: { contentOutputId: 'c', platforms: ['x'], status: 'published' },
  get_video_assembly: {
    id: 'c',
    assemblyId: 'c',
    version: 1,
    title: 't',
    format: 'video',
    videoUrl: null,
    totalDuration: 1,
    sceneCount: 1,
    reviewStatus: 'draft',
    videoStatus: 'storyboarding',
    videoStage: null,
    assemblyState: 'draft',
    counts: { completed: 0, failed: 0, pending: 1 },
    partialAccept: null,
    scenes: [{
      index: 0,
      sceneId: '00000000-0000-4000-8000-000000000003',
      title: 'Scene',
      duration: 1,
      renderStatus: null,
      error: null,
      clipReady: false,
      narrationReady: false,
      clipUrl: null,
      narrationUrl: null,
    }],
    sceneDetails: [{
      index: 0,
      sceneId: '00000000-0000-4000-8000-000000000003',
      startTime: 0,
      caption: 'Caption',
      confidence: null,
    }],
  },
  reorder_video_scenes: {
    assemblyId: '00000000-0000-4000-8000-000000000001',
    previousVersion: 1,
    version: 2,
    orderedSceneIds: ['00000000-0000-4000-8000-000000000003'],
  },
  render_video: { contentOutputId: 'c', status: 'rendering' },
  generate_video: {
    route: 'single_scene',
    generationId: 'g',
    creditCost: 5,
    durationSec: 5,
    model: 'seedance-2-0',
  },
  resolve_partial_video: { contentOutputId: 'c', action: 'retry_failed' },
  reframe_as_opinion: {
    reframed: true,
    research_derived: false,
    sources: [],
    instruction: 'Label it as opinion.',
  },
  read_image_url: {
    description: 'A newsroom image.',
    url: 'https://example.com/signed-image',
    path: 'chat-attachments/ws/image.png',
    bytes: 1024,
    note: 'Temporary reference.',
  },
  read_attachment: {
    description: 'A screenshot of a revenue chart.',
    path: 'agent-chat-attachments/ws/image.png',
    note: 'Conversation context only, never a source.',
  },
  watch_video: {
    transcript: 'Transcript',
    breakdown: 'Breakdown',
    source_url: 'https://www.youtube.com/watch?v=abc',
    model: 'google/gemini',
    note: 'Ephemeral.',
  },
  find_video_stills: { stills: 6, requested: 6, moments: [90, 1190, 2440], refunded: false, note: 'Six stills are in the gallery.' },
  make_reel: { reelId: '00000000-0000-4000-8000-000000000001', status: 'started', note: 'The reel is being made.' },
  make_slideshow: { status: 'started', note: 'Making the photo slideshow.' },
  reel_status: {
    reels: [{ reelId: '00000000-0000-4000-8000-000000000001', step: 'ready', reason: null, contentOutputId: 'co-1', creditedTo: '@creator', sourcePostUrl: 'https://x.com/creator/status/1' }],
    note: 'A ready reel is in this chat.',
  },
  remember_desk_habit: {
    kept: true,
    status: 'recorded',
    rule_text: 'Default to LinkedIn carousel.',
    signature: 'default_format_linkedin',
    drop_reason: '',
    operator_note: 'Saved. Confirm you will follow this on future turns.',
  },
  ask_operator: {
    answers: 'The operator answered your questions:\n- Which angle? — The regulatory angle',
    skipped: false,
  },
  complete_task: { summary: 'done' },
}

function injectUnknownFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(injectUnknownFields)
  if (!value || typeof value !== 'object') return value
  return {
    ...Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, injectUnknownFields(item)]),
    ),
    providerPayloadMarker: 'must-never-survive',
  }
}

describe('production agent tool registry', () => {
  it('is the exact duplicate-free tool inventory', () => {
    const names = AGENT_TOOL_REGISTRY.map((tool) => tool.name)

    expect(names).toEqual(EXPECTED_AGENT_TOOLS)
    expect(new Set(names).size).toBe(EXPECTED_AGENT_TOOLS.length)
  })

  /**
   * ENG-577 — the caps have to be IN the description, not only in the schema.
   *
   * Observed twice in three production runs: the model wrote a 133-character question, ajv rejected
   * it with `must NOT have more than 120 characters`, and the operator saw a red
   * `AI_InvalidToolInputError` block. ajv names no limit the model can act on, so a bound it is not
   * told about is one it discovers by failing in front of a human. Asserting the NUMBERS keeps the
   * text and the schema from drifting apart — a description quoting a stale cap is worse than none.
   */
  it('tells the model ask_operator\u2019s length caps, with the numbers the schema enforces', () => {
    const tool = getAgentToolRegistration('ask_operator')
    expect(tool).toBeDefined()
    const described = `${tool!.description} ${JSON.stringify(tool!.inputSchema)}`
    expect(described).toContain(String(MAX_CLARIFYING_QUESTION_CHARS))
    expect(described).toContain(String(MAX_CLARIFYING_OPTION_CHARS))
  })

  it('does not register retired avatar tools', () => {
    for (const name of ['generate_avatar', 'get_avatar_status', 'list_avatars', 'delete_avatar'] as const) {
      expect(getAgentToolRegistration(name)).toBeUndefined()
    }
    expect(offeredAgentTools()).not.toContain('generate_avatar')
    expect(offeredAgentTools()).toContain('research_topic')
    expect(offeredAgentTools()).toContain('complete_task')
    // ENG-478 — `ask_operator` MUST be here. This list is half the unattended guard: a stripped
    // tool is one a cron's model never sees. The other half is the executor's independent refusal,
    // asserted in tool-policy's own suite, because this strip is a hint and not a boundary.
    expect(HEADLESS_FORBIDDEN_TOOLS).toEqual([
      // ENG-482 — a scan PROPOSES work to a human. An unattended run has nobody to pick from the
      // list, so it would spend a live search to produce leads no one reads. ENG-529 (the daily
      // editorial routine, which superseded ENG-483) must revisit this deliberately rather than
      // inherit it by omission.
      'scan_trending',
      // ENG-577 — an account listing is a proposal to a human for the same reason a scan is: it
      // returns leads somebody has to choose from, and an unattended run has nobody to show them
      // to. It would spend an Apify run to produce a list no one reads.
      'read_social_account',
      // ENG-976 + ENG-453 — adding or redoing a slide is an operator's request in chat: an unattended
      // run has nobody asking for one.
      'change_carousel_slides',
      'publish_content',
      'reframe_as_opinion',
      'remember_desk_habit',
      'ask_operator',
    ])
  })

  // ENG-1217 — agent AI video was dropped on 10 Oct 2026. Its tools stay REGISTERED (old conversations,
  // effect-ledger rows and approvals still resolve the name) but the model is never offered them.
  it('never offers the dropped agent AI video tools to the model, but keeps them registered', () => {
    const dropped = ['generate_video', 'resolve_partial_video', 'render_video', 'get_video_assembly', 'reorder_video_scenes'] as const
    const allEnabled = new Set(AGENT_TOOL_REGISTRY.map((tool) => tool.name))
    const offered = offeredAgentTools({ enabled: allEnabled })
    const modelDefinitions = toolDefinitionsFor(allEnabled).map((definition) => definition.function.name)
    for (const name of dropped) {
      expect(getAgentToolRegistration(name)).toBeDefined()
      expect(getAgentToolRegistration(name)!.catalogStatus).not.toBe('active')
      expect(offered).not.toContain(name)
      expect(modelDefinitions).not.toContain(name)
    }
    // Retired = refused by the tool policy too, even for a workspace whose saved config names it.
    expect(getAgentToolRegistration('generate_video')!.catalogStatus).toBe('retired')
    expect(getAgentToolRegistration('resolve_partial_video')!.catalogStatus).toBe('retired')
    for (const enabled of [
      resolveEnabledTools({}),
      resolveEnabledTools({ enabledTools: ['generate_video', 'resolve_partial_video', 'research_topic'] }),
    ]) {
      expect(enabled.has('generate_video')).toBe(false)
      expect(enabled.has('resolve_partial_video')).toBe(false)
    }
    // No other tool points the model at generate_video — including make_reel / make_slideshow, which
    // are hidden here unless CHAT_REELS_ENABLED was set when the registry loaded.
    for (const tool of AGENT_TOOL_REGISTRY) {
      if ((dropped as readonly string[]).includes(tool.name)) continue
      expect(tool.description, tool.name).not.toContain('generate_video')
    }
  })

  it('declares versioned validation, approval, effect, retry, limits, and redaction metadata', () => {
    for (const tool of AGENT_TOOL_REGISTRY) {
      expect(tool.version).toBeGreaterThanOrEqual(1)
      expect(tool.inputSchema).toBeInstanceOf(z.ZodType)
      expect(tool.replayInputSchemas).toBeTypeOf('object')
      expect(tool.outputSchema).toBeInstanceOf(z.ZodType)
      expect(tool.safeOutputSchema).toBeInstanceOf(z.ZodType)
      expect(['read', 'local_cas', 'external_effect', 'async_effect', 'control']).toContain(tool.executionClass)
      expect(['never', 'publish_exact_action', 'destructive_external', 'accept_partial']).toContain(tool.approval)
      expect(['bounded_read', 'proven_pre_submit_only', 'observe_existing', 'none']).toContain(tool.retry)
      expect(['active', 'hidden', 'retired']).toContain(tool.catalogStatus)
      expect(['allowed', 'forbidden']).toContain(tool.headless)
      expect(tool.label.trim().length).toBeGreaterThan(0)
      expect(tool.maxCredits).toBeGreaterThanOrEqual(0)
      expect(tool.timeoutMs).toBeGreaterThan(0)
      expect(Array.isArray(tool.operationKeys)).toBe(true)
      expect(Object.keys(tool.operationCheckpoints)).toEqual(tool.operationKeys)
      expect(tool.privateArgAllowedFields).toEqual([])
      expect(typeof tool.renderSafeResult).toBe('function')
      for (const operationKey of tool.operationKeys) {
        expect(tool.operationCheckpoints[operationKey]?.schema).toBeInstanceOf(z.ZodType)
        expect(typeof tool.operationCheckpoints[operationKey]?.renderSafeCheckpoint).toBe('function')
      }
    }
  })

  it('generates the model definitions from the same schemas', () => {
    expect(AGENT_TOOL_DEFINITIONS.map((definition) => definition.function.name)).toEqual(
      EXPECTED_AGENT_TOOLS,
    )

    const reorder = AGENT_TOOL_DEFINITIONS.find(
      (definition) => definition.function.name === 'reorder_video_scenes',
    )
    expect(reorder?.function.parameters).toMatchObject({
      type: 'object',
      required: ['assemblyId', 'expectedVersion', 'orderedSceneIds'],
      properties: {
        assemblyId: { type: 'string' },
        expectedVersion: { type: 'integer' },
        orderedSceneIds: { type: 'array' },
      },
    })
  })

  it('accepts only the two supported optional research postures', () => {
    const research = getAgentToolRegistration('research_topic')!
    expect(research.inputSchema.safeParse({
      topic: 'Oil and the UAE',
      research_posture: 'evergreen',
    }).success).toBe(true)
    expect(research.inputSchema.safeParse({
      topic: 'Oil and the UAE',
      research_posture: 'breaking_news',
    }).success).toBe(false)
  })

  it('versions the stricter pipeline command while retaining its v1 replay decoder', () => {
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!
    const legacyTextArgs = {
      article_id: 'article-1',
      modality: 'text',
      format_description: 'A concise article',
    }

    expect(pipeline.version).toBe(2)
    expect(pipeline.inputSchema.safeParse(legacyTextArgs).success).toBe(false)
    expect(pipeline.replayInputSchemas[1]?.safeParse(legacyTextArgs).success).toBe(true)
    expect(pipeline.replayInputSchemas[2]).toBeUndefined()
  })

  it('ENG-334: accepts a v2 call that OMITS article_id, and still accepts one that carries it (R2, R8)', () => {
    // The widening has to be one-directional. Every v2 call already recorded in the effect ledger
    // carries `article_id`; if making it optional broke any of them, a durable replay would fail
    // validation on work that had already run.
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!
    const base = { modality: 'text', text_kind: 'article', format_description: 'A concise article' }

    expect(pipeline.inputSchema.safeParse(base).success).toBe(true)
    expect(pipeline.inputSchema.safeParse({ ...base, article_id: 'article-1' }).success).toBe(true)
    expect(pipeline.inputSchema.safeParse({
      modality: 'carousel',
      format_description: 'A five-slide explainer',
    }).success).toBe(true)
  })

  it('ENG-334: leaves the v1 replay schema REQUIRING article_id (R8)', () => {
    // `legacyPipelineInputSchema` exists to replay v1 calls exactly as they were recorded. Widening
    // it too would change how already-settled work decodes, for no benefit — nothing emits v1.
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!
    const legacyWithout = { modality: 'text', format_description: 'A concise article' }

    expect(pipeline.replayInputSchemas[1]?.safeParse(legacyWithout).success).toBe(false)
    expect(pipeline.replayInputSchemas[1]?.safeParse({
      ...legacyWithout,
      article_id: 'article-1',
    }).success).toBe(true)
  })

  it('rejects a whitespace-only v2 format description before it can erase structured article intent', () => {
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!

    expect(pipeline.inputSchema.safeParse({
      article_id: 'article-1',
      modality: 'text',
      text_kind: 'article',
      format_description: '   ',
    }).success).toBe(false)
  })

  /**
   * ENG-343 R3 — the description, the serialized schema and the system prompt must tell ONE story.
   *
   * They did not. The description opened with "(select angle, storyboard, generate)", inviting an
   * `angle` field that has never existed on any tool in the registry; it named neither `text_kind`
   * nor modality's four values; and the only `text_kind` explanation the model ever saw was one
   * sentence in the system prompt plus a `.describe()` buried inside a `oneOf` branch. ajv surfaces
   * neither key names nor allowed values in its errors, so whatever these two do not say is
   * something the model has to guess at from a nameless rejection — 11 times, in the worst run.
   */
  it('states the whole generate_full_pipeline contract in the description the model reads', () => {
    const { description } = getAgentToolRegistration('generate_full_pipeline')!

    expect(description).toContain('text_kind')
    expect(description).toContain('instructions')
    for (const modality of ['text', 'carousel', 'image', 'audio']) {
      expect(description, modality).toContain(`"${modality}"`)
    }
    // The phrase that invited the invented field, and the correction that replaces it.
    expect(description).not.toMatch(/select angle/i)
    expect(description).toMatch(/no separate angle parameter/i)
  })

  it('says the same thing in the system prompt, which is the other half of what the model reads', () => {
    // Read from source: `buildAgentSystemPrompt` needs a workspace, a brand kit and a lens, and the
    // sentence under test is a static line in the template. A drift between these two is invisible
    // until a live run pays for it.
    const source = readFileSync(join(process.cwd(), 'src/lib/agent/workspace-context.ts'), 'utf8')
    const line = source.split('\n').find((candidate) =>
      candidate.includes('generate_full_pipeline is FREE-FORM'))!

    expect(line).toBeDefined()
    expect(line).toContain('text_kind')
    expect(line).toMatch(/text \| carousel \| image \| audio/)
    // Not merely "the word appears": the prompt has to route craft direction to the field BY NAME
    // and say there is no other home for it, which is the claim the description also makes.
    expect(line).toMatch(/in\s+\\`instructions\\`/)
    expect(line).toMatch(/no separate angle parameter/i)
    // The collision that produced `modality: "article"` — stated in both places, or in neither.
    expect(line).toMatch(/"article" is a text_kind/)
    expect(getAgentToolRegistration('generate_full_pipeline')!.description)
      .toMatch(/"article" is a text_kind/)
  })

  /**
   * ENG-979 — an attached logo reached the painter only as `reference_images` (prod dd25afc0): it
   * styled the deck and was placed nowhere. The field exists only if the model is told, in all three
   * places it reads: the schema, the description and the system prompt.
   */
  it('tells the model about logo_image in the schema, the description and the system prompt', () => {
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!
    expect(pipeline.inputSchema.safeParse({
      article_id: 'article-1',
      modality: 'carousel',
      format_description: 'a deck with our logo',
      logo_image: 'agent-chat-attachments/ws/logo.png',
    }).success).toBe(true)
    expect(pipeline.description).toMatch(/- logo_image \(optional, modality "carousel" only\)[^\n]*SAID is the logo[^\n]*Never also in slide_photos or reference_images/)
    expect(pipeline.description).toMatch(/Optional fields the schema also accepts:[^\n]*logo_image/)
    const source = readFileSync(join(process.cwd(), 'src/lib/agent/workspace-context.ts'), 'utf8')
    const line = source.split('\n').find((candidate) => candidate.includes('WHEN THE OPERATOR HANDS YOU A LOGO'))!
    expect(line).toMatch(/\\`logo_image\\`[\s\S]*NOT reference_images[\s\S]*NOT slide_photos/)
    expect(line).toMatch(/never decide from what an image looks like/)
  })

  it('keeps workflow tool inputs free of unsupported JSON Schema formats', () => {
    for (const tool of AGENT_TOOL_REGISTRY) {
      const jsonSchema = z.toJSONSchema(tool.inputSchema, { target: 'draft-7' })
      expect(JSON.stringify(jsonSchema)).not.toMatch(/"format":"[^"]+"/)
    }
  })

  it('looks up only registered names and strips sensitive result fields', () => {
    expect(getAgentToolRegistration('not_a_tool')).toBeUndefined()
    const research = getAgentToolRegistration('research_topic')
    expect(research).toBeDefined()
    expect(
      research?.renderSafeResult({
        success: true,
        data: {
          article_id: 'article-1',
          title: 'Safe title',
          summary: 'Safe summary',
          source_count: 0,
          sources: [],
          apiKey: 'must-not-survive',
        },
      }),
    ).toEqual({
      success: true,
      data: {
        article_id: 'article-1',
        title: 'Safe title',
        summary: 'Safe summary',
        source_count: 0,
        sources: [],
      },
    })
  })

  it('classifies effect retries without granting blind post-contact reclaim', () => {
    for (const tool of AGENT_TOOL_REGISTRY) {
      if (tool.executionClass === 'external_effect' || tool.executionClass === 'async_effect') {
        expect(['proven_pre_submit_only', 'observe_existing']).toContain(tool.retry)
      }
    }
  })

  it('declares the exact replay checkpoints Task 6 will implement', () => {
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!
    expect(pipeline.operationKeys).toEqual([
      'prepare',
      'generate-angles',
      'select-angle',
      'build-storyboard',
      'generate-content',
      'run-compliance',
      'render-carousel',
      'synthesize-audio',
      'finalize',
    ])

    const examples: Record<string, unknown> = {
      prepare: { runId: 'run-1' },
      'generate-angles': { runId: 'run-1', angleIds: ['angle-1'] },
      'select-angle': { runId: 'run-1', selectedAngleId: 'angle-1' },
      'build-storyboard': { runId: 'run-1', storyboardId: 'storyboard-1' },
      'generate-content': { runId: 'run-1', contentOutputId: 'content-1' },
      'run-compliance': {
        runId: 'run-1',
        contentOutputId: 'content-1',
        compliancePieceId: 'compliance-1',
      },
      'render-carousel': {
        runId: 'run-1',
        contentOutputId: 'content-1',
        artifactId: 'carousel-1',
      },
      'synthesize-audio': {
        runId: 'run-1',
        contentOutputId: 'content-1',
        skipped: true,
      },
      finalize: { runId: 'run-1', contentOutputId: 'content-1' },
    }

    for (const operationKey of pipeline.operationKeys) {
      const contract = pipeline.operationCheckpoints[operationKey]!
      expect(contract.schema.safeParse(examples[operationKey]).success, operationKey).toBe(true)
      expect(contract.renderSafeCheckpoint(examples[operationKey])).toEqual(examples[operationKey])
      // Extra working-payload keys are stripped into the ledger, not rejected. Handlers from
      // `createDefaultContentPipelineOperations` return them; `.strict()` left those ops
      // unsettled after the fence fix (ENG-193).
      const withExtra = { ...examples[operationKey] as object, extra: true }
      const stripped = contract.schema.safeParse(withExtra)
      expect(stripped.success, operationKey).toBe(true)
      expect(stripped.data).toEqual(examples[operationKey])
      expect(stripped.data).not.toHaveProperty('extra')
    }

    const prepare = pipeline.operationCheckpoints.prepare!
    // Unknown sibling keys strip away — only `runId` lands in the durable checkpoint.
    expect(prepare.schema.safeParse({
      runId: 'run-1',
      id: 'provider-1',
      status: 'completed',
      output: { unsafe: true },
      usage: { credits: 1 },
    }).success).toBe(true)
    expect(prepare.schema.safeParse({
      runId: 'run-1',
      id: 'provider-1',
      status: 'completed',
      output: { unsafe: true },
      usage: { credits: 1 },
    }).data).toEqual({ runId: 'run-1' })
    // A wholly wrong shape (tool output wrapping) still fails — required keys missing.
    expect(prepare.schema.safeParse({
      success: true,
      data: {
        runId: 'run-1',
        format: 'text',
        reviewStatus: 'draft',
        article: 'article',
        gatedForApproval: false,
      },
    }).success).toBe(false)
  })

  it('enforces an exact bounded contract for every registered operation', () => {
    const examples: Record<string, Record<string, unknown>> = {
      research_topic: {
        research: { articleId: 'article-1', sourceIds: ['source-1'], researchPosture: 'evergreen' },
        persist_article: { articleId: 'article-1', researchPosture: 'evergreen' },
      },
      generate_full_pipeline: {
        prepare: { runId: 'run-1' },
        'generate-angles': { runId: 'run-1', angleIds: ['angle-1'] },
        'select-angle': { runId: 'run-1', selectedAngleId: 'angle-1' },
        'build-storyboard': { runId: 'run-1', storyboardId: 'storyboard-1' },
        'generate-content': { runId: 'run-1', contentOutputId: 'content-1' },
        'run-compliance': {
          runId: 'run-1',
          contentOutputId: 'content-1',
          compliancePieceId: null,
        },
        'render-carousel': {
          runId: 'run-1',
          contentOutputId: 'content-1',
          skipped: true,
        },
        'synthesize-audio': {
          runId: 'run-1',
          contentOutputId: 'content-1',
          artifactId: 'audio-1',
        },
        finalize: { runId: 'run-1', contentOutputId: 'content-1' },
      },
      edit_carousel_image: {
        edit_image: {
          editId: 'edit-1',
          contentOutputId: 'content-1',
          sourceVariantId: 'variant-1',
          slideNumber: 1,
        },
      },
      resolve_no_photo_slides: {
        resolve: {
          contentOutputId: 'content-1',
          sourceVariantId: 'variant-1',
          status: 'rendered',
          resultVariantId: 'variant-2',
        },
      },
      change_carousel_slides: {
        change: {
          contentOutputId: 'content-1',
          sourceVariantId: 'variant-1',
          action: 'add',
          status: 'rendered',
          resultVariantId: 'variant-2',
        },
      },
      decompose_carousel_image: {
        queue_decomposition: {
          decompositionId: 'decomposition-1',
          contentOutputId: 'content-1',
          sourceVariantId: 'variant-1',
          slideNumber: 1,
        },
      },
      get_carousel_layer_decompositions: {},
      review_content: {
        review_status: { contentOutputId: 'content-1', newStatus: 'approved' },
      },
      publish_content: Object.fromEntries(
        ['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x'].map((platform) => [
          platform,
          { platform, status: 'published', postId: `post-${platform}` },
        ]),
      ),
      reorder_video_scenes: {
        reorder: { assemblyId: 'assembly-1', version: 2 },
      },
      render_video: {
        submit_render: { resourceId: 'render-1' },
        observe_render: { resourceId: 'render-1' },
      },
      generate_video: {
        // `decisionId` is required by the checkpoint since ENG-186's routing decision ledger.
        route: { route: 'single_scene', decisionId: '11111111-1111-4111-8111-111111111111' },
        submit_generation: { resourceId: 'video-1' },
        observe_generation: { resourceId: 'video-1' },
      },
      resolve_partial_video: {
        retry_failed_scenes: {
          contentOutputId: 'content-1',
          action: 'retry_failed',
        },
        accept_partial_stitch: {
          contentOutputId: 'content-1',
          action: 'accept_partial',
        },
      },
      read_image_url: {
        analyze_image: { completed: true },
      },
      // ENG-482 — the scan is an inspection: nothing is persisted, so the checkpoint records only
      // that the paid search ran, which is exactly what a replay must not repeat.
      scan_trending: {
        scan_social: { completed: true },
      },
      // ENG-577 — same reasoning: a listing persists nothing, so the checkpoint records only that
      // the paid Apify run happened, which is exactly what a replay must not repeat.
      read_social_account: {
        read_account_posts: { completed: true },
      },
      read_attachment: {
        analyze_attachment: { completed: true },
      },
      watch_video: {
        analyze_video: { completed: true },
      },
      find_video_stills: {
        extract_stills: { completed: true },
      },
      make_reel: {
        start_reel: { completed: true },
      },
      make_slideshow: {
        start_slideshow: { completed: true },
      },
    }

    for (const registration of AGENT_TOOL_REGISTRY) {
      for (const operationKey of registration.operationKeys) {
        const example = examples[registration.name]?.[operationKey]
        expect(example, `${registration.name}:${operationKey}`).toBeDefined()
        const contract = registration.operationCheckpoints[operationKey]!
        expect(contract.schema.safeParse(example).success).toBe(true)
        expect(contract.renderSafeCheckpoint(example)).toEqual(example)
        const withUnexpected = { ...example as object, unexpected: true }
        const parsedExtra = contract.schema.safeParse(withUnexpected)
        if (registration.name === 'generate_full_pipeline') {
          // Pipeline handlers return working payloads alongside identity fields; strip, don't reject.
          expect(parsedExtra.success).toBe(true)
          expect(parsedExtra.data).toEqual(example)
        } else {
          expect(parsedExtra.success).toBe(false)
        }
      }
    }
  })

  /**
   * ENG-334 — the disclosure has to survive BOTH output-contract layers.
   *
   * `renderSafeResult` projects and then re-validates strictly, so a field declared in only one of
   * `TOOL_OUTPUT_SCHEMAS` / `TOOL_SAFE_OUTPUT_CONTRACTS` is deleted before the model ever sees it —
   * which is exactly how the queued-graphic markers went missing while the system prompt kept
   * pointing at them. The prompt now points at `articleIdRescue.note` the same way.
   */
  it('lets the article-id rescue disclosure through both pipeline output layers', () => {
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!
    const articleIdRescue = {
      corrected: true,
      reason: 'wrong_id',
      suppliedArticleId: '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f22',
      articleId: '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21',
      note: 'The article_id you passed matched no article available to this client.',
    }
    const result = {
      success: true,
      data: {
        runId: 'run-1',
        format: 'Text',
        reviewStatus: 'pending_review',
        article: 'DAP convention',
        gatedForApproval: false,
        articleIdRescue,
      },
    }

    expect(pipeline.outputSchema.safeParse(result).success).toBe(true)
    expect(pipeline.renderSafeResult(result)).toEqual(result)
  })

  /**
   * ENG-217 — carousel QA must survive BOTH output-contract layers, same pairing rule as
   * `articleIdRescue` and the queued-graphic markers above.
   */
  it('lets carousel QA disclosure through both pipeline output layers', () => {
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!
    const carouselQa = {
      status: 'unknown' as const,
      renderedCount: 0,
      expectedCount: 5,
      reasonCodes: ['qa_snapshot_unavailable'],
      safeSummary: 'Carousel QA evidence is unavailable; manual review is required.',
    }
    const result = {
      success: true,
      data: {
        runId: 'run-1',
        format: 'Carousel',
        reviewStatus: 'pending_review',
        article: 'DAP convention',
        gatedForApproval: false,
        carouselQa,
      },
    }

    expect(pipeline.outputSchema.safeParse(result).success).toBe(true)
    expect(pipeline.renderSafeResult(result)).toEqual(result)
  })

  /**
   * ENG-427 / ENG-420 — EVERY carousel style-contract reason must survive both layers.
   * The strict layer is `z.enum(CAROUSEL_STYLE_CONTRACT_REASONS)`; iterating that
   * tuple (not a hand-copied list) is the point — a reason added to the producer
   * without updating the tuple cannot typecheck, and a tuple member missing from
   * the schema cannot compile.
   */
  it.each([...CAROUSEL_STYLE_CONTRACT_REASONS])(
    'lets a carousel style contract with reasonCode %s through both pipeline output layers',
    (reasonCode) => {
      const pipeline = getAgentToolRegistration('generate_full_pipeline')!
      const result = {
        success: true,
        data: {
          runId: 'run-1',
          format: 'Carousel',
          reviewStatus: 'pending_review',
          article: 'DAP convention',
          gatedForApproval: false,
          carouselStyleContract: {
            slideCount: 10,
            requestedSlideCount: 10,
            requestedSlideCountSource: 'operator_request',
            selectedReferenceCount: 0,
            referenceSlideCount: 0,
            referenceComplete: null,
            source: 'request_or_preset',
            fidelityMode: 'exact_reference',
            countMismatch: false,
            exactPositionMapping: false,
            reasonCode,
            warning: null,
          },
        },
      }

      expect(pipeline.outputSchema.safeParse(result).success).toBe(true)
      expect(pipeline.renderSafeResult(result)).toEqual(result)
    },
  )

  it('still rejects a reason code the producer cannot emit', () => {
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!
    const result = {
      success: true,
      data: {
        runId: 'run-1',
        format: 'Carousel',
        reviewStatus: 'pending_review',
        article: 'DAP convention',
        gatedForApproval: false,
        carouselStyleContract: {
          slideCount: 10,
          requestedSlideCount: 10,
          requestedSlideCountSource: 'operator_request',
          selectedReferenceCount: 0,
          referenceSlideCount: 0,
          referenceComplete: null,
          source: 'request_or_preset',
          fidelityMode: 'exact_reference',
          countMismatch: false,
          exactPositionMapping: false,
          reasonCode: 'not_a_real_reason',
          warning: null,
        },
      },
    }

    expect(pipeline.outputSchema.safeParse(result).success).toBe(false)
  })

  /**
   * ENG-427 — the production shape, end to end: a 13-slide request resolves to 10 and the sentence
   * that says so reaches the model. The agent is told to relay `carouselStyleContract.warning`
   * verbatim, so a warning stripped by either layer is a silently different deck.
   */
  it('carries the slide-ceiling notice for a 13-slide request through both pipeline output layers', () => {
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!
    const carouselStyleContract = resolveCarouselStyleContract({ requestedSlideCount: 13 })
    expect(carouselStyleContract.slideCount).toBe(10)

    const result = {
      success: true,
      data: {
        runId: 'run-1',
        format: 'Carousel',
        reviewStatus: 'pending_review',
        article: 'DAP convention',
        gatedForApproval: false,
        carouselStyleContract,
      },
    }

    expect(pipeline.outputSchema.safeParse(result).success).toBe(true)
    expect(pipeline.renderSafeResult(result)).toEqual(result)
    const rendered = pipeline.renderSafeResult(result) as {
      data: { carouselStyleContract: { warning: string | null } }
    }
    expect(rendered.data.carouselStyleContract.warning).toContain('13-slide carousel was requested')
  })

  /**
   * ENG-427 Defect 2 — the authorship flag must survive BOTH output layers.
   *
   * `renderSafeResult` projects and then re-validates strictly, so a field declared in only one of
   * `TOOL_OUTPUT_SCHEMAS` / `TOOL_SAFE_OUTPUT_CONTRACTS` is deleted before the model sees it. The
   * prompt now forbids claiming authorship of a row unless `fromThisConversation` is true — a rule
   * that is not merely useless but ACTIVELY HARMFUL if the field is stripped, because every row
   * would read as unowned while the agent is told to look for the flag.
   */
  it('lets the feed authorship flag through both list_content_feed output layers', () => {
    const feed = getAgentToolRegistration('list_content_feed')!
    const result = {
      success: true,
      data: {
        items: [
          {
            id: 'co-1',
            title: 'Mine',
            summary: 'produced by this turn',
            format: 'Carousel',
            status: 'draft',
            createdAt: '2026-08-27T15:42:00Z',
            creator: null,
            fromThisConversation: true,
          },
          {
            id: 'co-2',
            title: 'Theirs',
            summary: 'a neighbouring chat',
            format: 'Carousel',
            status: 'pending_review',
            createdAt: '2026-08-27T15:31:05Z',
            creator: null,
            fromThisConversation: false,
          },
        ],
        count: 2,
      },
    }

    expect(feed.outputSchema.safeParse(result).success).toBe(true)
    const rendered = feed.renderSafeResult(result) as {
      data: { items: Array<{ id: string; fromThisConversation?: boolean }> }
    }
    expect(rendered.data.items.map((i) => i.fromThisConversation)).toEqual([true, false])
  })

  it('lets real checkpoint carousel QA through both pipeline output layers', () => {
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!
    const carouselQa = {
      status: 'pass' as const,
      renderedCount: 4,
      expectedCount: 4,
      reasonCodes: [] as string[],
      safeSummary: 'All 4 slides rendered and passed QA.',
    }
    const result = {
      success: true,
      data: {
        runId: 'run-1',
        format: 'Carousel',
        reviewStatus: 'pending_review',
        article: 'DAP convention',
        gatedForApproval: false,
        carouselQa,
      },
    }

    expect(pipeline.outputSchema.safeParse(result).success).toBe(true)
    expect(pipeline.renderSafeResult(result)).toEqual(result)
  })

  it('accepts the omitted-id fill, whose supplied id is null, through the same layers', () => {
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!
    const result = {
      success: true,
      data: {
        runId: 'run-1',
        format: 'Text',
        reviewStatus: 'pending_review',
        article: 'DAP convention',
        gatedForApproval: false,
        articleIdRescue: {
          corrected: true,
          reason: 'omitted_id',
          suppliedArticleId: null,
          articleId: '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21',
          note: 'No article_id was passed.',
        },
      },
    }

    expect(pipeline.outputSchema.safeParse(result).success).toBe(true)
    expect(pipeline.renderSafeResult(result)).toEqual(result)
  })

  /**
   * ENG-365 — the confidence score is gone from the pipeline result, and the contract is what
   * enforces that, not the producer.
   *
   * The pipeline layers are the ones that fail loudly: `confidenceScore` was REQUIRED in both
   * `TOOL_OUTPUT_SCHEMAS` and `TOOL_SAFE_OUTPUT_CONTRACTS`, so a producer that stopped emitting it
   * while either declaration stood would have been handed `INVALID_TOOL_RESULT` on every
   * generation — `renderSafeResult` substitutes rather than throws.
   */
  it('accepts a pipeline result with no confidenceScore, and never projects one', () => {
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!
    const result = {
      success: true,
      data: {
        runId: 'run-1',
        format: 'Text',
        reviewStatus: 'pending_review',
        article: 'DAP convention',
        gatedForApproval: false,
      },
    }

    expect(pipeline.outputSchema.safeParse(result).success).toBe(true)
    expect(pipeline.renderSafeResult(result)).toEqual(result)
    const rendered = pipeline.renderSafeResult(result) as { data: Record<string, unknown> }
    expect(Object.keys(rendered.data)).not.toContain('confidenceScore')
  })

  /**
   * ENG-365 KTD2 — assert the STRIP, not mere absence.
   *
   * `get_workspace_status` and `list_content_feed` declare their items as `z.looseObject` on layer 1
   * and their fields as optional on layer 2, so neither a forgotten producer edit nor a forgotten
   * contract edit reds anything here. Asserting that a fixture which never supplied the field comes
   * back without it is vacuous. Feeding an adversarial item that still carries it is not: the item
   * only comes back clean because the safe projection no longer declares the key.
   */
  it('strips confidenceScore off the feed and workspace-status items even when a producer still sends it', () => {
    const status = getAgentToolRegistration('get_workspace_status')!
    const statusResult = {
      success: true,
      data: {
        stats: { draft_count: 1, pending_review_count: 2, approved_count: 3, published_count: 4 },
        recentContent: [{
          id: 'c',
          title: 't',
          format: 'text',
          status: 'draft',
          confidenceScore: 45,
          createdAt: '2026-08-20T00:00:00.000Z',
          creator: { id: 'publisher-1', name: 'Publisher' },
        }],
      },
    }
    const renderedStatus = status.renderSafeResult(statusResult) as {
      data: { recentContent: Array<Record<string, unknown>> }
    }
    expect(renderedStatus.data.recentContent[0]).not.toHaveProperty('confidenceScore')
    expect(renderedStatus.data.recentContent[0].status).toBe('draft')

    const feed = getAgentToolRegistration('list_content_feed')!
    const feedResult = {
      success: true,
      data: {
        items: [{
          id: 'c',
          title: 't',
          summary: 's',
          format: 'text',
          status: 'draft',
          confidenceScore: 45,
          createdAt: '2026-08-20T00:00:00.000Z',
          creator: { id: 'publisher-1', name: 'Publisher' },
        }],
        count: 1,
      },
    }
    const renderedFeed = feed.renderSafeResult(feedResult) as {
      data: { items: Array<Record<string, unknown>> }
    }
    expect(renderedFeed.data.items[0]).not.toHaveProperty('confidenceScore')
    expect(renderedFeed.data.items[0].summary).toBe('s')
  })

  it('lets the rescue disclosure through on every supported generate_video route', () => {
    const articleIdRescue = {
      corrected: true,
      reason: 'omitted_id',
      suppliedArticleId: null,
      articleId: '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21',
      note: 'The server used the article research created in this message.',
    }
    const video = getAgentToolRegistration('generate_video')!
    const routes: Array<Record<string, unknown>> = [
      { route: 'single_scene', generationId: 'gen-1', articleIdRescue },
      {
        route: 'multi_scene',
        needsReview: true,
        contentOutputId: 'output-1',
        sceneCount: 3,
        reason: 'long script',
        message: 'Storyboard is awaiting review.',
        articleIdRescue,
      },
    ]

    for (const data of routes) {
      const result = { success: true, data }
      expect(video.outputSchema.safeParse(result).success, String(data.route)).toBe(true)
      const rendered = video.renderSafeResult(result) as { data: Record<string, unknown> }
      expect(rendered.data.articleIdRescue, String(data.route)).toEqual(articleIdRescue)
    }
  })

  it('keeps version-1 research checkpoints compatible with pre-posture ledger rows', () => {
    const registration = getAgentToolRegistration('research_topic')!
    const legacy = {
      research: { articleId: 'article-1', sourceIds: ['source-1'] },
      persist_article: { articleId: 'article-1' },
    }

    for (const [operationKey, checkpoint] of Object.entries(legacy)) {
      const contract = registration.operationCheckpoints[operationKey]!
      expect(contract.schema.safeParse(checkpoint).success).toBe(true)
      expect(contract.renderSafeCheckpoint(checkpoint)).toEqual(checkpoint)
    }
  })

  /**
   * ENG-335 — the recency window survives the durable checkpoint in BOTH directions.
   *
   * Forward: a checkpoint carrying the window must parse and render, or `persist_article` cannot
   * rebuild the report the prompt tells the model to relay. Backward: the test above proves a
   * checkpoint written before this field still replays, which is what keeps an in-flight turn alive
   * across the deploy.
   */
  /**
   * ENG-276 R11/KTD10 — the gate report survives the durable checkpoint in BOTH directions.
   *
   * The `research` operation WRITES it and `persist_article` REBUILDS the block from it, and both
   * schemas are `.strict()`. A field declared on only one is deleted between the two while the
   * prompt keeps pointing at it — the ENG-217 failure, one ticket later.
   */
  it('carries the source-quality report through BOTH research checkpoints', () => {
    const registration = getAgentToolRegistration('research_topic')!
    const sourceQuality = {
      dropped_count: 2,
      reasons: ['off_topic', 'paid_placement'],
      refill_ran: true,
      refill_skipped_no_budget: false,
      final_searched_count: 3,
    }
    const withReport = {
      research: {
        articleId: 'article-1',
        sourceIds: ['source-1'],
        researchPosture: 'current_news',
        sourceQuality,
        searchFillTarget: 5,
      },
      persist_article: {
        articleId: 'article-1',
        researchPosture: 'current_news',
        sourceQuality,
        searchFillTarget: 5,
      },
    }

    for (const [operationKey, checkpoint] of Object.entries(withReport)) {
      const contract = registration.operationCheckpoints[operationKey]!
      expect(contract.schema.safeParse(checkpoint).success, operationKey).toBe(true)
      expect(contract.renderSafeCheckpoint(checkpoint)).toEqual(checkpoint)
    }
  })

  it('carries the recency window through the research checkpoint', () => {
    const registration = getAgentToolRegistration('research_topic')!
    const recency = {
      requested_days: 2,
      effective_days: 30,
      widened: true,
      newest_source_date: '2026-08-01',
      posture: 'current_news',
      forced_news: true,
    }
    const withWindow = {
      research: { articleId: 'article-1', sourceIds: ['source-1'], researchPosture: 'current_news', recency },
      persist_article: { articleId: 'article-1', researchPosture: 'current_news', recency },
    }

    for (const [operationKey, checkpoint] of Object.entries(withWindow)) {
      const contract = registration.operationCheckpoints[operationKey]!
      expect(contract.schema.safeParse(checkpoint).success, operationKey).toBe(true)
      expect(contract.renderSafeCheckpoint(checkpoint)).toEqual(checkpoint)
    }
  })

  /**
   * ENG-335 R12/KTD7 — the widened window survives BOTH output-contract layers.
   *
   * The same assertion `articleIdRescue` gets above, for the same reason: `renderSafeResult` projects
   * and then re-validates strictly, so a field declared in only one of the two layers is deleted
   * before the model sees it while the prompt keeps pointing at it.
   */
  it('lets a widened recency window and the five advisory fields through both output layers', () => {
    const research = getAgentToolRegistration('research_topic')!
    const result = {
      success: true,
      data: {
        ...SAFE_SUCCESS_DATA.research_topic as object,
        read_urls: ['https://example.com/read'],
        unread_urls: ['https://example.com/unread'],
        thin_urls: ['https://example.com/thin'],
        unverified_reason: 'social_only',
        unverified_note: 'Every source for this piece is a social post.',
      },
    }

    expect(research.outputSchema.safeParse(result).success).toBe(true)
    expect(research.renderSafeResult(result)).toEqual(result)
  })

  it('R2 — the research tool description carries no year for the model to copy into a query', () => {
    const research = getAgentToolRegistration('research_topic')!
    const input = z.toJSONSchema(research.inputSchema) as {
      properties?: Record<string, { description?: string; enum?: string[] }>
    }

    // The old example was "Malaysia 2026 budget housing measures". The model has never been told what
    // year it is, so an example with one taught it to guess — and on 2026-08-17 it guessed wrong and
    // returned a 17-month-old story that every downstream layer accepted.
    expect(input.properties?.topic?.description ?? '').not.toMatch(/\b(19|20)\d{2}\b/)
    expect(research.description).not.toMatch(/\b(19|20)\d{2}\b/)
    // And the widen token is an ENUM, not a number — a number can arrive as the string "7" across
    // the durable step boundary, and no repair hook exists or may be added.
    expect(input.properties?.widen_search?.enum).toEqual(['week', 'month', 'year', 'all'])
  })

  it('every previously valid research_topic call still validates — widen_search is a pure widening', () => {
    const research = getAgentToolRegistration('research_topic')!
    const recorded = [
      { topic: 'Malaysia budget housing measures' },
      { topic: 'Malaysia budget', research_posture: 'evergreen' },
      { topic: 'Malaysia budget', source_urls: ['https://example.com/a'] },
      { topic: 'Malaysia budget', research_posture: 'current_news', source_urls: ['https://example.com/a'] },
    ]

    for (const call of recorded) {
      expect(research.inputSchema.safeParse(call).success, JSON.stringify(call)).toBe(true)
    }
    expect(research.inputSchema.safeParse({ topic: 'Malaysia budget', widen_search: 'month' }).success).toBe(true)
    // An unknown token is rejected rather than silently coerced into a window nobody asked for.
    expect(research.inputSchema.safeParse({ topic: 'Malaysia budget', widen_search: 'decade' }).success).toBe(false)
  })

  it('uses a distinct, meaningful output contract for every tool', () => {
    const schemas = AGENT_TOOL_REGISTRY.map((tool) => z.toJSONSchema(tool.outputSchema))
    expect(schemas.every((schema) => JSON.stringify(schema).includes('"success"'))).toBe(true)
    expect(new Set(schemas.map((schema) => JSON.stringify(schema))).size).toBe(EXPECTED_AGENT_TOOLS.length)

    for (const tool of AGENT_TOOL_REGISTRY) {
      expect(tool.outputSchema.safeParse({}).success).toBe(false)
      expect(tool.outputSchema.safeParse({ success: false, error: 'safe refusal' }).success).toBe(true)
      expect(tool.renderSafeResult({ apiKey: 'secret' } as never)).toEqual({
        success: false,
        error: 'Tool result did not match its registered output contract.',
      })
    }
  })

  it('validates representative success and invalid success results for every tool', () => {
    for (const tool of AGENT_TOOL_REGISTRY) {
      const envelope = {
        success: true,
        ...(tool.name === 'complete_task' ? { completed: true } : {}),
        data: SAFE_SUCCESS_DATA[tool.name],
      }
      expect(tool.outputSchema.safeParse(envelope).success, tool.name).toBe(true)
      expect(tool.outputSchema.safeParse({ success: true, data: { wrong: true } }).success, tool.name).toBe(false)
    }
  })

  it('strictly projects every tool result through an exhaustive nested safe contract', () => {
    for (const tool of AGENT_TOOL_REGISTRY) {
      const envelope = {
        success: true,
        ...(tool.name === 'complete_task' ? { completed: true } : {}),
        data: SAFE_SUCCESS_DATA[tool.name],
      }
      const adversarial = injectUnknownFields(envelope)
      const rendered = tool.renderSafeResult(adversarial as never)
      const safeOutputSchema = (tool as unknown as {
        safeOutputSchema?: z.ZodType<unknown>
      }).safeOutputSchema

      expect(safeOutputSchema, tool.name).toBeInstanceOf(z.ZodType)
      if (!safeOutputSchema) continue
      expect(safeOutputSchema.safeParse(rendered).success, tool.name).toBe(true)
      expect(JSON.stringify(rendered), tool.name).not.toContain('providerPayloadMarker')
      expect(JSON.stringify(rendered), tool.name).not.toContain('must-never-survive')
      expect(safeOutputSchema.safeParse(adversarial).success, tool.name).toBe(false)

      const failed = tool.renderSafeResult({
        success: false,
        error: 'safe refusal',
        providerPayloadMarker: 'must-never-survive',
      } as never)
      expect(safeOutputSchema.safeParse(failed).success, `${tool.name}:failure`).toBe(true)
      expect(JSON.stringify(failed)).not.toContain('providerPayloadMarker')
    }
  })

  it('drops raw provider envelope fields from every external and async tool result', () => {
    for (const tool of AGENT_TOOL_REGISTRY) {
      if (tool.executionClass !== 'external_effect' && tool.executionClass !== 'async_effect') {
        continue
      }
      const rendered = tool.renderSafeResult({
        success: true,
        data: {
          ...SAFE_SUCCESS_DATA[tool.name] as object,
          id: 'provider-id',
          status: 'provider-completed',
          output: { raw: true },
          usage: { tokens: 1000 },
        },
      } as never)
      const safeOutputSchema = (tool as unknown as {
        safeOutputSchema?: z.ZodType<unknown>
      }).safeOutputSchema
      expect(safeOutputSchema, tool.name).toBeInstanceOf(z.ZodType)
      if (!safeOutputSchema) continue
      expect(safeOutputSchema.safeParse(rendered).success, tool.name).toBe(true)
      expect(JSON.stringify(rendered), tool.name).not.toContain('"output"')
      expect(JSON.stringify(rendered), tool.name).not.toContain('"usage"')
      if (tool.name === 'generate_video') {
        expect(rendered).toEqual({
          success: true,
          data: {
            route: 'single_scene',
            generationId: 'g',
          },
        })
      }
    }
  })

  it('normalizes actual generate_video route outputs through discriminated safe contracts', () => {
    const registration = getAgentToolRegistration('generate_video')!
    const safeOutputSchema = registration.safeOutputSchema

    const singleScene = registration.renderSafeResult({
      success: true,
      data: {
        route: 'single_scene',
        generationId: 'video-generation-1',
        creditCost: 5,
        durationSec: 5,
        model: 'seedance-2-0',
        id: 'injected-provider-id',
        status: 'provider-completed',
        output: { provider: 'private' },
        usage: { tokens: 1_000 },
      },
    })
    expect(singleScene).toEqual({
      success: true,
      data: {
        route: 'single_scene',
        generationId: 'video-generation-1',
      },
    })
    expect(safeOutputSchema.safeParse(singleScene).success).toBe(true)

    const multiScene = registration.renderSafeResult({
      success: true,
      data: {
        route: 'multi_scene',
        needsReview: true,
        contentOutputId: 'content-output-1',
        sceneCount: 2,
        reason: 'non-trivial → storyboard review',
        scenes: [
          { index: 0, title: 'Opening', durationSec: 6, narration: 'Line one.' },
          { index: 1, title: 'Close', durationSec: 6, narration: 'Line two.' },
        ],
        message: 'Storyboard ready for review: 2 scenes, nothing charged yet.',
        id: 'injected-provider-id',
        status: 'provider-completed',
        output: { provider: 'private' },
        usage: { tokens: 1_000 },
      },
    })
    expect(multiScene).toEqual({
      success: true,
      data: {
        route: 'multi_scene',
        needsReview: true,
        contentOutputId: 'content-output-1',
        sceneCount: 2,
        reason: 'non-trivial → storyboard review',
        message: 'Storyboard ready for review: 2 scenes, nothing charged yet.',
      },
    })
    expect(safeOutputSchema.safeParse(multiScene).success).toBe(true)
    expect(JSON.stringify([singleScene, multiScene])).not.toContain('injected-provider-id')
    expect(JSON.stringify([singleScene, multiScene])).not.toContain('"status"')
    expect(JSON.stringify([singleScene, multiScene])).not.toContain('"output"')
    expect(JSON.stringify([singleScene, multiScene])).not.toContain('"usage"')
  })

  it('publishes only supported scene-based video generation capabilities', () => {
    const generateVideo = getAgentToolRegistration('generate_video')!
    const input = z.toJSONSchema(generateVideo.inputSchema) as {
      properties?: {
        format?: { enum?: string[] }
        use_avatar?: unknown
      }
    }

    expect(input.properties?.format?.enum).toEqual(['auto', 'scene'])
    expect(input.properties).not.toHaveProperty('use_avatar')
    for (const retiredTool of ['generate_avatar', 'get_avatar_status', 'list_avatars', 'delete_avatar']) {
      expect(getAgentToolRegistration(retiredTool)).toBeUndefined()
    }
  })

  it('keeps only intended citation fields in nested research sources', () => {
    const research = getAgentToolRegistration('research_topic')!
    const safeOutputSchema = (research as unknown as {
      safeOutputSchema?: z.ZodType<unknown>
    }).safeOutputSchema
    const rendered = research.renderSafeResult({
      success: true,
      data: {
        ...SAFE_SUCCESS_DATA.research_topic as object,
        sources: [{
          url: 'https://example.com',
          title: 'Source',
          source_name: 'Example',
          published_date: '2026-08-18',
          // ENG-276 — the declared label survives; the two undeclared keys beside it do not.
          source_class: 'press_release',
          providerPayload: { raw: true },
          credentialLabel: 'internal',
        }],
      },
    }) as Record<string, unknown>

    expect(rendered).toEqual({
      success: true,
      data: SAFE_SUCCESS_DATA.research_topic,
    })
    expect(safeOutputSchema).toBeInstanceOf(z.ZodType)
    expect(safeOutputSchema?.safeParse(rendered).success).toBe(true)
  })

  it('derives media credit ceilings from enforced domain constants', () => {
    // ENG-1142: cents of usage — every scene at the dearest routed 720p model plus one Flare keyframe each.
    const storyboardCap = calculateVideoCreditCost(
      'seedance-2-0',
      MAX_SCENES * MAX_SCENE_SECONDS,
      '720p',
    ) + MAX_SCENES * imageUsageCents('gpt-image-2.5-flare', 'medium')
    expect(getAgentToolRegistration('generate_video')?.maxCredits).toBe(storyboardCap)
    expect(getAgentToolRegistration('resolve_partial_video')?.maxCredits).toBe(
      storyboardCap,
    )
    expect(getAgentToolRegistration('render_video')?.maxCredits).toBe(0)
  })

  it('quotes at least what each paid tool can actually take (ENG-1142, cents)', () => {
    const quote = (name: string) => getAgentToolRegistration(name)?.maxCredits ?? -1
    // Seedream edit and layer split holds are pinned in SQL.
    expect(quote('edit_carousel_image')).toBeGreaterThanOrEqual(SEEDREAM_EDIT_CENTS)
    expect(quote('decompose_carousel_image')).toBeGreaterThanOrEqual(SEEDREAM_LAYER_RESERVE_CENTS)
    // research_topic watches (or reads posts from) up to MAX_VIDEO_SOURCES_PER_RESEARCH pasted links.
    expect(quote('research_topic')).toBeGreaterThanOrEqual(
      MAX_VIDEO_SOURCES_PER_RESEARCH * Math.max(WATCH_VIDEO_MAX_CREDIT_COST, READ_SOCIAL_POST_CENTS),
    )
    // ENG-1953 — a YouTube watch is priced by length, up to the 2½-hour limit.
    expect(quote('watch_video')).toBe(WATCH_VIDEO_MAX_CREDIT_COST)
    expect(WATCH_VIDEO_MAX_CREDIT_COST).toBeGreaterThan(WATCH_VIDEO_CREDIT_COST)
    expect(quote('read_image_url')).toBe(READ_IMAGE_URL_CREDIT_COST)
    expect(quote('read_attachment')).toBe(READ_ATTACHMENT_CREDIT_COST)
    expect(quote('scan_trending')).toBe(SCAN_TRENDING_CREDIT_COST)
    expect(quote('read_social_account')).toBe(READ_SOCIAL_ACCOUNT_CREDIT_COST)
    // A Seedance 2.0 scene is the dearest routed model at 720p.
    for (const model of ['seedance-2-0', 'happyhorse-1.1-r2v', 'wan2.7-i2v', 'wan2.7-r2v']) {
      expect(quote('generate_video')).toBeGreaterThanOrEqual(
        calculateVideoCreditCost(model, MAX_SCENES * MAX_SCENE_SECONDS, '720p'),
      )
    }
  })

  it('requires canonical UUID scene identities in reorder and assembly contracts', () => {
    const reorder = getAgentToolRegistration('reorder_video_scenes')!
    expect(reorder.inputSchema.safeParse({
      assemblyId: '00000000-0000-4000-8000-000000000001',
      expectedVersion: 1,
      orderedSceneIds: [' scene-a '],
    }).success).toBe(false)

    const assembly = getAgentToolRegistration('get_video_assembly')!
    expect(assembly.outputSchema.safeParse({
      success: true,
      data: {
        id: 'c',
        assemblyId: '00000000-0000-4000-8000-000000000002',
        version: 1,
        title: 't',
        format: 'video',
        videoUrl: null,
        totalDuration: 1,
        sceneCount: 1,
        reviewStatus: null,
        videoStatus: 'storyboarding',
        videoStage: null,
        assemblyState: 'storyboarding',
        scenes: [{ index: 0, sceneId: 'not-a-uuid' }],
        sceneDetails: [{ index: 0, sceneId: 'not-a-uuid' }],
      },
    }).success).toBe(false)
  })

  it('keeps oversized successful results successful while bounding and redacting them', () => {
    const registration = getAgentToolRegistration('generate_video')!
    const secret = 'should-never-reach-the-model'
    const rendered = registration.renderSafeResult({
      success: true,
      data: {
        route: 'single_scene',
        generationId: 'video-generation-1',
        diagnostics: 'x'.repeat(80_000),
        apiKey: secret,
      },
    }) as Record<string, unknown>

    expect(rendered.success).toBe(true)
    expect(JSON.stringify(rendered)).not.toContain(secret)
    expect(Buffer.byteLength(JSON.stringify(rendered), 'utf8')).toBeLessThanOrEqual(32 * 1024)
  })
})
