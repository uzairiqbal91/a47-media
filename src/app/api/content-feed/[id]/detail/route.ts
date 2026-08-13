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

export const maxDuration = 30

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
  const { data: row, error } = await service
    .from('content_outputs')
    .select(`
      id, run_id, client_workspace_id, content, review_status, rejection_reason,
      carousel_structure, carousel_copy, generated_image_urls, infographic_image,
      audio_file, video_url, video_status, hero_image,
      runs!inner ( publisher_id, metadata, format_specs!runs_format_spec_id_fkey ( spec_name, format ), news ( title, summary ) )
    `)
    .eq('id', id)
    .single()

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
