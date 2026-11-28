import { randomUUID } from 'node:crypto'

import { after, NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import {
  applyCarouselSlideChange,
  CarouselSlideChangeRefusal,
  checkUploadedSlidePhoto,
  prepareCarouselSlideChange,
  removeCarouselSlides,
  type SlideFix,
} from '@/lib/content/change-carousel-slides'
import { MAX_CHANGED_SLIDES, positionAfterRemoval } from '@/lib/content/carousel-slide-change'
import { SLIDE_FIX_RESULT_KEY, slideFixMessageForPerson as forPerson, type SlideFixResult } from '@/lib/content/slide-fix-state'
import { updateCarouselRenderVariantMetadataIf } from '@/lib/content/carousel-render-variants'
import { DECK_STILL_NAME, deckStillChoices, slidesShowingStill } from '@/lib/content/source-video-stills'
import { slideRunnerUp, slidesShowingPhoto } from '@/lib/content/carousel-slide-photo-request'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'

/**
 * POST /api/content-feed/[id]/fix-slides — ENG-1849, the "Fix slides" panel of a painted carousel.
 *
 * Several slides (at most MAX_CHANGED_SLIDES) in ONE repaint, each with new words, a new picture, or
 * both; every other slide stays exactly as it was. The same engine as chat's `change_carousel_slides`:
 * every check (the deck's word counts, figures, the client's lessons) runs here, before anything is
 * painted, so a refusal is definite and nothing was spent. The paint then runs after the response
 * (a few minutes); the render's own hold says "painting" to the panel, and the outcome is written on
 * the render the change started from (`slide_fix_result`), where the panel reads a refusal.
 *
 * Not charged to the client, like a chat redo.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

type Params = { params: Promise<{ id: string }> }

const fixSchema = z.object({
  slide: z.number().int().min(1).max(20),
  headline: z.string().max(400).optional(),
  body: z.string().max(1200).optional(),
  newPicture: z.boolean().optional(),
  /** ENG-1936 step 6 — another still of the deck's video for this slide (`still-<seconds>.jpg`, from GET …/video-stills). */
  still: z.string().regex(DECK_STILL_NAME).optional(),
  /** ENG-2038 — what the new picture should show (keywords or a note): web search, then Pexels, then AI. */
  pictureNote: z.string().max(300).optional(),
  /** ENG-2038 — the reviewer's own photo, uploaded to this workspace (`bucket/path`): placed with no checks. */
  upload: z.string().min(3).max(500).optional(),
  /** ENG-2040 — remove this slide (free, no repaint; the cover stays, at least two slides are left). */
  remove: z.boolean().optional(),
  /**
   * ENG-2447 — one of the photos the selected render kept as this slide's runners-up (`photo_desk.runner_ups`, by its
   * candidate id): placed as is, with no new search. Never a URL from the request.
   */
  swapTo: z.string().min(1).max(200).optional(),
})
const bodySchema = z.object({ fixes: z.array(fixSchema).min(1).max(20) })

/** Leaves the finishing writes their time inside the function's limit. */
const FINISH_RESERVE_MS = 15_000


export async function POST(request: NextRequest, { params }: Params) {
  const startedAt = Date.now()
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: `Fix between 1 and ${MAX_CHANGED_SLIDES} slides at a time.` }, { status: 400 })
  }
  // ENG-2040 — a removed slide is not painted, so it does not count toward the round's slides.
  const removals = Array.from(new Set(parsed.data.fixes.filter((fix) => fix.remove === true).map((fix) => fix.slide))).sort((a, b) => a - b)
  const repaintAsks = parsed.data.fixes.filter((fix) => fix.remove !== true && !removals.includes(fix.slide))
  if (repaintAsks.length > MAX_CHANGED_SLIDES) {
    return NextResponse.json({ error: `Fix between 1 and ${MAX_CHANGED_SLIDES} slides at a time.` }, { status: 400 })
  }

  const service = await createServiceClient()
  const { data: piece } = await service.from('content_outputs').select('id, client_workspace_id, run_id, sources').eq('id', id).maybeSingle()
  const workspaceId = (piece as { client_workspace_id?: string | null } | null)?.client_workspace_id
  if (!piece || !workspaceId) return NextResponse.json({ error: 'Carousel not found' }, { status: 404 })
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const denial = await assertCanGenerate(service, user.id)
  if (denial) return denial

  // ENG-2040 — removals first (no paint, a new version at once); the other fixes are then read in the
  // shorter deck. A refusal here changes nothing.
  let removed: number[] = []
  if (removals.length > 0) {
    const outcome = await removeCarouselSlides(service, {
      workspaceId,
      contentOutputId: id,
      positions: removals,
      actorUserId: user.id,
      owner: `remove-slides:${randomUUID()}`,
      // The repaint that follows reads the lessons again itself.
      refreshLessons: repaintAsks.length === 0,
    })
    if (outcome.status === 'refused') return NextResponse.json({ error: outcome.message, code: 'refused' }, { status: 422 })
    removed = removals
    if (repaintAsks.length === 0) return NextResponse.json({ removed, slideCount: outcome.slideCount }, { status: 200 })
  }
  // ENG-2040 (review) — once a slide is removed, every answer says so: the panel renumbers its drafts
  // by it, so a retry never removes or paints a different slide.
  const reply = (payload: Record<string, unknown>, init: ResponseInit) => NextResponse.json({ ...payload, ...(removed.length > 0 ? { removed } : {}) }, init)
  const finishRound = async (): Promise<NextResponse> => {
  const asks = repaintAsks.map((fix) => ({ ...fix, slide: positionAfterRemoval(fix.slide, removed) ?? fix.slide }))
  const removedNote = removed.length > 0 ? `Slide ${removed.join(', ')} ${removed.length === 1 ? 'was' : 'were'} removed. ` : ''

  // ENG-1936 step 6 — a chosen still is read from THIS piece's own stored stills only (never a URL from
  // the request), and signed here.
  const chosenStills = new Map<string, Extract<NonNullable<SlideFix['photo']>, { kind: 'keep_photo' }>>()
  const stillAsks = asks.flatMap((fix) => (fix.still ? [{ slide: fix.slide, still: fix.still }] : []))
  if (new Set(stillAsks.map((ask) => ask.still)).size < stillAsks.length) {
    return reply({ error: 'The same still was chosen for two slides. A still goes on one slide only: choose a different one.', code: 'refused' }, { status: 422 })
  }
  // A still a slide that is NOT being fixed already shows would be refused as a duplicate by the paint.
  const swapAsks = asks.filter((fix) => fix.swapTo && !fix.still && !fix.upload)
  const selected = stillAsks.length > 0 || swapAsks.length > 0
    ? (await service.from('content_render_variants').select('render_metadata').eq('content_output_id', id).eq('is_selected', true).maybeSingle()).data as { render_metadata?: unknown } | null
    : null
  const fixedSlides = new Set(asks.map((fix) => fix.slide))
  for (const name of new Set(stillAsks.map((ask) => ask.still))) {
    const runId = (piece as { run_id?: string | null }).run_id
    const [found] = runId ? await deckStillChoices({ serviceClient: service, runId, sources: (piece as { sources?: unknown }).sources, only: name }) : []
    if (!found) return reply({ error: 'That still is no longer stored for this carousel. Close the panel, open it again and choose another.' }, { status: 422 })
    const elsewhere = slidesShowingStill(selected?.render_metadata, found).filter((position) => !fixedSlides.has(position))
    if (elsewhere.length > 0) {
      return reply({ error: `That still is already on slide ${elsewhere[0]}. A still goes on one slide only: choose a different one.`, code: 'refused' }, { status: 422 })
    }
    chosenStills.set(name, { kind: 'keep_photo', imageUrl: found.imageUrl, sourceUrl: found.sourceUrl, credit: found.credit })
  }
  // ENG-2447 — a swap is read from the selected render's own record of the slide's runners-up only.
  const swaps = new Map<number, Extract<NonNullable<SlideFix['photo']>, { kind: 'keep_photo' }>>()
  for (const fix of swapAsks) {
    const runnerUp = slideRunnerUp(selected?.render_metadata, fix.slide, fix.swapTo!)
    if (!runnerUp) return reply({ error: `Slide ${fix.slide}: that photo is no longer offered for this slide. Close the panel, open it again and choose another.`, code: 'refused' }, { status: 422 })
    // Review of #2887 — a photo goes on one slide only: never one another slide shows, nor one swap twice in a round.
    const elsewhere = slidesShowingPhoto(selected?.render_metadata, runnerUp).filter((position) => !fixedSlides.has(position))
    if (elsewhere.length > 0) return reply({ error: `That photo is already on slide ${elsewhere[0]}. A photo goes on one slide only: choose another.`, code: 'refused' }, { status: 422 })
    if ([...swaps.values()].some((other) => other.imageUrl === runnerUp.imageUrl || other.sourceUrl === runnerUp.sourceUrl)) {
      return reply({ error: 'The same photo was chosen for two slides. A photo goes on one slide only: choose a different one.', code: 'refused' }, { status: 422 })
    }
    swaps.set(fix.slide, runnerUp)
  }
  // A field left empty is not sent (as chat's `new_copy`): an empty headline painted the old one into
  // its place (staging, 21 Oct). A slide's words can be changed, not removed.
  // ENG-2038 — the reviewer's own uploaded photo: only that it is this workspace's image is checked.
  const uploads = new Map<number, string>()
  for (const fix of asks) {
    if (!fix.upload || fix.still) continue
    try {
      uploads.set(fix.slide, await checkUploadedSlidePhoto(service, fix.upload, workspaceId))
    } catch (error) {
      if (error instanceof CarouselSlideChangeRefusal) return reply({ error: `${removedNote}Slide ${fix.slide}: ${error.message}`, code: 'refused' }, { status: 422 })
      throw error
    }
  }
  const fixes: SlideFix[] = asks.map((fix) => {
    const headline = fix.headline?.trim()
    const body = fix.body?.trim()
    const note = fix.pictureNote?.trim()
    const uploaded = uploads.get(fix.slide)
    return {
      position: fix.slide,
      ...(headline || body ? { words: { ...(headline ? { headline } : {}), ...(body ? { body } : {}) } } : {}),
      ...(fix.still
        ? { photo: chosenStills.get(fix.still)! }
        : swaps.get(fix.slide)
          ? { photo: swaps.get(fix.slide)! }
        : uploaded
          ? { photo: { kind: 'operator_photo' as const, ref: uploaded } }
          : fix.newPicture || note ? { newPicture: true, ...(note ? { pictureNote: note } : {}) } : {}),
    }
  })
  // The reviewer's own words: an exact-copy deck takes them as written, and a figure they typed is theirs.
  const operatorWords = asks.flatMap((fix) => [fix.headline, fix.body]).filter((text): text is string => Boolean(text?.trim())).join('\n')
  const deadlineAt = startedAt + maxDuration * 1_000 - FINISH_RESERVE_MS
  const owner = `fix-slides:${randomUUID()}`

  let target
  try {
    target = await prepareCarouselSlideChange(service, {
      workspaceId,
      owner,
      contentOutputId: id,
      action: 'redo',
      slideFixes: fixes,
      ...(operatorWords ? { operatorWords } : {}),
      deadlineAt,
    })
  } catch (error) {
    if (error instanceof CarouselSlideChangeRefusal) {
      return reply({ error: `${removedNote}${forPerson(error.message)}`, code: 'refused' }, { status: 422 })
    }
    throw error
  }

  const sourceVariantId = target.sourceVariantId
  after(async () => {
    let result: SlideFixResult
    try {
      const outcome = await applyCarouselSlideChange(service, target, { actorUserId: user.id, deadlineAt })
      const at = new Date().toISOString()
      result = outcome.status === 'rendered'
        ? { status: 'made', round: owner, slides: target.positions, variantId: outcome.variantId, at }
        : { status: 'failed', round: owner, slides: target.positions, message: forPerson(outcome.note), at }
    } catch (error) {
      console.error('[fix-slides] the repaint failed:', error)
      result = { status: 'failed', round: owner, slides: target.positions, message: 'The slides could not be painted again. The carousel is as it was.', at: new Date().toISOString() }
    }
    // Written on the render the change started from: the one still selected when it failed.
    await updateCarouselRenderVariantMetadataIf({
      client: service,
      variantId: sourceVariantId,
      buildPatch: () => ({ [SLIDE_FIX_RESULT_KEY]: result }),
    }).catch((error) => console.error('[fix-slides] could not record the result:', error))
  })

  return reply({ painting: true, round: owner, slides: target.positions, fromVariant: sourceVariantId }, { status: 202 })
  }
  try {
    return await finishRound()
  } catch (error) {
    if (removed.length === 0) throw error
    console.error('[fix-slides] the round failed after its slides were removed:', error)
    return reply({ error: `Slide ${removed.join(', ')} ${removed.length === 1 ? 'was' : 'were'} removed. The other fixes could not be sent; nothing else was changed. Send them again.` }, { status: 500 })
  }
}
