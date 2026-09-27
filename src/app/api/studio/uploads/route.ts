import { NextRequest, NextResponse } from 'next/server'
import { requireStudioStaff } from '@/lib/studio/auth'
import { ClipRefused } from '@/lib/studio/clips'
import { saveUploadedReference, signPaths } from '@/lib/studio/storage'
import { assetView } from '@/lib/studio/views'

export const maxDuration = 60

/** A reference picture from the composer. Bytes are sniffed by sharp; the file name is ignored. */
export async function POST(req: NextRequest) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return NextResponse.json({ error: 'Send the picture as a file upload.' }, { status: 400 })
  }
  const file = form.get('file')
  if (!(file instanceof File)) return NextResponse.json({ error: 'No picture attached.' }, { status: 400 })

  try {
    const bytes = Buffer.from(await file.arrayBuffer())
    const saved = await saveUploadedReference(actor.service, { userId: actor.user.id, bytes })
    const { data: row, error: insertError } = await actor.service
      .from('studio_assets')
      .insert({
        created_by: actor.user.id,
        kind: 'image',
        source: 'upload',
        storage_path: saved.storagePath,
        thumbnail_path: saved.thumbnailPath,
        mime_type: saved.mimeType,
        width: saved.width,
        height: saved.height,
        bytes: saved.bytes,
      })
      .select('*')
      .single()
    if (insertError || !row) throw new Error(insertError?.message ?? 'insert failed')
    const signed = await signPaths(actor.service, [row.storage_path, ...(row.thumbnail_path ? [row.thumbnail_path] : [])])
    return NextResponse.json({ asset: assetView(row, signed) }, { status: 201 })
  } catch (err) {
    // The picture's own faults (too big, not a picture) in the person's words; anything else is ours.
    if (err instanceof ClipRefused) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[studio] upload failed', err)
    return NextResponse.json({ error: 'Could not save that picture.' }, { status: 500 })
  }
}
