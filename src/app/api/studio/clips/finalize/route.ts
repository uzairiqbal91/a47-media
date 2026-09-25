/**
 * ENG-831 — the second half of a clip upload: prove the uploaded bytes are a video or sound clip,
 * convert it to what Higgsfield takes (MP4 or WAV), measure it, and keep it as a reference asset.
 *
 * Safe to repeat: the saved clip keeps the upload's id and its path is unique, so a finalize whose
 * answer was lost, or two at once, end in one asset. The upload itself is removed only once that
 * asset exists (or the clip was refused), so a failure of ours can be retried without uploading again.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireStudioStaff } from '@/lib/studio/auth'
import { ClipRefused, parseIncomingClipPath } from '@/lib/studio/clips'
import { removeIncomingClip, saveUploadedClip, signPaths } from '@/lib/studio/storage'
import { assetView } from '@/lib/studio/views'

// Converting a 30 s phone clip is well inside this; each step's own limit keeps it so.
export const maxDuration = 300

export async function POST(req: NextRequest) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error

  const body = (await req.json().catch(() => null)) as { path?: unknown } | null
  const incoming = parseIncomingClipPath(body?.path, actor.user.id)
  if (!incoming) return NextResponse.json({ error: 'That upload could not be matched to you. Add the clip again.' }, { status: 400 })

  const answer = async (row: Parameters<typeof assetView>[0], status: 200 | 201) => {
    await removeIncomingClip(actor.service, incoming.path)
    const signed = await signPaths(actor.service, [row.storage_path, ...(row.thumbnail_path ? [row.thumbnail_path] : [])])
    return NextResponse.json({ asset: assetView(row, signed) }, { status })
  }
  const savedPaths = [`uploads/${actor.user.id}/${incoming.id}.mp4`, `uploads/${actor.user.id}/${incoming.id}.wav`]
  const findSaved = () =>
    actor.service.from('studio_assets').select('*').eq('created_by', actor.user.id).eq('source', 'upload').in('storage_path', savedPaths).maybeSingle()

  const { data: existing, error: lookupError } = await findSaved()
  if (lookupError) return NextResponse.json({ error: 'Studio couldn’t check that clip just now. Try again in a moment.' }, { status: 502 })
  if (existing) return answer(existing, 200)

  try {
    const saved = await saveUploadedClip(actor.service, { userId: actor.user.id, incomingPath: incoming.path, id: incoming.id })
    const { data: row, error: insertError } = await actor.service
      .from('studio_assets')
      .insert({
        created_by: actor.user.id,
        kind: saved.kind,
        source: 'upload',
        storage_path: saved.storagePath,
        thumbnail_path: saved.thumbnailPath,
        mime_type: saved.mimeType,
        width: saved.width,
        height: saved.height,
        duration_seconds: saved.durationSeconds,
        bytes: saved.bytes,
      })
      .select('*')
      .single()
    if (insertError?.code === '23505') {
      // The same upload finalized twice at once: the first one's asset is the answer.
      const { data: first } = await findSaved()
      if (first) return answer(first, 200)
    }
    if (insertError || !row) throw new Error(insertError?.message ?? 'insert failed')
    return answer(row, 201)
  } catch (err) {
    if (err instanceof ClipRefused) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[studio] clip finalize failed', err)
    return NextResponse.json({ error: 'Studio couldn’t save that clip just now. Try again in a moment.' }, { status: 500 })
  }
}
