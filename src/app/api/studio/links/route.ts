import { NextRequest, NextResponse } from 'next/server'
import { requireStudioStaff } from '@/lib/studio/auth'
import { readLink, saveLinkPicture } from '@/lib/studio/link-reader'
import { signPaths } from '@/lib/studio/storage'
import { assetView } from '@/lib/studio/views'

/** Amazon goes through an Apify run that can take up to two minutes. */
export const maxDuration = 300

/**
 * Read one link from a Studio prompt (ENG-829): return its picture as a reference asset carrying
 * what the page said about the item, or a plain reason it could not be read. Never a fallback.
 */
export async function POST(req: NextRequest) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error

  let body: { url?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }
  const url = typeof body.url === 'string' ? body.url.trim() : ''
  if (!url || url.length > 2000) return NextResponse.json({ error: 'Send one link.' }, { status: 400 })

  // ENG-843 — the Apify runs a link read starts go on the cost ledger. Studio has no client
  // workspace; the staff member is the actor.
  const read = await readLink(url, { service: actor.service, workspaceId: null, actorUserId: actor.user.id })
  if (!read.ok) return NextResponse.json({ error: read.message, reason: read.reason }, { status: 422 })

  try {
    const saved = await saveLinkPicture(actor.service, actor.user.id, read)
    if (!saved.ok) return NextResponse.json({ error: saved.message, reason: 'no_image' }, { status: 422 })
    const signed = await signPaths(actor.service, [saved.row.storage_path, ...(saved.row.thumbnail_path ? [saved.row.thumbnail_path] : [])])
    return NextResponse.json({ asset: assetView(saved.row, signed), facts: read.facts }, { status: 201 })
  } catch (err) {
    console.error('[studio] link picture save failed', { url, error: err instanceof Error ? err.message : err })
    return NextResponse.json({ error: 'Studio read the link but could not save its picture. Try again in a moment.' }, { status: 500 })
  }
}
