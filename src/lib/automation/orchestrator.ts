/**
 * Pipeline orchestrator — shared functions extracted from executeAutomation()
 * for reuse by both the automation cron and the agent loop.
 *
 * TRIAGE #296: Parallel extraction track, no dependency on workspace migrations.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { brandKitClaimsBlock, labelledKitClaims, loadBrandClaimContext } from '@/lib/brand/brand-kit-claims'
import { createHash } from 'node:crypto'
import { assembleLensText } from '@/lib/lens/lens-assembly'
import type { LengthChoice } from '@/lib/content/article-length'
import { NO_LENS_SENTINEL, type ResearchPosture } from '@/lib/lens/writer-constraints'
import { resolveWriterConstraints } from '@/lib/clients/lens-writer-constraints'
import { NO_HOUSE_LENS_MESSAGE, resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import { loadApprovedEditorialGuideline } from '@/lib/brand/brand-identity'
import { styleChoiceForNewRun } from '@/lib/brand/style-choice'
import { selectArticle } from './article-selector'
import {
  generateAnglesForRun,
  generateStoryboardForRun,
  generateContentForRun,
  synthesizeAudioForRun,
  type ContentResult,
} from './pipeline'
import { selectBestAngle } from './angle-selector'
import { bindRunIntoComplianceGate } from '@/lib/compliance/gate-intake'
import { resolveConfirmedFacts } from '@/lib/clients/confirmed-facts-resolver'
import { deliverWorkspaceLessons, runLessonRefs } from '@/lib/learning/lessons'
import { deliverApprovalNotes } from '@/lib/learning/approval-notes'
import { deliverKnowledgeBrief } from '@/lib/knowledge/brief-delivery'
import { deliverWriterDesk } from '@/lib/chat-preferences/writer-desk-block'
import { renderCarouselVariantsForRun } from '@/lib/content/render-carousel-variants'
import type { CarouselQaSummary } from '@/lib/content/carousel-qa-snapshot'
import { IN_FLIGHT_RUN_STATUSES } from '@/lib/content/graphics-queue-status'
import {
  DEFAULT_CAROUSEL_RENDER_METHOD,
  readFormatIntent,
  type FormatIntent,
} from '@/lib/content/format-intent'
// ENG-334 — the accessibility predicate and the self-correcting not-found text live with the
// rescue helper so this lookup and the rescue probe can never disagree about what "accessible"
// means. A miss at one layer that resolves at the other would silently skip the rescue.
import { accessibleArticleFilter, articleNotFoundGuidance, unsourcedArticleGuidance } from '@/lib/agent/article-id-rescue'
import { articleHasSources } from '@/lib/content/sources'
import { OPERATOR_COPY_SOURCE_TYPE } from '@/lib/content/content-class'
import { isClientIdeaArticle, ownCopyRowAllowsModality, readOwnCopyArticle } from '@/lib/content/own-copy'
import { prefetchCarouselSourcePhotosForRun } from '@/lib/content/source-photo-prefetch'
import { loadOperatorBrief, type OperatorBriefLoaded } from '@/lib/content/operator-brief'

export interface PrepareRunInput {
  publisherId: string
  lensId: string
  formatSpecId: string
  /**
   * #369: free-form format for agent runs. When present, it's stamped onto
   * `runs.metadata.format_intent` and the generator honors it directly instead
   * of the fixed spec. Absent for every automation/wizard run (unchanged path).
   */
  formatIntent?: FormatIntent
  videoTypeId?: string
  automationId?: string
  /** For article selection — selection criteria from automation or agent request */
  selectionCriteria?: Record<string, unknown>
  /** Optional: pre-selected article (skips selectArticle()) */
  articleNewsId?: string
  /** Optional: pre-selected article title (for logging) */
  articleTitle?: string
  /** Optional: workspace ID to scope the run */
  clientWorkspaceId?: string
  /** Optional: the agent conversation that triggered this run (chat-scoped feed). */
  conversationId?: string
  /**
   * Plan 2026-07-22-004 (R10/KTD2): ad-hoc reference images for the render, as normalized
   * `{bucket}/{path}` strings ALREADY validated against `clientWorkspaceId` by the caller
   * (`resolveWorkspaceReferences`). Stamped onto `runs.metadata.ad_hoc_references` — the render
   * context is rebuilt from the run by `runId`, so an in-memory param would be dropped; the run
   * row is the carriage. The read side still re-validates (`sanitizeAdHocReferencePaths`) —
   * defence in depth, kept deliberately.
   *
   * (This comment used to say `runs.metadata` is client-writable under `runs_update_own`. It is
   * not, any more: the run-generation-context guard rejects a non-service write to `metadata` with
   * 42501, on INSERT as well as UPDATE — see `__tests__/integration/runs-generation-context-guard.test.ts`.
   * The re-validation stays regardless; a second check on a prompt-reaching value is cheap.)
   */
  adHocReferences?: string[]
  /**
   * ENG-404 U3 (R3, R28) — the ONE language this piece is written in, already resolved by the
   * caller through `resolveGenerationLanguage` (the caller is the only party that knows whether
   * this run is chat- or pipeline-origin). Stamped onto `runs.metadata.language`, which is
   * server-managed — a forged client write to `runs.metadata` is refused with 42501, pinned by
   * `runs-generation-context-guard.test.ts`. The writer seam reads it back and records it on
   * `content_outputs.language`.
   *
   * Absent means "the caller did not resolve one": the writer seam then derives it from the
   * workspace, so no path is left recording a language nobody chose.
   */
  language?: string
  /**
   * ENG-534 — the durable agent turn this run was generated inside. Stamped onto
   * `runs.metadata.agent_task_id`.
   *
   * ── Why it had to exist ──
   * Nothing linked an `agent_tasks` row to the `content_outputs` row its turn produced. The
   * strongest chain available was `agent_tasks.conversation_id → runs.conversation_id →
   * content_outputs.run_id`, and it is CONVERSATION-grained: one conversation holds many turns and
   * one turn can call `generate_full_pipeline` more than once, so it cannot answer "which output
   * did THIS turn make". `runs.conversation_id` is also UPDATE-able by an authenticated owner
   * (`runs_update_own` — the trigger that blocks workspace re-anchoring does not cover it), which
   * is not a column an unattended publisher should trust.
   *
   * `runs.metadata` is server-managed on INSERT and UPDATE — a non-service write is refused with
   * 42501, pinned by `__tests__/integration/runs-generation-context-guard.test.ts` — so this rides
   * the seam that already carries `format_intent`, `ad_hoc_references` and `language`, and needs no
   * migration.
   *
   * ⚠ TWO PRODUCERS. It must be supplied by BOTH the durable effect handler
   * (`effects/handlers/content.ts`) and the legacy inline executor (`agent-tools.ts`). A field
   * present on one construction site and absent on the other is how craft direction went missing
   * before; live chat runs through the durable one.
   */
  agentTaskId?: string
  /**
   * ENG-893 — the operator's brief when the caller already read it (the own-copy check reads the
   * operator's words before the run exists). Supplied, it is used as read; absent, it is loaded here.
   */
  operatorBrief?: OperatorBriefLoaded
  /**
   * ENG-1528 — the shelf idea THIS request was decided from (`decideClientIdea`, which re-checks who may
   * use the shelf). A client-idea row prepares only for its own idea: a carried or pasted id never
   * turns another request into a piece written from the client's idea.
   */
  clientIdeaItemId?: string
  /**
   * ENG-1547 — a style set the operator named ("use the Red Signal style"). The server matches
   * the name against this brand's sets. A name that is not one of them is not stored as that set.
   */
  requestedStyleSet?: string
  /**
   * ENG-1893 — the one-off style set the chat saved from an example the operator pasted as a look
   * ("in the style of <Instagram carousel>", `read_image_url`'s `style_set_id`). The id is the
   * model's, so it is read back here (`styleChoiceForExampleSet`: this workspace's set, with a usable
   * slide); a carousel run then takes it as its `style_choice` (`source: 'chat_reference'`) and has
   * no `ad_hoc_references`, so the photo desk and the brand's colours work as for any set.
   */
  exampleStyleSetId?: string
}

export interface RunGenerationContext {
  protectedTopic: string
  researchPosture: ResearchPosture
  editorialGuideline: { versionId: string; sha256: string; markdown: string } | null
  /**
   * ENG-404 U11 (R18; KD8, KTD6) — the CONFIRMED company facts, already rendered and already
   * wrapped in the untrusted-content delimiters.
   *
   * Resolved ONCE here, at prepare, from the same guideline version `editorialGuideline` came from,
   * and pinned onto the run. Resolving it again at the writer would be a second read of a document
   * that can change between the two: a piece would then be written against a fact sheet that never
   * existed at any single moment. Pinning it also means the writer-inputs record describes what the
   * piece was actually written from, which is the whole point of recording it.
   *
   * `null` when nothing is confirmed — never an empty string, which a reader could mistake for a
   * client who has confirmed that they have no facts.
   */
  confirmedFacts: { block: string; totalConfirmed: number; rendered: number } | null
  /**
   * ENG-890 (RC2) — the operator's own words for this piece, verbatim and bounded
   * (`content/operator-brief.ts`): THIS turn's message and its clarifying answers — they govern.
   * Carousel runs only; read back through `readOperatorBrief`.
   */
  operatorBrief?: string
  /** ENG-890 — the last few messages before this turn: context only, never the subject. */
  operatorContext?: string
  /** ENG-890 — the headline the morning plan confirmed, when this run makes a plan item. */
  plannedHeadline?: string
}

/**
 * A pre-insert database read failed, so the caller could not distinguish the requested resource
 * from an unavailable database. The effect-handler boundary maps this dependency-neutral error to
 * retryable `DATABASE_UNAVAILABLE`; ordinary absence remains a normal `Error` and is terminal.
 */
export class PrepareRunReadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PrepareRunReadError'
  }
}

function isNoRowsError(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'PGRST116'
}

export interface PrepareRunResult {
  runId: string
  article: { news_id: string; title: string; summary?: string }
  lensVersion: { id: string; version_number: number; json_payload: Record<string, unknown> | null; lensName: string }
  lensMarkdown: string
  brandContext: string | null
  skipped?: false
  /** ENG-1547 — the operator named a set that is not on this brand. Tell them; do not stay silent. */
  styleSetNotice?: string
}

export interface PrepareRunSkipped {
  skipped: true
  reason: string
}

export type PrepareRunOutput = PrepareRunResult | PrepareRunSkipped

export interface RouteByFormatResult {
  format: string
  isCarousel: boolean
  isAudio: boolean
  contentData: Record<string, unknown>
  storyboardData: Record<string, unknown>
  /** True when the piece entered the compliance gate and now awaits a human approval. */
  gatedForApproval: boolean
  /**
   * ENG-548 — the requested length REPLACED one the client confirmed.
   *
   * Threaded out to the caller because the pipeline has no
   * conversation, and the operator only learns their client's agreed length was not used if the
   * chat layer is told. Absent when no confirmed band existed to override.
   */
  lengthOverride?: { requested: number; confirmedMin: number | null; confirmedMax: number | null }
  /** ENG-992 — the operator's short / standard / in-depth choice, off the receipt. */
  lengthChoice?: LengthChoice
}

export const CONTENT_PIPELINE_OPERATIONS = [
  'prepare',
  'generate-angles',
  'select-angle',
  'build-storyboard',
  'generate-content',
  'run-compliance',
  'render-carousel',
  'synthesize-audio',
  'finalize',
] as const

export type ContentPipelineOperation = (typeof CONTENT_PIPELINE_OPERATIONS)[number]

export interface AgentPipelineState {
  runId: string
  selectedAngleId?: string
  storyboardId?: string
  contentOutputId?: string
}

export interface GenerateAnglesOperationInput {
  runId: string
  client: SupabaseClient
}

export interface GenerateAnglesOperationOutput {
  runId: string
  angleIds: string[]
}

export interface SelectAngleOperationInput extends GenerateAnglesOperationInput {
  lensMarkdown: string
  anglesData?: Record<string, unknown>
}

export interface SelectAngleOperationOutput {
  runId: string
  selectedAngleId: string
}

export interface BuildStoryboardOperationInput extends GenerateAnglesOperationInput {
  lensMarkdown: string
}

export interface BuildStoryboardOperationOutput {
  runId: string
  storyboardId: string
  storyboardData: Record<string, unknown>
}

export interface GenerateContentOperationOutput {
  runId: string
  contentOutputId: string
  format: string
  isCarousel: boolean
  isAudio: boolean
  /** ENG-548 — a client-confirmed length that this run's requested length replaced. See `RouteByFormatResult`. */
  lengthOverride?: { requested: number; confirmedMin: number | null; confirmedMax: number | null }
  /** ENG-992 — see `RouteByFormatResult`. */
  lengthChoice?: LengthChoice
  contentData: Record<string, unknown>
  /**
   * §15 (R15) — what the compliance check decided, threaded up so the effect handler can announce
   * it in the conversation that produced the piece. The pipeline has no conversation of its own.
   *
   * NOT part of the persisted checkpoint contract: the schema in `tool-operation-checkpoints.ts`
   * does not name it, so it is used at the seam and dropped. Deliberate — the durable record of the
   * verdict is the `content_outputs` row, and a second copy in the ledger would be one more thing
   * to keep in step for no reader.
   */
  guideline?: ContentResult['guideline']
}

export interface PostContentOperationInput {
  runId: string
  publisherId: string
  client: SupabaseClient
  contentOutputId: string
}

export interface RunComplianceOperationOutput {
  runId: string
  contentOutputId: string
  compliancePieceId: string | null
  gatedForApproval: boolean
}

export interface RenderCarouselOperationInput extends PostContentOperationInput {
  isCarousel: boolean
  /** ENG-616 — the caller's deadline (epoch ms) when it knows one; sizes the AI slide plan. */
  deadlineAt?: number
  /**
   * ENG-917 — no operator is in chat to ask (an automation or cron task): a "no illustrations" slide
   * no real photo passed for is painted as artwork with a review note, never left text-only.
   */
  unattended?: boolean
}

export type ArtifactOperationOutput =
  | { runId: string; contentOutputId: string; artifactId: string; qa?: CarouselQaSummary }
  | { runId: string; contentOutputId: string; skipped: true; qa?: CarouselQaSummary }

export interface SynthesizeAudioOperationInput extends PostContentOperationInput {
  isAudio: boolean
  /** ENG-1642 — the operation's deadline (epoch ms), when leased. */
  deadlineAt?: number
}

export interface ContentPipelineOperationFunctions {
  generateAngles: (input: GenerateAnglesOperationInput) => Promise<GenerateAnglesOperationOutput>
  selectAngle: (input: SelectAngleOperationInput) => Promise<SelectAngleOperationOutput>
  buildStoryboard: (input: BuildStoryboardOperationInput) => Promise<BuildStoryboardOperationOutput>
  generateContent: (input: GenerateAnglesOperationInput) => Promise<GenerateContentOperationOutput>
  runCompliance: (input: PostContentOperationInput) => Promise<RunComplianceOperationOutput>
  renderCarousel: (input: RenderCarouselOperationInput) => Promise<ArtifactOperationOutput>
  synthesizeAudio: (input: SynthesizeAudioOperationInput) => Promise<ArtifactOperationOutput>
}

function angleIdsFromAngles(data: unknown): string[] {
  const object = data && typeof data === 'object' ? data as Record<string, unknown> : {}
  const menu = Array.isArray(object.angle_menu)
    ? object.angle_menu
    : Array.isArray(data)
      ? data
      : []
  return menu.length > 0
    ? menu.map((_, index) => `angle-${index}`)
    : ['angle-0']
}

async function loadCurrentContentOutputId(
  runId: string,
  client: SupabaseClient,
): Promise<string> {
  const { data, error } = await client
    .from('content_outputs')
    .select('id')
    .eq('run_id', runId)
    .eq('is_current', true)
    .single()
  if (error || !data?.id) {
    throw new Error(`Current content output not found for run ${runId}`)
  }
  return data.id
}

export function createDefaultContentPipelineOperations(): ContentPipelineOperationFunctions {
  return {
    async generateAngles({ runId, client }) {
      // ENG-848 (A1) — a carousel's cited-source photos need only the article, so they are resolved
      // beside the angles call and stored for the render (`prefetchCarouselSourcePhotosForRun`:
      // one per run, bounded, never throws). A failed angles call does not wait for it.
      const sourcePhotos = prefetchCarouselSourcePhotosForRun(runId, client)
      const anglesResult = await generateAnglesForRun(runId, client)
      await sourcePhotos
      return {
        runId,
        angleIds: angleIdsFromAngles(anglesResult.data),
      }
    },
    async selectAngle({ runId, client, anglesData }) {
      let angles = anglesData
      if (!angles) {
        const { data: artifact, error } = await client
          .from('artifacts')
          .select('content')
          .eq('run_id', runId)
          .eq('artifact_type', 'angles')
          .order('created_at', { ascending: false })
          .limit(1)
          .single()
        if (error || !artifact) throw new Error('Angles not found. Generate angles first.')
        angles = artifact.content as Record<string, unknown>
      }
      const selectedIndex = selectBestAngle(angles)
      await client.from('runs').update({ selected_angle_index: selectedIndex }).eq('id', runId)
      return {
        runId,
        selectedAngleId: `angle-${selectedIndex}`,
      }
    },
    async buildStoryboard({ runId, client }) {
      const storyboardResult = await generateStoryboardForRun(runId, client)
      return {
        runId,
        storyboardId: `storyboard-v${storyboardResult.version}`,
        storyboardData: storyboardResult.data,
      }
    },
    async generateContent({ runId, client }) {
      const contentResult = await generateContentForRun(runId, client)
      const contentOutputId = await loadCurrentContentOutputId(runId, client)
      return {
        runId,
        contentOutputId,
        format: contentResult.format,
        isCarousel: contentResult.isCarousel,
        isAudio: contentResult.isAudio,
        contentData: contentResult.data,
        ...(contentResult.lengthOverride ? { lengthOverride: contentResult.lengthOverride } : {}),
        ...(contentResult.lengthChoice ? { lengthChoice: contentResult.lengthChoice } : {}),
        ...(contentResult.guideline ? { guideline: contentResult.guideline } : {}),
      }
    },
    async runCompliance({ runId, publisherId, client, contentOutputId }) {
      const intake = await bindRunIntoComplianceGate(client, runId, publisherId)
      let compliancePieceId: string | null = null
      if (intake.created || intake.reason === 'already_bound') {
        const { data: piece } = await client
          .from('compliance_pieces')
          .select('id')
          .eq('content_output_id', contentOutputId)
          .maybeSingle()
        compliancePieceId = piece?.id ?? null
      }
      if (intake.created) {
        console.log(`[Orchestrator] bound run ${runId} into the compliance gate (draft)`)
      }
      return {
        runId,
        contentOutputId,
        compliancePieceId,
        gatedForApproval: intake.created,
      }
    },
    async renderCarousel({ runId, client, contentOutputId, isCarousel, deadlineAt, unattended }) {
      if (!isCarousel) return { runId, contentOutputId, skipped: true }
      const { data: run } = await client.from('runs').select('metadata').eq('id', runId).single()
      const intent = readFormatIntent((run as { metadata?: unknown } | null)?.metadata)
      const method = intent?.carouselRenderMethod ?? DEFAULT_CAROUSEL_RENDER_METHOD
      const render = await renderCarouselVariantsForRun({
        runId,
        client,
        method,
        imageModel: intent?.carouselImageModel,
        deadlineAt,
        // ENG-917 — no operator in chat: "no illustrations" slides with no photo are painted as artwork.
        ...(unattended ? { unattended: true } : {}),
      })
      if (render.ok) {
        console.log(`[Orchestrator] rendered ${render.rendered}/${render.total} carousel slides with ${method} for run ${runId}`)
        return {
          runId,
          contentOutputId,
          artifactId: contentOutputId,
          ...(render.qa ? { qa: render.qa } : {}),
        }
      }
      console.error(`[Orchestrator] carousel render failed for run ${runId}: ${render.error}`)
      return {
        runId,
        contentOutputId,
        skipped: true,
        qa: render.qa ?? {
          status: 'failed',
          renderedCount: render.rendered,
          expectedCount: render.total,
          reasonCodes: ['render_failed'],
          safeSummary: 'Carousel content was saved, but its image render failed. Retry rendering from the saved draft.',
        },
      }
    },
    async synthesizeAudio({ runId, publisherId, client, contentOutputId, isAudio, deadlineAt }) {
      if (!isAudio) return { runId, contentOutputId, skipped: true }
      await synthesizeAudioForRun(runId, publisherId, client, { deadlineMs: deadlineAt })
      return { runId, contentOutputId, artifactId: contentOutputId }
    },
  }
}

/**
 * Prepares a pipeline run: validates lens, selects article, creates run record,
 * fetches brand context. Used by both executeAutomation() and agent tool executors.
 */
/** ENG-893 review round 3, finding 9 — the refusal for a non-carousel piece on an own-copy row. */
export const OWN_COPY_CAROUSEL_ONLY = 'Not generated. That article is the operator\'s own copy, which is made into a carousel '
  + 'only. For another format, research the topic (research_topic) and generate from that article; to use their '
  + 'copy, make the carousel.'
/** ENG-1528 — the refusal for a client-idea row reached without its idea (a carried or pasted id). */
export const CLIENT_IDEA_NEEDS_ITS_ID = 'Not generated. That article is a client idea from the knowledge shelf. To write from '
  + 'that idea, call again with its idea_id; for any other topic, research it (research_topic) and generate from that article.'
/** ENG-1528 — the refusal for any format but a script or an article on a client-idea row. */
export const CLIENT_IDEA_TEXT_ONLY = 'Not generated. That article is a client idea from the knowledge shelf, which is made into '
  + 'a script or an article (modality "text") only for now. Ask for that, or write the piece from the idea in your own words.'

export async function prepareRun(
  input: PrepareRunInput,
  client: SupabaseClient
): Promise<PrepareRunOutput> {
  const {
    publisherId,
    lensId,
    formatSpecId,
    formatIntent,
    videoTypeId,
    automationId,
    selectionCriteria,
    articleNewsId,
    articleTitle: inputArticleTitle,
    clientWorkspaceId,
    conversationId,
    adHocReferences,
    language,
    agentTaskId,
    operatorBrief: suppliedOperatorBrief,
  } = input

  if (automationId) {
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString()
    await client
      .from('runs')
      .update({ status: 'failed', skip_reason: 'Expired: stuck in generating for over 10 minutes' })
      .eq('automation_id', automationId)
      .eq('status', 'generating')
      .lt('created_at', tenMinutesAgo)

    // ENG-179: the queued graphic states count as in progress too.
    //
    // This guard is what stops a per-minute automation stacking runs on top of itself. A graphic run
    // now ends its turn at `awaiting_image` rather than `completed`, so a `generating`-only check
    // would see "nothing in progress" every single minute and enqueue another graphic — a runaway
    // queue that a one-render-per-tick worker could never drain.
    const { count: inProgressCount } = await client
      .from('runs')
      .select('*', { count: 'exact', head: true })
      .eq('automation_id', automationId)
      .in('status', Array.from(IN_FLIGHT_RUN_STATUSES))

    if (inProgressCount && inProgressCount > 0) {
      return { skipped: true, reason: 'run already in progress' }
    }
  }

  // ENG-2094: no lens is not a read error. Without this, `.eq('id', '')` errored and landed in the
  // "could not be read; retry" branch below, so a lens-less workspace retried a run that can never work.
  if (!lensId) throw new Error(NO_HOUSE_LENS_MESSAGE)

  // The lens row still gates on `archived_at` — an archived lens cannot back a run.
  const { data: lensData, error: lensError } = await client
    .from('lenses')
    .select('id, name')
    .eq('id', lensId)
    .is('archived_at', null)
    .single()

  if (lensError && !isNoRowsError(lensError)) {
    throw new PrepareRunReadError('House Lens could not be read; retry the run')
  }
  if (!lensData) {
    throw new Error('House Lens not found or archived')
  }

  // U3 / R26: the version resolves through the ONE approved-lens definition, shared with the
  // agent's brand document. The old query joined `is_current = true AND is_definitive = true`,
  // which matches zero rows in the window after a re-generate — the promoted version is no longer
  // current — so a workspace with a perfectly good approved lens could not generate at all, and
  // the failure arrived as "House Lens not found or archived", which was true of neither.
  const resolved = await resolveApprovedLensVersion(client, lensId)
  if (!resolved.version) {
    // Three distinct facts, three distinct messages. `error` is separated from `none` because a
    // transient read failure reported as "not found or archived" sends the operator to look for a
    // deleted lens that is sitting right there, and retrying is the correct response to exactly
    // one of the two.
    if (resolved.outcome === 'error') {
      throw new PrepareRunReadError(
        'House Lens could not be read — the lens version lookup failed; retry',
      )
    }
    throw new Error(
      resolved.outcome === 'awaiting_promotion'
        ? 'House Lens has no Definitive version yet — promote the Master Lens before generating'
        : 'House Lens not found or archived',
    )
  }
  const lensVersion = resolved.version
  // U2 / R9: the whole approved document, not the six-field reconstruction of it. The resolver
  // selects `lens_type` because the document key is `<lens_type>_lens_md` — assembleLens throws on
  // a row that omits the column rather than falling back and looking fine.
  const lensMarkdown = assembleLensText(lensVersion, NO_LENS_SENTINEL)

  let article: {
    news_id: string
    title: string
    summary?: string
    search_keyword?: string | null
    research_posture?: string | null
  }

  if (articleNewsId) {
    // Pre-selected article — validate it exists AND that this publisher may use it.
    //
    // ENG-334 (R10/KTD7): the accessibility filter is new here. This lookup was a bare
    // `.eq('news_id', …)`, so an article sitting in another client's private workspace resolved
    // perfectly well and got generated from — the media path has always applied this predicate, and
    // the two disagreeing is also what would let an article the rescue probe scored as a MISS
    // resolve one layer later, silently skipping the rescue. Both agent callers pass the acting
    // user as `publisherId`; the automation path reaches articles through `selectionCriteria`, not
    // this branch, so no non-agent surface changes.
    const { data: existingArticle, error: articleError } = await client
      .from('news')
      // ENG-298 R7: `sources, source_type` join the projection for the sourced-ness refusal below;
      // ENG-1528: `article_detail_json` for an own-copy row's origin (a client idea or the operator's draft).
      .select('news_id, title, summary, search_keyword, research_posture, sources, source_type, article_detail_json, topic_tags')
      .eq('news_id', articleNewsId)
      .or(accessibleArticleFilter(publisherId))
      .single()

    if (articleError && !isNoRowsError(articleError)) {
      throw new PrepareRunReadError('Article could not be read; retry the run')
    }
    if (!existingArticle) {
      // ENG-334 (R7): the bare `Article not found: <id>` gave the model nothing to act on, so in the
      // incident it retried the identical mistyped id twice and then told the operator it was "a
      // backend issue". Nothing was down. This message names the recovery instead.
      throw new Error(articleNotFoundGuidance(articleNewsId))
    }
    // ENG-298 R7/KTD2 — the TEXT half of the by-ID refusal, deliberately in THIS branch only.
    //
    // This branch runs once, at run CREATION, before the `runs` row is inserted and before any
    // credit is spent. `pipeline.ts` re-fetches the article at every stage and regeneration
    // traverses those fetches — putting the refusal there would retroactively brick pre-ship runs,
    // which is exactly the grandfather R7 promises. The seam matters more than the predicate here.
    if (
      existingArticle.source_type === 'editorial'
      && !articleHasSources((existingArticle as { sources?: unknown }).sources)
    ) {
      throw new Error(unsourcedArticleGuidance(articleNewsId))
    }
    // ENG-893 review round 3, finding 9 — an own-copy grounding row is the operator's DRAFT, made into a
    // carousel only. Any other piece that reaches it (the conversation carry, a pasted id) would be
    // written from their draft as if it were a researched article. Both producers prepare through here.
    // ENG-1528 — a client idea row (its origin is on the row, server-written) is made into a script or an
    // article only; its pipeline check holds every such piece for a person.
    if (existingArticle.source_type === OPERATOR_COPY_SOURCE_TYPE) {
      const ownCopy = readOwnCopyArticle(existingArticle)
      if (!ownCopy || !ownCopyRowAllowsModality(ownCopy, formatIntent?.modality)) {
        throw new Error(ownCopy && isClientIdeaArticle(ownCopy) ? CLIENT_IDEA_TEXT_ONLY : OWN_COPY_CAROUSEL_ONLY)
      }
      if (isClientIdeaArticle(ownCopy) && input.clientIdeaItemId !== ownCopy.origin?.item_id) {
        throw new Error(CLIENT_IDEA_NEEDS_ITS_ID)
      }
    }
    article = existingArticle
  } else if (selectionCriteria) {
    // Auto-select article
    const selected = await selectArticle(selectionCriteria, publisherId, client, lensMarkdown)
    if (!selected) {
      return { skipped: true, reason: 'no matching articles' }
    }
    article = selected
  } else {
    throw new Error('Either articleNewsId or selectionCriteria is required')
  }

  if (automationId) {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const { count: duplicateCount } = await client
      .from('runs')
      .select('*', { count: 'exact', head: true })
      .eq('automation_id', automationId)
      .eq('news_id', article.news_id)
      .gte('created_at', twentyFourHoursAgo)
      .neq('status', 'failed')

    if (duplicateCount && duplicateCount > 0) {
      return { skipped: true, reason: `duplicate article "${article.title}"` }
    }
  }

  const guidelineResult = clientWorkspaceId
    ? await loadApprovedEditorialGuideline(clientWorkspaceId, client)
    : { outcome: 'none' as const, guideline: null }
  if (guidelineResult.outcome === 'error') {
    throw new PrepareRunReadError('Approved editorial guideline could not be read; retry the run')
  }

  const protectedTopic = inputArticleTitle?.trim() || article.search_keyword?.trim() || article.title.trim()
  if (!protectedTopic) throw new Error('The run requires a protected topic')

  // Pin the confirmed research posture alongside the protected topic so every generation stage
  // receives one immutable framing decision; unconfirmed workspaces retain the legacy news mode.
  const boundResearchPosture = article.research_posture === 'evergreen'
    || article.research_posture === 'current_news'
    ? article.research_posture
    : null
  const researchPosture: ResearchPosture = boundResearchPosture
    ?? resolveWriterConstraints(lensVersion).researchPosture
    ?? 'current_news'
  const editorialGuideline = guidelineResult.guideline
    ? {
        versionId: guidelineResult.guideline.versionId,
        sha256: createHash('sha256').update(guidelineResult.guideline.markdown).digest('hex'),
        markdown: guidelineResult.guideline.markdown,
      }
    : null
  // ENG-404 U11 — resolved from the SAME payload the guideline markdown above came from, through
  // the one resolver the chat prompt also uses (KTD6). Only human-confirmed facts survive it.
  const resolvedFacts = resolveConfirmedFacts(guidelineResult.guideline?.payload ?? null)
  // ENG-890 (RC2) — the operator's own words, loaded ONCE here for both producers (the durable
  // handler and the legacy executor both pass `agentTaskId`), so neither can be the one that forgot.
  // Carousel only: the carousel writers are the ones that read it. Fail-soft inside the loader.
  const operatorBrief = agentTaskId && formatIntent?.modality === 'carousel'
    ? suppliedOperatorBrief ?? await loadOperatorBrief(client, { taskId: agentTaskId, workspaceId: clientWorkspaceId, conversationId })
    : { brief: null, context: null, plannedHeadline: null }
  const generationContext: RunGenerationContext = {
    protectedTopic,
    researchPosture,
    editorialGuideline,
    confirmedFacts: resolvedFacts.block
      ? {
          block: resolvedFacts.block,
          totalConfirmed: resolvedFacts.totalConfirmed,
          rendered: resolvedFacts.rendered,
        }
      : null,
    ...(operatorBrief.brief ? { operatorBrief: operatorBrief.brief } : {}),
    ...(operatorBrief.context ? { operatorContext: operatorBrief.context } : {}),
    ...(operatorBrief.plannedHeadline ? { plannedHeadline: operatorBrief.plannedHeadline } : {}),
  }
  // ENG-404 U9 — "APPROVED" was dropped from this heading because it is no longer true: the writer
  // reads the CURRENT SAVED guideline, which may never have been signed off. A heading asserting
  // approval to the model would be the system telling the writer something the system knows is not
  // necessarily so.
  //
  // ENG-404 U11 — the confirmed facts ride the SAME cached block. One place to append, and the
  // three writer branches (text, carousel, audio) all read `brand_context_cache` — wiring three
  // prompt sites individually is how one of them gets missed.
  const brandContextParts: string[] = []
  if (editorialGuideline) {
    brandContextParts.push(`## EDITORIAL GUIDELINE\n\n${editorialGuideline.markdown}`)
  }
  if (resolvedFacts.block) {
    brandContextParts.push(
      `## CONFIRMED FACTS ABOUT THIS CLIENT\n\n`
      + `A human has confirmed each of these. Treat them as true, and do not state anything about `
      + `this client that is not here.\n\n${resolvedFacts.block}`,
    )
  }
  // ENG-892 — every active lesson from this client's rejections rides the same cached block, so
  // every writer that reads it (storyboard, carousel copy and caption, article, audio) is told, on
  // the chat, automation and morning-editorial paths alike. Never throws: a failed read is stamped
  // `lessons_unavailable` on the run below, never passed off as "no lessons".
  const lessons = clientWorkspaceId ? await deliverWorkspaceLessons(client, clientWorkspaceId) : null
  if (lessons?.block) brandContextParts.push(lessons.block)
  // ENG-1504 — and what reviewers said worked when they approved (keep doing), after what to avoid.
  const approvalNotes = clientWorkspaceId ? await deliverApprovalNotes(client, clientWorkspaceId) : null
  if (approvalNotes?.block) brandContextParts.push(approvalNotes.block)
  // ENG-1527 — what the client knows (the knowledge brief), as background only: it shapes the angle and
  // the examples, is never a source, and never overrides the guideline above. Defused so no line of it
  // can be hoisted as a red line (`brief-delivery.ts`).
  const knowledgeBrief = clientWorkspaceId ? await deliverKnowledgeBrief(client, clientWorkspaceId) : null
  if (knowledgeBrief?.block) brandContextParts.push(knowledgeBrief.block)
  // ENG-1527 — and the desk's instructions and habits, which reached the chat only (Andre, 21 Oct).
  const writerDesk = clientWorkspaceId ? await deliverWriterDesk(client, clientWorkspaceId) : null
  if (writerDesk?.block) brandContextParts.push(writerDesk.block)
  // ENG-980 PR 3 — what the brand may say about itself (Brand Kit), on every path: a scheduled run uses
  // only these claims about the brand. Empty, and nothing added, when there are none or the read fails.
  // Only the claims that may be labelled are offered: a competitor, health, money or legal claim, and every
  // claim of a regulated client, stays checked and is never handed to the writer as approved.
  const kitContext = clientWorkspaceId ? await loadBrandClaimContext(client, clientWorkspaceId) : null
  const kitClaimsBlock = brandKitClaimsBlock(kitContext ? labelledKitClaims(kitContext.kitClaims, { brandNames: kitContext.names, regulated: kitContext.regulated }) : [])
  if (kitClaimsBlock) brandContextParts.push(kitClaimsBlock)
  const brandContext = brandContextParts.join('\n\n')

  const runInsert: Record<string, unknown> = {
    publisher_id: publisherId,
    news_id: article.news_id,
    lens_version_id: lensVersion.id,
    // ENG-563 — pin the GUIDELINE version the same way the lens is pinned, one line above.
    //
    // Both documents were already resolved once, here, and the run has always finished on the
    // versions it started with. Only the lens SAID so: the guideline's version id was resolved
    // and then dropped, with just its markdown surviving flattened into `brand_context_cache`.
    // So after a re-onboarding replaced a client's rules there was no way to answer which rules a
    // given piece had actually been written against.
    //
    // Null-safe on purpose: a workspace with no approved guideline generates exactly as before
    // (`guidelineResult.outcome === 'none'`), and a missing stamp must never cost a piece.
    guideline_version_id: editorialGuideline?.versionId ?? null,
    format_spec_id: formatSpecId,
    status: 'generating',
    brand_context_cache: brandContext,
  }

  if (automationId) runInsert.automation_id = automationId
  if (videoTypeId) runInsert.video_type_id = videoTypeId
  if (clientWorkspaceId) runInsert.client_workspace_id = clientWorkspaceId
  if (conversationId) runInsert.conversation_id = conversationId
  // #369: stamp the free-form intent so generateContentForRun honors it. Only
  // set for free-form runs; automation/wizard runs leave metadata at its '{}'
  // default, which is exactly what keeps their generation path unchanged.
  // Plan 2026-07-22-004: the ad-hoc reference rides the same metadata seam (KTD2) — the render
  // context is rebuilt from the run by runId, so an in-memory param would not survive.
  const metadata: Record<string, unknown> = { generation_context: generationContext }
  if (formatIntent) metadata.format_intent = formatIntent
  if (adHocReferences && adHocReferences.length > 0) metadata.ad_hoc_references = adHocReferences
  // ENG-404 U3 — the resolved language rides the same server-managed metadata seam as the format
  // intent, for the same reason: the writer seam rebuilds its context from the run by runId, so an
  // in-memory parameter would not survive the durable step boundary.
  if (language) metadata.language = language
  // ENG-534 — the only task-grained pointer from an agent turn to the piece it made. The daily
  // routine's settlement watch reads it back as `runs.metadata->>agent_task_id`; see
  // `PrepareRunInput.agentTaskId` for why the conversation id could not do this job.
  if (agentTaskId) metadata.agent_task_id = agentTaskId
  // ENG-892 — which lessons this run was taught, so the painter and the output check apply exactly
  // these (re-read from the table by id: `runs.metadata` is client-writable).
  if (lessons && lessons.lessons.length > 0) metadata.lessons = runLessonRefs(lessons.lessons)
  if (lessons && !lessons.ok) metadata.lessons_unavailable = true
  // ENG-1527 — the same honesty for the knowledge brief: a failed read is recorded, never "none".
  if (knowledgeBrief && !knowledgeBrief.ok) metadata.knowledge_brief_unavailable = true
  // Stamped only when there is something to say: "none" for both is what an absent stamp already means.
  if (writerDesk && (writerDesk.instructions !== 'none' || writerDesk.habits !== 'none')) {
    metadata.writer_desk = { instructions: writerDesk.instructions, habits: writerDesk.habits }
  }
  // ENG-1547 — which style set this piece uses, and why. Written here, then re-checked wherever
  // it is read: `runs.metadata` is not a source of truth a request may set.
  let styleSetNotice: string | undefined
  if (clientWorkspaceId) {
    const articleRow = article as { topic_tags?: string[] | null; source_type?: string | null }
    try {
      const chosen = await styleChoiceForNewRun(client, {
        workspaceId: clientWorkspaceId,
        modality: formatIntent?.modality ?? null,
        article: {
          title: article.title,
          summary: article.summary ?? null,
          topicTags: articleRow.topic_tags ?? null,
          sourceType: articleRow.source_type ?? null,
        },
        requestedName: input.requestedStyleSet ?? null,
        exampleStyleSetId: input.exampleStyleSetId ?? null,
      })
      if (chosen.choice) metadata.style_choice = chosen.choice
      // ENG-1893 — the example IS the set: painting it reference-led too would turn the photo desk off.
      if (chosen.fromExample) delete metadata.ad_hoc_references
      styleSetNotice = chosen.notice ?? undefined
    } catch (error) {
      console.warn('[prepareRun] style set choice skipped:', error instanceof Error ? error.message : error)
    }
  }
  runInsert.metadata = metadata

  const { data: run, error: runError } = await client
    .from('runs')
    .insert(runInsert)
    .select()
    .single()

  if (runError || !run) {
    throw new Error(`Failed to create run: ${runError?.message}`)
  }

  return {
    runId: run.id,
    article,
    lensVersion: {
      id: lensVersion.id,
      version_number: lensVersion.version_number,
      json_payload: lensVersion.json_payload,
      lensName: (lensData as { name: string }).name,
    },
    lensMarkdown,
    brandContext,
    skipped: false,
    ...(styleSetNotice ? { styleSetNotice } : {}),
  }
}

/**
 * Runs the full content generation pipeline for a prepared run.
 */
export async function routeByFormat(
  runId: string,
  lensMarkdown: string,
  lensVersion: { id: string; version_number: number; json_payload: Record<string, unknown> | null; lensName: string },
  publisherId: string,
  client: SupabaseClient
): Promise<RouteByFormatResult> {
  void lensVersion
  return await runContentPipelineOperations({
    runId,
    lensMarkdown,
    publisherId,
    client,
    operations: createDefaultContentPipelineOperations(),
  })
}

export async function runContentPipelineOperations(input: {
  runId: string
  lensMarkdown: string
  publisherId: string
  client: SupabaseClient
  operations?: ContentPipelineOperationFunctions
}): Promise<RouteByFormatResult> {
  const operations = input.operations ?? createDefaultContentPipelineOperations()
  const angles = await operations.generateAngles({
    runId: input.runId,
    client: input.client,
  })
  await operations.selectAngle({
    runId: input.runId,
    client: input.client,
    lensMarkdown: input.lensMarkdown,
  })
  const storyboard = await operations.buildStoryboard({
    runId: input.runId,
    client: input.client,
    lensMarkdown: input.lensMarkdown,
  })
  const content = await operations.generateContent({
    runId: input.runId,
    client: input.client,
  })

  let compliance: RunComplianceOperationOutput = {
    runId: input.runId,
    contentOutputId: content.contentOutputId,
    compliancePieceId: null,
    gatedForApproval: false,
  }
  try {
    compliance = await operations.runCompliance({
      runId: input.runId,
      publisherId: input.publisherId,
      client: input.client,
      contentOutputId: content.contentOutputId,
    })
  } catch (intakeError) {
    console.error(
      `[Orchestrator] compliance intake failed for run ${input.runId}:`,
      intakeError instanceof Error ? intakeError.message : intakeError,
    )
  }

  try {
    await operations.renderCarousel({
      runId: input.runId,
      publisherId: input.publisherId,
      client: input.client,
      contentOutputId: content.contentOutputId,
      isCarousel: content.isCarousel,
    })
  } catch (renderError) {
    console.error(
      `[Orchestrator] HTML carousel render threw for run ${input.runId} (non-fatal):`,
      renderError instanceof Error ? renderError.message : renderError,
    )
  }

  try {
    await operations.synthesizeAudio({
      runId: input.runId,
      publisherId: input.publisherId,
      client: input.client,
      contentOutputId: content.contentOutputId,
      isAudio: content.isAudio,
    })
  } catch (ttsError) {
    console.error(
      `[Orchestrator] TTS synthesis failed (non-fatal):`,
      ttsError instanceof Error ? ttsError.message : ttsError,
    )
  }

  void angles
  return {
    format: content.format,
    isCarousel: content.isCarousel,
    isAudio: content.isAudio,
    contentData: content.contentData,
    storyboardData: storyboard.storyboardData,
    gatedForApproval: compliance.gatedForApproval,
    ...(content.lengthOverride ? { lengthOverride: content.lengthOverride } : {}),
    ...(content.lengthChoice ? { lengthChoice: content.lengthChoice } : {}),
  }
}
