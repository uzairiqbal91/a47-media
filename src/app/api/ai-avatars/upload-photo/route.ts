import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { isAvatarStudioEnabled } from '@/lib/ai/ai-avatar-models'

export const maxDuration = 60

// Client compresses to ~1.5MB JPEG; cap well below Vercel's 4.5MB body limit.
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024

/** True if the buffer starts with the JPEG magic bytes (FF D8 FF). */
function isJpeg(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
}

// POST /api/ai-avatars/upload-photo — store a user-supplied JPEG portrait.
// No credit charge here; the render (POST /api/ai-avatars) is what bills.
export async function POST(req: NextRequest) {
  if (!isAvatarStudioEnabled()) {
    return NextResponse.json({ error: 'AI Avatars is temporarily unavailable' }, { status: 503 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let file: File | null
  try {
    const form = await req.formData()
    const value = form.get('photo')
    file = value instanceof File ? value : null
  } catch {
    return NextResponse.json({ error: 'Invalid upload' }, { status: 400 })
  }
  if (!file) return NextResponse.json({ error: 'No photo provided' }, { status: 400 })
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: 'Photo is too large. Please choose a smaller image.' }, { status: 413 })
  }

  const buffer = Buffer.from(await file.arrayBuffer())
  // Magic-byte gate: only JPEG (the client always re-encodes to JPEG). This
  // also rejects HEIC/PNG/etc. that slip past the client check.
  if (!isJpeg(buffer)) {
    return NextResponse.json({ error: 'Unsupported image. Please upload a JPEG or PNG photo.' }, { status: 400 })
  }

  const serviceClient = await createServiceClient()
  // Real-face photos go to the PRIVATE ai_avatar_uploads bucket (never the public one).
  const path = `${user.id}/${Date.now()}.jpg`
  const { error: upErr } = await serviceClient.storage
    .from('ai_avatar_uploads')
    .upload(path, buffer, { contentType: 'image/jpeg', upsert: false })
  if (upErr) {
    console.error('[ai-avatars] photo upload failed:', upErr.message)
    return NextResponse.json({ error: 'Could not save your photo' }, { status: 500 })
  }

  // Client gets a short-lived signed URL for the preview only; the render path resolves
  // the photo server-side by uploadPath via the service role (no public URL is ever issued).
  const { data: signed, error: signErr } = await serviceClient.storage
    .from('ai_avatar_uploads')
    .createSignedUrl(path, 60 * 60) // 1 hour — long enough to review + submit
  if (signErr || !signed?.signedUrl) {
    console.error('[ai-avatars] signed url failed:', signErr?.message)
    return NextResponse.json({ error: 'Could not save your photo' }, { status: 500 })
  }
  return NextResponse.json({ uploadPath: path, previewUrl: signed.signedUrl })
}
