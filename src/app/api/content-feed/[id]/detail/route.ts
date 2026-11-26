import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
  type WorkspaceActorVia,
} from '@/lib/workspace/resolve-workspace-actor'
import { loadPieceChatLinks, type PieceChatLinks } from '@/lib/content/piece-chat-link'
import { getPostablePlatforms } from '@/lib/social/posting-registry'
import { signContentVideoUrls, signedOr } from '@/lib/storage/sign-ai-video-urls'
import { signDisplayLinks } from '@/lib/storage/sign-display-links'
import { composerDefaultText } from '@/lib/social/post-capabilities'
import { withSlideshowCarouselCaption } from '@/lib/clip-reel/slideshow-caption'
import { readCarouselQaFromCarouselCopy } from '@/lib/content/carousel-qa-snapshot'
import type { ContentOutputDetails } from '@/types/content-output'
import {
  generatedContentTitle,
  madeVideoTitle,
  protectedTopicFromRunMetadata,
  resolveArticleTextTitle,
  resolveNonTextPieceTitle,
} from '@/lib/content/article-title'
import { listCarouselRenderVariants, type CarouselRenderVariant } from '@/lib/content/carousel-render-variants'
import { IN_FLIGHT_RUN_STATUSES } from '@/lib/content/graphics-queue-status'
import { isVideoCarouselContent } from '@/lib/content/agent-media-kinds'
import { staleVideoCarouselReason, videoCarouselSourceWaiting } from '@/lib/clip-reel/video-carousel-source'
import { legacyVideoCarouselFrameHeight } from '@/lib/clip-reel/legacy-video-carousel-frame'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { actorCanRetract } from '@/lib/compliance/actor-can-retract'
import { isMissingArticleRequirementsColumn } from '@/lib/content/article-requirements-flag'
import { isMissingWritingRuleColumn, type WritingRuleCheck } from '@/lib/content/writing-rule-flag'
import { sourcesGateReason } from '@/lib/content/publish-sources'
import { aiPictureCaptionLines, webPhotoCreditLines } from '@/lib/content/photo-credits'
import { reviewSources, slidePhotoReasons } from '@/lib/content/piece-review-sources'
import { pieceReaderText, reviewBrandClaims, withKitClaims } from '@/lib/content/brand-claims-review'
import { labelledKitClaims, loadBrandClaimContext } from '@/lib/brand/brand-kit-claims'
import type { ArticleRequirementsCheckRecord } from '@/lib/content/article-requirements'
import {
  describeArticleLengthViolation,
  guidelineRecordDescribesCurrentBody,
  type GuidelineCheckRecord,
} from '@/lib/content/guideline-verdict'
import type { ContentClass } from '@/lib/content/content-class'
import { describeLessonCheck } from '@/lib/learning/lesson-check'
import { isMissingLessonColumnError, loadActiveLessonIds } from '@/lib/learning/lessons'
import { isPlanStampedApproval } from '@/lib/editorial/sweep/approve-from-plan'
import { loadPieceContentLog } from '@/lib/content/content-log'
import { adPostCaption, mirroredAdGenerationId } from '@/lib/social/ad-post-caption'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'

export const maxDuration = 30

/**
 * ENG-370 KTD1 — the diagnostic columns this route reads so the opened piece can explain itself.
 *
 * ⚠ DISPLAY ONLY. None of these may ever reach a publish-gate select
 * (`src/lib/social/verify-ownership.ts`, the publish routes). `article_requirements_*` and
 * `writing_rule_*` are ADVISORY records — there is no clearance path for either, so a gate reading
 * one could never be cleared. The allowlist test in
 * `__tests__/api/content-feed/requirements-flag.test.ts` names this route as a declared reader.
 */

/**
 * The selected row.
 *
 * Spelled out because the select list is built at RUNTIME (two column pairs are present or absent
 * depending on whether their hand-applied migration has landed), and supabase-js can only infer a
 * row shape from a literal select string. Without this the row would be `any` and a typo in a field
 * name would compile. Same reason as the feed route's `FeedRow`.
 */
interface DetailRow {
  id: string
  run_id: string | null
  client_workspace_id: string | null
  content: unknown
  review_status: string | null
  rejection_reason: string | null
  created_at: string | null
  version_number: number | null
  regeneration_feedback: string | null
  carousel_structure: unknown
  carousel_copy: unknown
  generated_image_urls: unknown
  audio_file: unknown
  video_url: string | null
  video_status: string | null
  hero_image: unknown
  content_class: ContentClass | null
  sources: unknown
  research_derived: boolean | null
  guideline_verdict: string | null
  guideline_check: GuidelineCheckRecord | null
  /** Absent (not null) in the pre-migration window — the fallback select does not name it. */
  article_requirements_status?: string | null
  article_requirements_check?: ArticleRequirementsCheckRecord | null
  /** Absent where ENG-371's migration has not been applied. Absent renders no length line (R3). */
  writing_rule_status?: string | null
  writing_rule_check?: WritingRuleCheck | null
  own_copy_claims?: { status?: string | null; claims?: unknown } | null
  /** ENG-892 — absent where its migration has not been applied; absent renders no lesson line. */
  lesson_check?: unknown
  reviewed_at?: string | null
  runs: unknown
}

/**
 * ONE builder for every attempt. The attempts differ in the SELECT LIST alone, so a hand-written
 * fallback cannot drift from the primary — the same discipline the feed route's `feedSelect` keeps.
 */
const detailSelect = (columns: { requirements: boolean; writingRule: boolean; lessonCheck: boolean }) =>
  [
    'id, run_id, client_workspace_id, content, review_status, rejection_reason, created_at, reviewed_at, version_number, regeneration_feedback',
    'carousel_structure, carousel_copy, generated_image_urls',
    'audio_file, video_url, video_status, hero_image',
    // The sources-gate inputs. `created_at` above and `research_derived` here are load-bearing: the
    // NULL-class grandfather branch reads both, and a missing `created_at` fails CLOSED — which on
    // a DISPLAY surface would print a fabricated "cannot be published" line against a legacy row.
    'content_class, sources, research_derived',
    // ENG-1528 — the figures a piece written from a client idea could not back.
    'own_copy_claims',
    'guideline_verdict, guideline_check',
    ...(columns.requirements ? ['article_requirements_status, article_requirements_check'] : []),
    ...(columns.writingRule ? ['writing_rule_status, writing_rule_check'] : []),
    ...(columns.lessonCheck ? ['lesson_check'] : []),
    'runs!inner ( publisher_id, metadata, conversation_id, created_at, format_specs!runs_format_spec_id_fkey ( spec_name, format ), news ( title, summary, source_type, client_workspace_id, article_detail_json ) )',
  ].join(',\n      ')

/**
 * GET /api/content-feed/[id]/detail
 *
 * The FULL payload for one content_output — the feed list API deliberately omits the bodies
 * (`content`, `carousel_copy`, `generated_image_urls`, `audio_file`, `video_url`).
 * Powers the inline click-to-view container in the workspace feed, so an operator reads a piece
 * wholesale without leaving the page.
 *
 * Authorized with `resolveWorkspaceActor` on the row's workspace (created_by OR is_staff) — the same
 * predicate the feed list + every other workspace surface use.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()

  // Both diagnostic column pairs ship behind a HAND-APPLIED migration, so both orders happen:
  // apply-then-merge (intended) and merge-then-apply (an accident this must survive). A PostgREST
  // select naming an absent column fails the WHOLE query, so each pair is dropped on its own
  // undefined_column error and the piece still opens — with no line for that check, which is the
  // honest rendering of "nothing was recorded" (R3, R7). Loud, because the state is invisible
  // from the UI otherwise.
  const columns = { requirements: true, writingRule: true, lessonCheck: true }
  let row: DetailRow | null = null
  let error: { code?: string | null; message?: string | null } | null = null
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const result = await service
      .from('content_outputs')
      .select(detailSelect(columns))
      .eq('id', id)
      .single()
    row = (result.data as unknown as DetailRow | null) ?? null
    error = result.error
    if (!error) break
    if (columns.lessonCheck && isMissingLessonColumnError(error, ['lesson_check'])) {
      console.warn(`[content-feed detail] lesson_check is missing — serving without the lesson lines: ${error.message}`)
      columns.lessonCheck = false
      continue
    }
    if (columns.writingRule && isMissingWritingRuleColumn(error)) {
      console.warn(
        `[content-feed detail] writing_rule_* columns are missing — serving without the length lines: ${error.message}`,
      )
      columns.writingRule = false
      continue
    }
    if (columns.requirements && isMissingArticleRequirementsColumn(error)) {
      console.warn(
        '[content-feed detail] article_requirements_* columns are missing — serving without the structure lines '
        + `(apply supabase/migrations/20260818_content_output_article_requirements_flag.sql): ${error.message}`,
      )
      columns.requirements = false
      continue
    }
    break
  }

  if (error || !row) {
    return NextResponse.json({ error: 'Content not found' }, { status: 404 })
  }

  // Authorize on the row's workspace. Fall back to the run publisher for pre-workspace content.
  const run = (Array.isArray(row.runs) ? row.runs[0] : row.runs) as
    | {
        publisher_id?: string
        metadata?: unknown
        conversation_id?: string | null
        created_at?: string | null
        format_specs?: unknown
        news?: unknown
      }
    | undefined
  let viewerVia: WorkspaceActorVia | null = null
  if (row.client_workspace_id) {
    const actor = await resolveWorkspaceActor(row.client_workspace_id as string, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    viewerVia = actor.via
  } else if (run?.publisher_id !== user.id) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }

  // Re-sign the audio URL — the one stored on the row is short-lived and may have expired.
  let audioFile = row.audio_file as { file_url?: string; storage_path?: string; mime_type?: string } | null
  // ENG-2367: the piece's maker can edit these, so only a file in the maker's own folder is signed.
  const makerId = run?.publisher_id ?? ''
  if (audioFile?.storage_path && ownedStoragePath(makerId, audioFile.storage_path)) {
    const { data: signed } = await service.storage
      .from('audio-files')
      .createSignedUrl(audioFile.storage_path, 3600)
    if (signed?.signedUrl) audioFile = { ...audioFile, file_url: signed.signedUrl }
  }

  // ENG-1149 — `ai_videos` is private (ENG-691): the stored video link and a clip reel's poster are
  // only pointers, so the viewer gets 1-hour signed ones (a morning video here was a black box on
  // 8 Oct). Nothing signed is stored.
  const storedContent = row.content as { thumbnail_url?: unknown; pages?: unknown } | null
  const storedPoster = typeof storedContent?.thumbnail_url === 'string' ? storedContent.thumbnail_url : null
  // ENG-1271 — a style-matched video's finished pages (and their posters) are in the same bucket.
  const storedPages = Array.isArray(storedContent?.pages) ? (storedContent.pages as Array<Record<string, unknown>>) : null
  const pageLinks = (storedPages ?? []).flatMap((p) => [p.url, p.posterUrl]).filter((u): u is string => typeof u === 'string')
  const signedMedia = await signContentVideoUrls(service, [row.video_url as string | null, storedPoster, ...pageLinks]
    .map((url) => ({ url, makerId, outputId: row.id as string })))
  const playbackVideoUrl = signedOr(signedMedia, (row.video_url as string | null) ?? null)
  const signedPages = storedPages?.map((p) => ({
    ...p,
    ...(typeof p.url === 'string' && signedMedia.has(p.url) ? { url: signedMedia.get(p.url) } : {}),
    ...(typeof p.posterUrl === 'string' && signedMedia.has(p.posterUrl) ? { posterUrl: signedMedia.get(p.posterUrl) } : {}),
  }))
  const playbackContent = (storedPoster && signedMedia.has(storedPoster)) || signedPages
    ? {
        ...(storedContent as Record<string, unknown>),
        ...(storedPoster && signedMedia.has(storedPoster) ? { thumbnail_url: signedMedia.get(storedPoster) } : {}),
        ...(signedPages ? { pages: signedPages } : {}),
      }
    : row.content

  const fmt = (Array.isArray(run?.format_specs) ? run?.format_specs[0] : run?.format_specs) as
    | { spec_name?: string; format?: string }
    | undefined
  const news = (Array.isArray(run?.news) ? run?.news[0] : run?.news) as
    | { title?: string; summary?: string; source_type?: string | null; client_workspace_id?: string | null; article_detail_json?: unknown }
    | undefined

  const outputDetails: ContentOutputDetails = {
    id: row.id as string,
    run_id: row.run_id as string,
    content: row.content,
    carousel_copy: row.carousel_copy as ContentOutputDetails['carousel_copy'],
    generated_image_urls: (row.generated_image_urls as string[] | null) ?? [],
    hero_image: row.hero_image as ContentOutputDetails['hero_image'],
    audio_file: audioFile,
    video_url: row.video_url as string | null,
    video_status: row.video_status as ContentOutputDetails['video_status'],
  }
  const publishOptions = getPostablePlatforms(
    fmt?.format ?? '',
    fmt?.spec_name ?? '',
    outputDetails,
  )
  // Parsed ONCE: three call sites each ran the full zod schema and, on an `ai_reference` row,
  // the summary schema after it — six parses of a snapshot that can hold 30 slides per load.
  const carouselQa = readCarouselQaFromCarouselCopy(row.carousel_copy)
  let renderVariants = await listCarouselRenderVariants(service, row.id as string).catch((variantError) => {
    console.error('[content-feed detail] render variants query failed:', variantError)
    return [] as CarouselRenderVariant[]
  })
  if (renderVariants.length === 0 && ((row.generated_image_urls as string[] | null) ?? []).length > 0) {
    const legacyUrls = (row.generated_image_urls as string[] | null) ?? []
    renderVariants = [{
      id: `legacy-${row.id}`,
      contentOutputId: row.id as string,
      runId: row.run_id as string,
      clientWorkspaceId: row.client_workspace_id as string,
      method: 'html_css',
      status: carouselQa?.status === 'failed' ? 'failed' : 'needs_review',
      attemptNumber: 0,
      isSelected: true,
      imageUrls: legacyUrls,
      qaSnapshot: carouselQa as unknown as Record<string, unknown> | null,
      renderMetadata: { renderer: 'html_css', legacy: true, expected_count: legacyUrls.length },
      model: null,
      promptVersion: null,
      createdAt: '',
      updatedAt: '',
    }]
  }
  const persistedVariantIds = renderVariants
    .map((variant) => variant.id)
    .filter((id) => !id.startsWith('legacy-'))
  const { data: seedreamImageEdits } = persistedVariantIds.length > 0
    ? await service.from('seedream_image_edits')
        .select('id,status,instruction,selection,protected_areas,source_variant_id,source_slide_number,result_variant_id,error_code,error_message,created_at,completed_at')
        .in('source_variant_id', persistedVariantIds)
        .order('created_at', { ascending: false })
        .limit(100)
    : { data: [] }

  /**
   * ENG-475 — the run, for the window BEFORE any variant row exists.
   *
   * The feed card already reads this; the open piece did not, and passed `null` where the run
   * belongs. With no variants and no run the derivation can only answer `unknown`, so a carousel
   * whose render had not yet written its first variant row drew a grey "Slide 1 — no image" frame
   * under no banner — the card said "Drawing" and the piece behind it said nothing, which is the
   * same two-surfaces-disagreeing bug this ticket set out to remove.
   *
   * The age is measured HERE, against the server's own clock, exactly as the feed's poll measures
   * it. A skewed browser clock must not be able to bring a failure verdict forward.
   */
  let runInFlight = false
  if (typeof row.run_id === 'string') {
    const { data: runRow, error: runError } = await service
      .from('runs')
      .select('status')
      .eq('id', row.run_id)
      .maybeSingle()
    if (runError) {
      console.error('[content-feed detail] run status query failed:', runError.message)
    }
    runInFlight = typeof runRow?.status === 'string' && IN_FLIGHT_RUN_STATUSES.has(runRow.status)
  }
  const rowCreatedAtMs = typeof row.created_at === 'string' ? Date.parse(row.created_at) : Number.NaN
  const renderRun = {
    inFlight: runInFlight,
    rowAgeMs: Number.isNaN(rowCreatedAtMs) ? null : Date.now() - rowCreatedAtMs,
  }

  // A failed query here is indistinguishable from "nothing connected / nothing
  // posted" once it collapses to [], which would silently render the publish
  // dialog as if the client had no social accounts. Log so it is diagnosable.
  const [{ data: connections, error: connectionsError }, { data: posts, error: postsError }] = row.client_workspace_id
    ? await Promise.all([
        service
          .from('social_connections')
          .select('platform, connected, platform_username')
          .eq('client_workspace_id', row.client_workspace_id)
          .eq('connected', true),
        service
          .from('content_output_posts')
          .select('platform, status, url, error_message')
          .eq('content_output_id', row.id),
      ])
    : [{ data: [], error: null }, { data: [], error: null }]

  if (connectionsError) {
    console.error('[content-feed detail] social_connections query failed:', connectionsError)
  }
  if (postsError) {
    console.error('[content-feed detail] content_output_posts query failed:', postsError)
  }

  // ─── ENG-370 — the attention panel's inputs (KTD1) ─────────────────────────────────────────
  //
  // Everything below is a READ of an already-stored record. Nothing here decides anything, nothing
  // here writes, and no value is invented: a check that never ran contributes no field, which is
  // what lets the panel say "not checked" rather than implying a pass (R7).

  // The §15 record's FINAL arm — the verdict the row actually carries, after any repair. Only the
  // violation entries travel; the repair's `refusedCandidate` (up to 60,000 characters of text that
  // never shipped) stays on the row where it is useful to an analyst and useless to a reader.
  const guidelineViolations = (row.guideline_check?.final?.violations ?? []).map((violation) => ({
    redLine: violation.redLine,
    reason: violation.reason,
    category: violation.category ?? null,
  }))

  // ─── The word band, in its OWN field — because it no longer refuses (2026-08-22) ───
  //
  // It briefly shipped merged into the list above, which was right while a band breach blocked the
  // piece. It does not any more: a band miss warns. Merging an advisory finding into the list the
  // panel renders under "this stops it publishing" would tell an operator to fix something that is
  // not holding anything up — the same two-warnings-that-mean-different-things failure the panel's
  // own review-line comment names.
  //
  // `?? []` — rows written before 2026-08-22 never stored the measure and contribute no line.
  //
  // ⚠ WITHHELD once the verdict is voided (ENG-392). An edit voids the verdict but deliberately
  // leaves `guideline_check` in place as forensics, so the stored count outlives the body it
  // counted: an operator who trims a 749-word piece to 380 would otherwise still be told it runs
  // 349 words over. `guidelineRecordDescribesCurrentBody` is the question — NOT "is it blocked",
  // which is the coupling #645 removed.
  const guidelineLengthViolations = guidelineRecordDescribesCurrentBody(row.guideline_verdict)
    ? (row.guideline_check?.lengthViolations ?? []).map(describeArticleLengthViolation)
    : []

  // The other two records are trimmed the same way in the response below: the statuses, the counts
  // and the violation codes travel; the ENG-326 record's own 60,000-char refused candidate does not.
  const requirementsCheck = row.article_requirements_check ?? null
  const writingRuleCheck = row.writing_rule_check ?? null

  // #399 — the review route 403s a regulated workspace by design (the compliance gate decides), so
  // the panel has to know BEFORE it renders an approve/reject button rather than letting someone
  // click into a dead 403. Computed here, with the same helper that route calls, so the answer is
  // the server's and not a client-supplied field.
  //
  // ⚠ It gates ACTIONS ONLY. No content is withheld on this branch — see the note in
  // `regulated-caption.test.ts` for why that distinction is load-bearing here.
  const regulated = row.client_workspace_id
    ? await isRegulatedWorkspace(service, row.client_workspace_id)
    : false

  let compliancePieceId: string | null = null
  let compliancePieceStatus: string | null = null
  let canRetract = false
  if (regulated && row.client_workspace_id) {
    const [{ data: piece }, retractAuth] = await Promise.all([
      service
        .from('compliance_pieces')
        .select('id, status')
        .eq('content_output_id', row.id)
        .maybeSingle(),
      actorCanRetract(service, row.client_workspace_id, user.id),
    ])
    compliancePieceId = (piece?.id as string | undefined) ?? null
    compliancePieceStatus = (piece?.status as string | undefined) ?? null
    canRetract = retractAuth
  }

  // ENG-535 / ENG-1222: a video we made is named by its own title (see `madeVideoTitle`).
  const reelTitle = madeVideoTitle(row.content)
  const title = fmt?.format === 'text'
    ? resolveArticleTextTitle({
        modality: fmt.format,
        generatedTitle: generatedContentTitle(row.content),
        protectedTopic: protectedTopicFromRunMetadata(run?.metadata),
        sourceTitle: news?.title ?? null,
      })
    : resolveNonTextPieceTitle({
        reelTitle,
        sourceTitle: news?.title ?? null,
        carouselCopy: row.carousel_copy,
        protectedTopic: protectedTopicFromRunMetadata(run?.metadata),
        content: row.content,
      })

  // ENG-980 PR 3 — the workspace's Brand Kit claims, for the review box. A failed read shows none.
  const brandClaimContext = row.client_workspace_id
    ? await loadBrandClaimContext(service, row.client_workspace_id as string)
    : { names: [] as string[], regulated: true, kitClaims: [] as string[] }

  // ENG-1002 — the chat that made this piece (and the one that made the version on screen, when
  // that was another chat). Best effort: a failed lookup shows no link, never a broken one.
  const agentTaskId = (run?.metadata as { agent_task_id?: unknown } | null | undefined)?.agent_task_id
  const chatLinks: PieceChatLinks = row.client_workspace_id && viewerVia
    ? await loadPieceChatLinks(service, {
        workspaceId: row.client_workspace_id,
        viewerId: user.id,
        viewerVia,
        run: {
          conversationId: run?.conversation_id ?? null,
          agentTaskId: typeof agentTaskId === 'string' ? agentTaskId : null,
          createdAt: run?.created_at ?? null,
        },
        selectedVariantId: renderVariants.find((variant) => variant.isSelected)?.id ?? null,
      }).catch((chatLinkError) => {
        console.error('[content-feed detail] chat link lookup failed:', chatLinkError)
        return { madeIn: null, latestIn: null }
      })
    : { madeIn: null, latestIn: null }

  const contentLog = await loadPieceContentLog(service, {
    id: row.id,
    runId: row.run_id,
    workspaceId: row.client_workspace_id,
    versionNumber: typeof row.version_number === 'number' ? row.version_number : 1,
    generatedAt: row.created_at,
    reviewStatus: row.review_status,
    rejectionReason: row.rejection_reason,
    regenerationFeedback: row.regeneration_feedback,
    publisherId: run?.publisher_id ?? null,
    agentTaskId: typeof agentTaskId === 'string' ? agentTaskId : null,
  })

  // ENG-588 — the picture fields (slides, render variants, carousel copy pictures, hero) and the
  // pictures inside the article body go out as 1-hour signed links, after the access check above,
  // for objects in this piece's own run (and, for a video carousel, its source carousel's run).
  // Captions, feedback and the composer text are never signed. Stored values are untouched;
  // edit-text strips signed links back on save.
  const carouselOf = (row.content as { video_carousel_of?: unknown } | null)?.video_carousel_of
  const sourceRun = typeof carouselOf === 'string' && row.client_workspace_id
    ? ((await service.from('content_outputs').select('run_id').eq('id', carouselOf).eq('client_workspace_id', row.client_workspace_id).maybeSingle()).data as { run_id?: string } | null)?.run_id ?? null
    : null
  const legacyFrame = row.client_workspace_id
    ? await legacyVideoCarouselFrameHeight(
      service,
      playbackContent,
      (row.generated_image_urls as string[] | null) ?? [],
      row.client_workspace_id as string,
    ).catch((frameError) => {
      console.error('[content-feed detail] video carousel frame lookup failed:', frameError)
      return null
    })
    : null
  const viewContent = typeof legacyFrame === 'number' && playbackContent && typeof playbackContent === 'object'
    ? { ...(playbackContent as Record<string, unknown>), carousel_frame_height: legacyFrame }
    : playbackContent
  const pictures = await signDisplayLinks(service, {
    content: viewContent ?? null,
    carouselCopy: row.carousel_copy ?? null,
    generatedImageUrls: (row.generated_image_urls as string[] | null) ?? [],
    renderVariants,
    heroImage: row.hero_image ?? null,
  }, { runIds: [row.run_id as string | null, sourceRun], articleField: 'content' })

  return NextResponse.json({
    id: row.id,
    runId: row.run_id,
    chatLinks,
    title,
    summary: news?.summary ?? '',
    formatName: fmt?.spec_name ?? 'Content',
    formatCategory: fmt?.format ?? '',
    reviewStatus: row.review_status ?? 'draft',
    rejectionReason: row.rejection_reason ?? null,
    // ENG-2009 — a fix request (the team's chat, who asked) stays off the piece screen, which clients read.
    contentLog: contentLog.map(({ fixes: _fixes, ...entry }) => entry),
    content: pictures.content,
    carouselCopy: pictures.carouselCopy,
    carouselQa,
    // ENG-845 — the "Photo: outlet" lines the publish gate appends to the caption for the web-found
    // photos on the carousel that ships. Same helper, same server-owned record, so the review panel
    // and the publish composer show exactly what `applyCaptionSources` will add.
    // ENG-1358 — and "Some images are AI-generated." when a slide that ships has a photo-style AI picture.
    photoCredits: [...webPhotoCreditLines(row.carousel_copy), ...aiPictureCaptionLines(row.carousel_copy)],
    // ENG-1000 — the cited articles (the stored list the claim check reads, ENG-1003's normaliser)
    // and, slide by slide, where each photo came from and why — from the shipping variant's records.
    // Plain sentences, outlets and links only: external reviewers read this (ENG-925).
    sources: reviewSources(row.sources),
    slidePhotos: slidePhotoReasons(
      row.carousel_copy,
      renderVariants.find((variant) => variant.isSelected),
    ),
    // ENG-980 — the brand's own claims and the lines about the brand that stay checked, from the
    // server-owned grounding row of THIS workspace (never the browser-editable copy). Team only.
    // Team only (decision 4): never for an allowlisted external reviewer (ENG-925).
    brandClaims: row.client_workspace_id && viewerVia && viewerVia !== 'allowlist'
      ? withKitClaims(
        news && news.client_workspace_id === row.client_workspace_id ? reviewBrandClaims(news, brandClaimContext.regulated) : null,
        labelledKitClaims(brandClaimContext.kitClaims, { brandNames: brandClaimContext.names, regulated: brandClaimContext.regulated }),
        pieceReaderText(row.carousel_copy, row.content),
        brandClaimContext.names,
      )
      : null,
    generatedImageUrls: pictures.generatedImageUrls,
    // ENG-1179 — slide 1 is a video: the card plays it, then shows the slides.
    videoCarousel: isVideoCarouselContent(row.content),
    // Its carousel rejected or re-rendered since: the copy is stale and will not post (the publisher refuses too).
    // ENG-1215 — before its own approval, a carousel still waiting for review is not stale: approving this approves both.
    videoCarouselStale: isVideoCarouselContent(row.content)
      ? await staleVideoCarouselReason(service, row as never, { beforeApproval: row.review_status === 'pending_review' || row.review_status === 'draft' })
      : null,
    videoCarouselApprovesCarousel: isVideoCarouselContent(row.content) && (row.review_status === 'pending_review' || row.review_status === 'draft')
      ? await videoCarouselSourceWaiting(service, row as never)
      : false,
    renderVariants: pictures.renderVariants,
    seedreamImageEdits: seedreamImageEdits ?? [],
    renderRun,
    heroImage: pictures.heroImage,
    audioFile,
    videoUrl: playbackVideoUrl,
    videoStatus: row.video_status ?? null,
    publishOptions,
    socialConnections: connections ?? [],
    socialPosts: posts ?? [],
    createdAt: row.created_at ?? null,
    // #399 — who may act, never what may be read.
    regulated,
    // ENG-147 — bound compliance piece so Retract can call the existing /retract route.
    compliancePieceId,
    compliancePieceStatus,
    canRetract,
    // ─── The stored checks the attention panel renders (ENG-370 R1, R3) ───
    // Each field is null/empty when its check never ran. NULL means "never judged" here exactly as
    // it does on the row; it is never rendered as a pass.
    guidelineVerdict: row.guideline_verdict ?? null,
    guidelineViolations,
    guidelineLengthViolations,
    requirementsStatus: row.article_requirements_status ?? null,
    requirementsCheck: requirementsCheck
      ? {
          status: requirementsCheck.status ?? null,
          initialViolations: requirementsCheck.initialViolations ?? [],
          remainingViolations: requirementsCheck.remainingViolations ?? [],
          // KTD5 — the discriminator that says whether the measures above describe the body on
          // screen. The panel refuses to quote text without it.
          describesBody: requirementsCheck.describesBody ?? null,
          failureReason: requirementsCheck.failureReason ?? null,
        }
      : null,
    // ENG-892 — the client's lessons, checked on the copy this piece saved with.
    // Read against the lessons active NOW: a violation of a lesson since undone is not shown.
    lessonCheck: describeLessonCheck(
      row.lesson_check,
      row.carousel_copy,
      row.lesson_check && row.client_workspace_id ? await loadActiveLessonIds(service, row.client_workspace_id) : null,
    ),
    // ENG-892 — approved by the morning plan's stamp, and no person approved it since.
    approvedAutomatically: await isPlanStampedApproval(service, {
      contentOutputId: row.id,
      reviewStatus: row.review_status,
      reviewedAt: row.reviewed_at ?? null,
    }).catch(() => false),
    ownCopyClaims: row.own_copy_claims
      ? {
          status: row.own_copy_claims.status ?? null,
          claims: Array.isArray(row.own_copy_claims.claims) ? row.own_copy_claims.claims.filter((c): c is string => typeof c === 'string').slice(0, 40) : [],
        }
      : null,
    writingRuleStatus: row.writing_rule_status ?? null,
    writingRuleCheck: writingRuleCheck
      ? {
          status: writingRuleCheck.status ?? null,
          capsCounted: writingRuleCheck.capsCounted ?? false,
          violations: writingRuleCheck.violations ?? [],
          sourceCount: writingRuleCheck.sourceCount ?? null,
          sourceMinimum: writingRuleCheck.sourceMinimum ?? null,
          describesBody: writingRuleCheck.describesBody ?? null,
          failureReason: writingRuleCheck.failureReason ?? null,
        }
      : null,
    // The sources publish gate's own reason string, computed with the gate's own helper so the
    // panel cannot describe a refusal the gate would not make. Null when the piece is clear.
    sourcesGateReason: sourcesGateReason({
      sources: row.sources,
      research_derived: row.research_derived,
      content_class: row.content_class,
      created_at: row.created_at,
    }),
    // Canonical default caption for the publish composer and the client's post preview. A video we
    // made opens with the caption it posts with, creator credits included (ENG-1214); blog /
    // newsletter / thread shapes are assembled by the same helper the Library composer uses.
    // ENG-1225 — a slideshow saved with only its headline opens with its carousel's caption.
    // ENG-2218 — a piece that mirrors an ad video opens with that video's caption: the one saved
    // from the chat or the Library, else the ad's on-screen lines.
    defaultText: (await mirroredAdCaption(service, outputDetails.content)) || composerDefaultText(await withSlideshowCarouselCaption(service, {
      ...outputDetails,
      client_workspace_id: (row.client_workspace_id as string | null) ?? null,
    })),
  })
}

async function mirroredAdCaption(service: Awaited<ReturnType<typeof createServiceClient>>, content: unknown): Promise<string> {
  const generationId = mirroredAdGenerationId(content)
  if (!generationId) return ''
  try {
    return await adPostCaption(service, generationId)
  } catch (error) {
    console.error('[content-feed detail] ad caption read failed', error instanceof Error ? error.message : 'unknown')
    return ''
  }
}
