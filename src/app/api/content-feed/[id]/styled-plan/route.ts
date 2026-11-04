/**
 * ENG-1270 (V6) / ENG-1271 (V7) — a style-matched video's PLAN (ENG-1264), on its draft piece.
 * GET: the plan for its card (each page's words, sources, clip with a signed preview, alternates).
 * POST { action: 'approve', checked: true } | { action: 'reject' } | a plan edit (edit_page, remove_page,
 * swap_clip) | a change to the finished video (edit_made_page, swap_made_clip, remove_subtitles, or
 * ENG-1848 made_changes: several pages' words and the subtitles at once; only the touched pages are made again) | { action: 'save_look', name? } (V11: keep the look learned from
 * the operator's reference link in the brand's video styles). Approving needs the person's "I've checked this" tick and starts the make step;
 * turning it down refunds the hold. Only a signed-in person with access to the workspace, never an
 * external review-only user and never the agent (it has no session here).
 */
import { NextResponse } from 'next/server'
import { z } from 'zod'

import { dispatchStyledVideo } from '@/lib/clip-reel/reel-dispatch'
import { pageReviewNotes } from '@/lib/clip-reel/reel-review-notes'
import { editStyledPlan } from '@/lib/clip-reel/styled-plan-edit'
import { editMadeVideo } from '@/lib/clip-reel/styled-video-remake'
import { readStyledRequest, type StyledRequest } from '@/lib/clip-reel/styled-request'
import { approveStyledPlan, rejectStyledPlan } from '@/lib/clip-reel/styled-video-maker'
import { saveChatReferenceKit } from '@/lib/clip-reel/video-kit-store'
import { signAiVideoUrls } from '@/lib/storage/sign-ai-video-urls'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

type RouteParams = { params: Promise<{ id: string }> }

const index = z.number().int().min(0).max(20)
const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve'), checked: z.boolean().optional() }),
  z.object({ action: z.literal('reject') }),
  z.object({ action: z.literal('edit_page'), index, headline: z.string().max(400).optional(), body: z.string().max(1_000).optional() }),
  z.object({ action: z.literal('remove_page'), index }),
  z.object({ action: z.literal('swap_clip'), index, postUrl: z.string().url().max(2_048) }),
  // V7 — changes to the finished video.
  z.object({ action: z.literal('edit_made_page'), index, headline: z.string().max(400).optional(), body: z.string().max(1_000).optional() }),
  z.object({ action: z.literal('swap_made_clip'), index, postUrl: z.string().url().max(2_048) }),
  z.object({ action: z.literal('remove_subtitles') }),
  // ENG-1848 — several pages' words and the subtitles off, made in one remake.
  z.object({
    action: z.literal('made_changes'),
    pages: z.array(z.object({ index, headline: z.string().max(400).optional(), body: z.string().max(1_000).optional() })).max(21),
    removeSubtitles: z.boolean().optional(),
  }),
  z.object({ action: z.literal('save_look'), name: z.string().max(60).optional() }),
])

/** The signed-in person and the piece's workspace, or the response that refuses them. */
async function personFor(id: string): Promise<{ userId: string; workspaceId: string; service: Awaited<ReturnType<typeof createServiceClient>> } | Response> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const service = await createServiceClient()
  const { data: piece } = await service.from('content_outputs').select('client_workspace_id').eq('id', id).maybeSingle()
  const workspaceId = (piece as { client_workspace_id?: string | null } | null)?.client_workspace_id
  if (!workspaceId) return NextResponse.json({ error: 'Content output not found' }, { status: 404 })
  // Workspace access (created_by OR staff), and never an external review-only user: this spends money.
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  return { userId: user.id, workspaceId, service }
}

/** The piece's request (its own, in this workspace), or the 404 that refuses it. */
async function requestFor(service: Awaited<ReturnType<typeof createServiceClient>>, id: string, workspaceId: string) {
  const { data: piece } = await service.from('content_outputs').select('content').eq('id', id).maybeSingle()
  const reelId = (piece as { content?: { styled_reel_id?: unknown } } | null)?.content?.styled_reel_id
  if (typeof reelId !== 'string') return NextResponse.json({ error: 'This is not a video plan.' }, { status: 404 })
  const { data: row } = await service.from('editorial_reels').select('client_workspace_id, status, chat_stage, error, styled').eq('id', reelId).maybeSingle()
  const reel = row as { client_workspace_id: string; status: string; chat_stage: string | null; error: string | null; styled: unknown } | null
  const request = reel ? readStyledRequest(reel.styled) : null
  if (!reel || !request || reel.client_workspace_id !== workspaceId || request.draftPieceId !== id) {
    return NextResponse.json({ error: 'This is not a video plan.' }, { status: 404 })
  }
  return { reel, request }
}

/** V11 — the look learned from a reference link: whether it is saved yet, and its suggested name. */
async function referenceFor(service: Awaited<ReturnType<typeof createServiceClient>>, workspaceId: string, request: StyledRequest) {
  if (!request.referenceUrl) return null
  if (!request.referenceStyleId) return { url: request.referenceUrl, note: request.referenceNote ?? null, saved: false, savable: false, name: null }
  const { data } = await service.from('brand_reel_styles').select('status, name').eq('client_workspace_id', workspaceId).eq('id', request.referenceStyleId).maybeSingle()
  const style = data as { status: string; name: string } | null
  return { url: request.referenceUrl, note: request.referenceNote ?? null, saved: style?.status === 'confirmed', savable: style?.status === 'ready', name: style?.name ?? null }
}

export async function GET(_req: Request, { params }: RouteParams) {
  const { id } = await params
  const who = await personFor(id)
  if (who instanceof Response) return who
  const { service, workspaceId } = who
  const found = await requestFor(service, id, workspaceId)
  if (found instanceof Response) return found
  const { reel, request } = found
  // The kept clips are in the private bucket: the card plays signed copies.
  const signed = await signAiVideoUrls(service, request.plan.pages.map((p) => p.clip?.storageUrl))
  return NextResponse.json({
    format: request.format,
    // A made video's row is ready while its stage still says making: the card then shows the video.
    stage: reel.status === 'failed' ? 'failed' : reel.status === 'ready' ? 'made' : reel.chat_stage,
    editable: reel.status === 'queued' && reel.chat_stage === 'plan_ready',
    error: reel.status === 'failed' ? reel.error : null,
    subtitles: request.subtitles,
    // ENG-1297 — slides cut from one video: the card counts slides, not stories.
    oneVideo: Boolean(request.moments),
    // ENG-1303 — the only source is the company's own post the operator pasted: flagged for a person.
    ownPostSource: Boolean(request.ownPostSource),
    hold: request.hold,
    dropped: request.plan.dropped,
    reference: await referenceFor(service, workspaceId, request),
    pages: request.plan.pages.map((p, i) => ({
      index: i,
      role: p.role,
      kind: p.kind,
      headline: p.headline,
      body: p.body,
      stat: p.stat ?? null,
      story: p.story ?? null,
      sources: p.sources.map((src) => ({ name: src.source_name || src.url, url: src.url, date: src.published_date ?? null })),
      clip: p.clip ? {
        account: p.clip.account,
        platform: p.clip.platform,
        postUrl: p.clip.postUrl,
        shows: p.clip.shows,
        sourceKind: p.clip.sourceKind,
        startSeconds: p.clip.window.startSeconds,
        endSeconds: p.clip.window.endSeconds,
        previewUrl: p.clip.storageUrl ? signed.get(p.clip.storageUrl) ?? null : null,
      } : null,
      moreClips: p.moreClips.length,
      useClipOfPage: p.useClipOfPage ?? null,
      alternates: p.alternates.map((a) => ({ postUrl: a.postUrl, account: a.account, platform: a.platform, caption: a.caption.slice(0, 160) })),
      clipNote: p.clipNote ?? null,
      // ENG-1279 — the checked photo the page will show (a public news photo), or why there is none.
      photo: p.photo ? { url: p.photo.url, shows: p.photo.shows, source: p.photo.sourceName || p.photo.sourceUrl, sourceUrl: p.photo.sourceUrl } : null,
      photoNote: p.photoNote ?? null,
      swapNote: p.swapNote ?? null,
      // ENG-1601 — what the research could not confirm or tie to the clip: for the person approving only.
      reviewNotes: pageReviewNotes(request, p),
      swapping: Boolean(p.swapTo),
      flags: { sensitive: p.flags.sensitive || Boolean(p.clip?.sensitive), fanUpload: p.flags.fanUpload || p.clip?.sourceKind === 'fan', promo: [p.clip, ...p.moreClips].some((c) => c?.promo), graphics: [p.clip, ...p.moreClips].some((c) => c?.graphics), offLimits: [p.clip, ...p.moreClips].find((c) => c?.offLimits)?.offLimits ?? null },
    })),
  })
}

export async function POST(req: Request, { params }: RouteParams) {
  const { id } = await params
  const body = bodySchema.safeParse(await req.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'That change could not be read.' }, { status: 400 })
  const who = await personFor(id)
  if (who instanceof Response) return who
  const { service, workspaceId, userId } = who
  // Never an external review-only user: every action here spends money or changes what is made.
  const external = await forbidIfExternal(service, userId)
  if (external) return external

  const edit = body.data
  if (edit.action === 'approve' && edit.checked !== true) {
    return NextResponse.json({ error: 'Tick "I\'ve checked this" before approving.' }, { status: 422 })
  }
  if (edit.action === 'save_look') {
    const found = await requestFor(service, id, workspaceId)
    if (found instanceof Response) return found
    const styleId = found.request.referenceStyleId
    if (!styleId) return NextResponse.json({ error: 'This video has no look from a reference to save.' }, { status: 404 })
    const { data } = await service.from('brand_reel_styles').select('name').eq('client_workspace_id', workspaceId).eq('id', styleId).maybeSingle()
    const saved = await saveChatReferenceKit(service, workspaceId, styleId, edit.name?.trim() || (data as { name?: string } | null)?.name || 'Look from a reference')
    if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: saved.status })
    return NextResponse.json({ ok: true, message: 'Saved to your video styles in Brand setup.' })
  }
  const dispatchMake = (reelId: string) => dispatchStyledVideo(reelId, 'make')
  const dispatchHunt = (reelId: string) => dispatchStyledVideo(reelId, 'hunt')
  const decided = edit.action === 'approve'
    ? await approveStyledPlan(service, { pieceId: id, workspaceId, actorUserId: userId, dispatchMake })
    : edit.action === 'reject'
      ? await rejectStyledPlan(service, { pieceId: id, workspaceId })
      : edit.action === 'edit_made_page' || edit.action === 'swap_made_clip' || edit.action === 'remove_subtitles' || edit.action === 'made_changes'
        ? await editMadeVideo(service, { pieceId: id, workspaceId, edit, dispatchMake, dispatchHunt })
        : await editStyledPlan(service, { pieceId: id, workspaceId, edit, dispatchHunt })
  if (!decided.ok) return NextResponse.json({ error: decided.error }, { status: decided.status })
  const started = edit.action === 'approve' || edit.action === 'swap_clip' || edit.action === 'edit_made_page' || edit.action === 'swap_made_clip' || edit.action === 'remove_subtitles' || edit.action === 'made_changes'
  return NextResponse.json({ ok: true, message: decided.message }, { status: started ? 202 : 200 })
}
