import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { uploadImageToStorage } from '@/lib/ai/image-storage'
import { STORAGE_BUCKET } from '@/lib/ai/ai-image-models'

// Mirrors POST /api/ai-avatars/upload-photo (intake + validation + maxDuration).
export const maxDuration = 60

// Client compresses to ~1.5MB JPEG; cap well below Vercel's 4.5MB body limit.
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024

/** True if the buffer starts with the JPEG magic bytes (FF D8 FF). */
function isJpeg(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
}

// POST /api/reels/upload-product — store a user-supplied product JPEG for b-roll animation.
// No credit charge and no consent gate (it's a product, not a face). The stored public URL
// is passed back as `product_image_url` on POST /api/reels and used as each b-roll keyframe.
export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let file: File | null
  try {
    const form = await req.formData()
    const value = form.get('image')
    file = value instanceof File ? value : null
  } catch {
    return NextResponse.json({ error: 'Invalid upload' }, { status: 400 })
  }
  if (!file) return NextResponse.json({ error: 'No image provided' }, { status: 400 })
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: 'Image is too large. Please choose a smaller image.' }, { status: 413 })
  }

  const buffer = Buffer.from(await file.arrayBuffer())
  // Magic-byte gate: only JPEG (the client re-encodes to JPEG). This also rejects
  // HEIC/PNG/etc. that slip past the client check.
  if (!isJpeg(buffer)) {
    return NextResponse.json({ error: 'Unsupported image. Please upload a JPEG photo.' }, { status: 400 })
  }

  const serviceClient = await createServiceClient()
  // Product images are not faces → the PUBLIC ai-generated-images bucket (the b-roll
  // clip provider fetches the keyframe by URL, so it must be publicly reachable).
  const path = `reel-products/${user.id}/${crypto.randomUUID()}.jpg`
  try {
    const url = await uploadImageToStorage(buffer, 'image/jpeg', path, serviceClient, STORAGE_BUCKET)
    return NextResponse.json({ url })
  } catch (err) {
    console.error('[reels] product image upload failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Could not save your product image' }, { status: 500 })
  }
}
