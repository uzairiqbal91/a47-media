import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { getPostablePlatforms } from '@/lib/social/posting-registry'
import { extractBestText } from '@/lib/social/post-capabilities'
import { readCarouselQaFromCarouselCopy } from '@/lib/content/carousel-qa-snapshot'
import type { ContentOutputDetails } from '@/types/content-output'
import {
  generatedContentTitle,
  protectedTopicFromRunMetadata,
  resolveArticleTextTitle,
} from '@/lib/content/article-title'
import { listCarouselRenderVariants, type CarouselRenderVariant } from '@/lib/content/carousel-render-variants'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { isMissingArticleRequirementsColumn } from '@/lib/content/article-requirements-flag'
import { sourcesGateReason } from '@/lib/content/publish-sources'
import type { ArticleRequirementsCheckRecord } from '@/lib/content/article-requirements'
import type { GuidelineCheckRecord } from '@/lib/content/guideline-verdict'
import type { ContentClass } from '@/lib/content/content-class'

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
 * ENG-371's two columns, which may not exist in a given environment yet.
 *
 * The canonical vocabulary (`WRITING_RULE_FLAG_COLUMNS`, `isMissingWritingRuleColumn`,
 * `WritingRuleCheck`) belongs to that plan's `src/lib/content/writing-rule-flag.ts`, which is
 * building concurrently and is not on this branch. This route therefore carries its own structural
 * read + tolerance predicate, deliberately: it must ship and render correctly whether ENG-371 has
 * landed or not. When both are in, this local pair collapses into an import of that module.
 *
 * ⚠ MERGE ORDER. ENG-371 (PR #632) ships a `writing_rule` reader allowlist of the same shape as the
 * `article_requirements` one, and it does NOT list this file — that plan ships the record before
 * anything displays it. Whichever of the two lands second must add this route to the other's
 * allowlist, or that test goes red on a file it has never seen. The entry is a DECLARED READER, not
 * an exemption: this route gates nothing.
 */
const WRITING_RULE_COLUMNS = ['writing_rule_status', 'writing_rule_check'] as const

/**
 * Is this PostgREST error "that column does not exist yet"? Same shape as
 * `isMissingArticleRequirementsColumn`: `42703` is Postgres's undefined_column, `PGRST204` is
 * PostgREST's schema-cache miss. The message check keeps it narrow — a 42703 naming a DIFFERENT
 * column is a different bug, and retrying without OUR keys would hide it behind a second identical
 * failure.
 */
function isMissingWritingRuleColumn(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false
  const code = error.code ?? ''
  if (code !== '42703' && code !== 'PGRST204') return false
  const message = error.message ?? ''
  if (message === '') return true
  return WRITING_RULE_COLUMNS.some((column) => message.includes(column))
}

/** One cap breach as ENG-371 records it — rule, the number measured, the client's limit, the text. */
interface WritingRuleViolationRow {
  rule?: string
  measured?: number
  limit?: number
  text?: string
}

/** ENG-371's `writing_rule_check` jsonb, read structurally (see {@link WRITING_RULE_COLUMNS}). */
interface WritingRuleCheckRow {
  status?: string
  capsCounted?: boolean
  violations?: WritingRuleViolationRow[]
  sourceCount?: number
  sourceMinimum?: number
  describesBody?: string
  failureReason?: string | null
  checkedAt?: string
}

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
  carousel_structure: unknown
  carousel_copy: unknown
  generated_image_urls: unknown
  infographic_image: unknown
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
  /** Absent until ENG-371's migration lands. Absent renders no length line at all (R3). */
  writing_rule_status?: string | null
  writing_rule_check?: WritingRuleCheckRow | null
  runs: unknown
}

/**
 * ONE builder for every attempt. The attempts differ in the SELECT LIST alone, so a hand-written
 * fallback cannot drift from the primary — the same discipline the feed route's `feedSelect` keeps.
 */
const detailSelect = (columns: { requirements: boolean; writingRule: boolean }) =>
  [
    'id, run_id, client_workspace_id, content, review_status, rejection_reason, created_at',
    'carousel_structure, carousel_copy, generated_image_urls, infographic_image',
    'audio_file, video_url, video_status, hero_image',
    // The sources-gate inputs. `created_at` above and `research_derived` here are load-bearing: the
    // NULL-class grandfather branch reads both, and a missing `created_at` fails CLOSED — which on
    // a DISPLAY surface would print a fabricated "cannot be published" line against a legacy row.
    'content_class, sources, research_derived',
    'guideline_verdict, guideline_check',
    ...(columns.requirements ? ['article_requirements_status, article_requirements_check'] : []),
    ...(columns.writingRule ? ['writing_rule_status, writing_rule_check'] : []),
    'runs!inner ( publisher_id, metadata, format_specs!runs_format_spec_id_fkey ( spec_name, format ), news ( title, summary ) )',
  ].join(',\n      ')

/**
 * GET /api/content-feed/[id]/detail
 *
 * The FULL payload for one content_output — the feed list API deliberately omits the bodies
 * (`content`, `carousel_copy`, `generated_image_urls`, `infographic_image`, `audio_file`, `video_url`).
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
  const columns = { requirements: true, writingRule: true }
  let row: DetailRow | null = null
  let error: { code?: string | null; message?: string | null } | null = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await service
      .from('content_outputs')
      .select(detailSelect(columns))
      .eq('id', id)
      .single()
    row = (result.data as unknown as DetailRow | null) ?? null
    error = result.error
    if (!error) break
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
    | { publisher_id?: string; metadata?: unknown; format_specs?: unknown; news?: unknown }
    | undefined
  if (row.client_workspace_id) {
    const actor = await resolveWorkspaceActor(row.client_workspace_id as string, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
  } else if (run?.publisher_id !== user.id) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }

  // Re-sign the audio URL — the one stored on the row is short-lived and may have expired.
  let audioFile = row.audio_file as { file_url?: string; storage_path?: string; mime_type?: string } | null
  if (audioFile?.storage_path) {
    const { data: signed } = await service.storage
      .from('audio-files')
      .createSignedUrl(audioFile.storage_path, 3600)
    if (signed?.signedUrl) audioFile = { ...audioFile, file_url: signed.signedUrl }
  }

  const fmt = (Array.isArray(run?.format_specs) ? run?.format_specs[0] : run?.format_specs) as
    | { spec_name?: string; format?: string }
    | undefined
  const news = (Array.isArray(run?.news) ? run?.news[0] : run?.news) as
    | { title?: string; summary?: string }
    | undefined

  const outputDetails: ContentOutputDetails = {
    id: row.id as string,
    run_id: row.run_id as string,
    content: row.content,
    carousel_copy: row.carousel_copy as ContentOutputDetails['carousel_copy'],
    generated_image_urls: (row.generated_image_urls as string[] | null) ?? [],
    infographic_image: row.infographic_image as ContentOutputDetails['infographic_image'],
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
      status: readCarouselQaFromCarouselCopy(row.carousel_copy)?.status === 'failed' ? 'failed' : 'needs_review',
      attemptNumber: 0,
      isSelected: true,
      imageUrls: legacyUrls,
      qaSnapshot: readCarouselQaFromCarouselCopy(row.carousel_copy) as unknown as Record<string, unknown> | null,
      renderMetadata: { renderer: 'html_css', legacy: true, expected_count: legacyUrls.length },
      model: null,
      promptVersion: null,
      createdAt: '',
      updatedAt: '',
    }]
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

  const title = fmt?.format === 'text'
    ? resolveArticleTextTitle({
        modality: fmt.format,
        generatedTitle: generatedContentTitle(row.content),
        protectedTopic: protectedTopicFromRunMetadata(run?.metadata),
        sourceTitle: news?.title ?? null,
      })
    : news?.title ?? 'Untitled'

  return NextResponse.json({
    id: row.id,
    runId: row.run_id,
    title,
    summary: news?.summary ?? '',
    formatName: fmt?.spec_name ?? 'Content',
    formatCategory: fmt?.format ?? '',
    reviewStatus: row.review_status ?? 'draft',
    rejectionReason: row.rejection_reason ?? null,
    content: row.content ?? null,
    carouselCopy: row.carousel_copy ?? null,
    carouselQa: readCarouselQaFromCarouselCopy(row.carousel_copy),
    generatedImageUrls: (row.generated_image_urls as string[] | null) ?? [],
    renderVariants,
    infographicImage: row.infographic_image ?? null,
    heroImage: row.hero_image ?? null,
    audioFile,
    videoUrl: row.video_url ?? null,
    videoStatus: row.video_status ?? null,
    publishOptions,
    socialConnections: connections ?? [],
    socialPosts: posts ?? [],
    createdAt: row.created_at ?? null,
    // #399 — who may act, never what may be read.
    regulated,
    // ─── The stored checks the attention panel renders (ENG-370 R1, R3) ───
    // Each field is null/empty when its check never ran. NULL means "never judged" here exactly as
    // it does on the row; it is never rendered as a pass.
    guidelineVerdict: row.guideline_verdict ?? null,
    guidelineViolations,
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
    // Canonical default caption for the publish composer. Computed here with
    // the same helper the Library composer uses, so blog / newsletter / thread
    // shapes (which need their sections assembled, not a single key lookup)
    // pre-fill identically on both surfaces.
    //
    // ENG-179 withheld a REGULATED workspace's graphic caption from this pre-fill, because
    // `loadPieceArtifact` gave a graphic `scanContent: {}` and the disclaimer machinery therefore
    // never saw the caption at all. ENG-185 closed that: the gate now scans the caption on
    // `infographic_image`, injects the required disclaimer into it at submit, refuses to approve a
    // caption that lacks it, and refuses at the publish chokepoint to ship one either. There is no
    // longer un-scanned prose to withhold, so the regulated operator gets their pre-fill back — and
    // it is the disclaimer-bearing caption, which is the one they should be posting.
    // Truthiness, not `??`: an empty-string carousel caption must fall through to
    // the assembled slide text, which is what the client helper this replaces did.
    defaultText:
      typeof outputDetails.carousel_copy?.caption === 'string' && outputDetails.carousel_copy.caption.trim()
        ? outputDetails.carousel_copy.caption
        : extractBestText(outputDetails),
  })
}
