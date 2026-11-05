import { randomUUID } from 'node:crypto'

import { after, NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import {
  applyCarouselSlideChange,
  CarouselSlideChangeRefusal,
  prepareCarouselSlideChange,
  type SlideFix,
} from '@/lib/content/change-carousel-slides'
import { MAX_CHANGED_SLIDES } from '@/lib/content/carousel-slide-change'
import { SLIDE_FIX_RESULT_KEY, slideFixMessageForPerson as forPerson, type SlideFixResult } from '@/lib/content/slide-fix-state'
import { updateCarouselRenderVariantMetadataIf } from '@/lib/content/carousel-render-variants'
import { DECK_STILL_NAME, deckStillChoices, slidesShowingStill } from '@/lib/content/source-video-stills'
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
})
const bodySchema = z.object({ fixes: z.array(fixSchema).min(1).max(MAX_CHANGED_SLIDES) })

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

  const service = await createServiceClient()
  const { data: piece } = await service.from('content_outputs').select('id, client_workspace_id, run_id, sources').eq('id', id).maybeSingle()
  const workspaceId = (piece as { client_workspace_id?: string | null } | null)?.client_workspace_id
  if (!piece || !workspaceId) return NextResponse.json({ error: 'Carousel not found' }, { status: 404 })
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const denial = await assertCanGenerate(service, user.id)
  if (denial) return denial

  // ENG-1936 step 6 — a chosen still is read from THIS piece's own stored stills only (never a URL from
  // the request), and signed here.
  const chosenStills = new Map<string, Extract<NonNullable<SlideFix['photo']>, { kind: 'keep_photo' }>>()
  const stillAsks = parsed.data.fixes.flatMap((fix) => (fix.still ? [{ slide: fix.slide, still: fix.still }] : []))
  if (new Set(stillAsks.map((ask) => ask.still)).size < stillAsks.length) {
    return NextResponse.json({ error: 'The same still was chosen for two slides. A still goes on one slide only: choose a different one.', code: 'refused' }, { status: 422 })
  }
  // A still a slide that is NOT being fixed already shows would be refused as a duplicate by the paint.
  const selected = stillAsks.length > 0
    ? (await service.from('content_render_variants').select('render_metadata').eq('content_output_id', id).eq('is_selected', true).maybeSingle()).data as { render_metadata?: unknown } | null
    : null
  const fixedSlides = new Set(parsed.data.fixes.map((fix) => fix.slide))
  for (const name of new Set(stillAsks.map((ask) => ask.still))) {
    const runId = (piece as { run_id?: string | null }).run_id
    const [found] = runId ? await deckStillChoices({ serviceClient: service, runId, sources: (piece as { sources?: unknown }).sources, only: name }) : []
    if (!found) return NextResponse.json({ error: 'That still is no longer stored for this carousel. Close the panel, open it again and choose another.' }, { status: 422 })
    const elsewhere = slidesShowingStill(selected?.render_metadata, found).filter((position) => !fixedSlides.has(position))
    if (elsewhere.length > 0) {
      return NextResponse.json({ error: `That still is already on slide ${elsewhere[0]}. A still goes on one slide only: choose a different one.`, code: 'refused' }, { status: 422 })
    }
    chosenStills.set(name, { kind: 'keep_photo', imageUrl: found.imageUrl, sourceUrl: found.sourceUrl, credit: found.credit })
  }
  // A field left empty is not sent (as chat's `new_copy`): an empty headline painted the old one into
  // its place (staging, 21 Oct). A slide's words can be changed, not removed.
  const fixes: SlideFix[] = parsed.data.fixes.map((fix) => {
    const headline = fix.headline?.trim()
    const body = fix.body?.trim()
    return {
      position: fix.slide,
      ...(headline || body ? { words: { ...(headline ? { headline } : {}), ...(body ? { body } : {}) } } : {}),
      ...(fix.still ? { photo: chosenStills.get(fix.still)! } : fix.newPicture ? { newPicture: true } : {}),
    }
  })
  // The reviewer's own words: an exact-copy deck takes them as written, and a figure they typed is theirs.
  const operatorWords = parsed.data.fixes.flatMap((fix) => [fix.headline, fix.body]).filter((text): text is string => Boolean(text?.trim())).join('\n')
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
      return NextResponse.json({ error: forPerson(error.message), code: 'refused' }, { status: 422 })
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

  return NextResponse.json({ painting: true, round: owner, slides: target.positions }, { status: 202 })
}
