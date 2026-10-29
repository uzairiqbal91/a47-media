/**
 * ENG-1783 — the second half of adding a showcase piece: convert the upload (media.ts), save the
 * piece with its title, description and kind of work, and put it on the page at the end of the wall.
 *
 * Safe to repeat: the piece keeps the upload's id, so a finalize whose answer was lost, or two at
 * once, end in one piece. The upload is removed only once the piece exists (or was refused), so a
 * failure of ours can be retried without uploading again.
 */

import { revalidatePath } from 'next/cache'
import { NextRequest, NextResponse } from 'next/server'
import { parseIncomingPiecePath, PieceRefused, processIncomingPiece, removeIncomingPiece } from '@/lib/portfolio/media'
import { PORTFOLIO_LIMITS, slugify } from '@/lib/portfolio/pieces'
import { requireStudioStaff } from '@/lib/studio/auth'
import { isUniqueViolation } from '@/lib/supabase/pg-errors'

// A five-minute 1080p film converts well inside this.
export const maxDuration = 800

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

export async function POST(req: NextRequest) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error

  const body = (await req.json().catch(() => null)) as { path?: unknown; title?: unknown; description?: unknown; workType?: unknown } | null
  const incoming = parseIncomingPiecePath(body?.path, actor.user.id)
  if (!incoming) return NextResponse.json({ error: 'That upload could not be matched to you. Add the file again.' }, { status: 400 })
  const title = text(body?.title, PORTFOLIO_LIMITS.title)
  if (!title) return NextResponse.json({ error: 'Give the piece a title.' }, { status: 400 })
  const description = text(body?.description, PORTFOLIO_LIMITS.description)
  const workType = text(body?.workType, PORTFOLIO_LIMITS.workType)
  const service = actor.service

  const findSaved = () => service.from('portfolio_pieces').select('id').eq('id', incoming.id).maybeSingle()
  const done = async (status: 200 | 201) => {
    await removeIncomingPiece(service, incoming.path)
    revalidatePath('/showcase')
    return NextResponse.json({ id: incoming.id }, { status })
  }

  const { data: existing, error: lookupError } = await findSaved()
  if (lookupError) return NextResponse.json({ error: 'The showcase couldn’t check that upload just now. Try again.' }, { status: 502 })
  if (existing) return done(200)

  try {
    const piece = await processIncomingPiece(service, { id: incoming.id, incomingPath: incoming.path, kind: incoming.kind })
    const { count } = await service.from('portfolio_pieces').select('id', { count: 'exact', head: true })
    const row = {
      id: incoming.id,
      title,
      description,
      work_type: workType,
      kind: piece.kind,
      media_path: piece.mediaPath,
      loop_path: piece.loopPath,
      poster_path: piece.posterPath,
      width: piece.width,
      height: piece.height,
      duration_seconds: piece.durationSeconds,
      position: count ?? 0,
      created_by: actor.user.id,
    }
    // A taken name gets the upload's first characters, so two pieces called "Launch" both get a link.
    let { error: insertError } = await service.from('portfolio_pieces').insert({ ...row, slug: slugify(title) })
    if (isUniqueViolation(insertError)) {
      if ((await findSaved()).data) return done(200)
      ;({ error: insertError } = await service.from('portfolio_pieces').insert({ ...row, slug: `${slugify(title)}-${incoming.id.slice(0, 6)}` }))
    }
    if (insertError) {
      if (isUniqueViolation(insertError) && (await findSaved()).data) return done(200)
      throw new Error(insertError.message)
    }
    return done(201)
  } catch (err) {
    // A finalize that already won took the upload away mid-read: its piece is the answer.
    if ((await findSaved()).data) return done(200)
    if (err instanceof PieceRefused) {
      await removeIncomingPiece(service, incoming.path)
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    console.error('[portfolio] finalize failed', err)
    return NextResponse.json({ error: 'The showcase couldn’t save that piece just now. Try again in a moment.' }, { status: 500 })
  }
}
