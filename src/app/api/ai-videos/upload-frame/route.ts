import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

const BUCKET = 'ai_videos'
const MAX_FILE_SIZE = 4 * 1024 * 1024   // 4MB — matches Vercel body limit
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const EXT_MAP: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

// Validate file content via magic bytes — prevents MIME spoofing on public bucket
function detectImageType(buf: Uint8Array): string | null {
  if (buf.length < 12) return null
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg'
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png'
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'image/webp'
  return null
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const formData = await request.formData()
    const file = formData.get('file') as File | null
    if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 })

    if (!ALLOWED_TYPES.includes(file.type)) {
      const isHeic = file.name?.toLowerCase().endsWith('.heic') || file.name?.toLowerCase().endsWith('.heif')
      const message = isHeic
        ? 'HEIC files are not supported. On iPhone, go to Settings > Camera > Formats > Most Compatible, or share as JPEG.'
        : 'File must be JPEG, PNG, or WebP.'
      return NextResponse.json({ error: message }, { status: 400 })
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: 'File must be under 4 MB' }, { status: 400 })
    }

    const arrayBuffer = await file.arrayBuffer()
    const uint8Array = new Uint8Array(arrayBuffer)

    // Validate actual file content matches claimed type (prevents stored XSS via MIME spoofing)
    const detectedType = detectImageType(uint8Array)
    if (!detectedType) {
      return NextResponse.json({ error: 'File content does not match a supported image format' }, { status: 400 })
    }

    const serviceClient = await createServiceClient()
    const ext = EXT_MAP[detectedType] || 'jpg'
    // Full UUID as first segment satisfies storage RLS policy: (foldername(name))[1] = auth.uid()
    const fileName = `${user.id}/uploads/${Date.now()}.${ext}`

    const { error: uploadError } = await serviceClient.storage
      .from(BUCKET)
      .upload(fileName, uint8Array, { contentType: detectedType, upsert: false })

    if (uploadError) {
      console.error('[Upload Frame] Supabase upload failed:', uploadError.message)
      return NextResponse.json({ error: 'Failed to upload image' }, { status: 500 })
    }

    const { data: publicUrlData } = serviceClient.storage.from(BUCKET).getPublicUrl(fileName)

    return NextResponse.json({ url: publicUrlData.publicUrl })
  } catch (error) {
    console.error('[Upload Frame] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
