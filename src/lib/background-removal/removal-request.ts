import { NextResponse } from 'next/server'
import { isBackgroundRemovalQuality, isBackgroundRemovalSubject } from '@/lib/ai/fal-birefnet'
import { RemovalError, type RemovalChoice, type RemovalSourceInput } from '@/lib/background-removal/removal-service'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ParsedRemovalBody {
  source: RemovalSourceInput
  choice: RemovalChoice
  shownCents: number | null
  /** ENG-1984: the id the browser picked for this run, so a resent start replays it. */
  removalId: string | null
}

/** `{ kind, generationId | uploadUrl, subject?, quality?, shownCents?, removalId? }` from a request body, or null. */
export function parseRemovalBody(body: unknown): ParsedRemovalBody | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (b.kind !== 'image' && b.kind !== 'video') return null
  let source: RemovalSourceInput
  if (typeof b.generationId === 'string' && UUID.test(b.generationId)) source = { kind: b.kind, generationId: b.generationId }
  else if (typeof b.uploadUrl === 'string' && b.uploadUrl.length < 2048) source = { kind: b.kind, uploadUrl: b.uploadUrl }
  else return null
  const subject = b.subject ?? 'product'
  const quality = b.quality ?? 'standard'
  if (!isBackgroundRemovalSubject(subject) || !isBackgroundRemovalQuality(quality)) return null
  const shownCents = typeof b.shownCents === 'number' && Number.isInteger(b.shownCents) && b.shownCents > 0 ? b.shownCents : null
  const removalId = typeof b.removalId === 'string' && UUID.test(b.removalId) ? b.removalId.toLowerCase() : null
  return { source, choice: { subject, quality }, shownCents, removalId }
}

export function removalErrorResponse(error: unknown, tag: string): NextResponse {
  if (error instanceof RemovalError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
  }
  console.error(`[background-removal] ${tag} failed:`, error)
  return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 })
}
