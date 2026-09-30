import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { SLUG_REGEX } from '@/lib/validation/presenter-voice'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const maxDuration = 30
export const dynamic = 'force-dynamic'

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const ALLOWED_EXTS = ['jpg', 'jpeg', 'png', 'webp']
const MAX_SIZE = 4 * 1024 * 1024 // 4MB (Vercel API route limit is 4.5MB; margin for FormData overhead)

export async function POST(req: NextRequest) {
  try {
    // 1. Auth check
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const externalDenial = await forbidExternalUser(user.id)
    if (externalDenial) return externalDenial

    // 2. Parse FormData — type-narrow each field
    const formData = await req.formData()
    const name = formData.get('name')
    const slug = formData.get('slug')
    const gender = formData.get('gender')
    const portrait = formData.get('portrait')

    if (typeof name !== 'string' || !name.trim()) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 })
    }
    if (typeof slug !== 'string') {
      return NextResponse.json({ error: 'Slug is required' }, { status: 400 })
    }
    if (gender !== 'male' && gender !== 'female') {
      return NextResponse.json({ error: 'Gender must be "male" or "female"' }, { status: 400 })
    }
    if (!(portrait instanceof File)) {
      return NextResponse.json({ error: 'Portrait photo is required' }, { status: 400 })
    }

    // 3. Validate slug format
    if (!SLUG_REGEX.test(slug)) {
      return NextResponse.json({ error: 'Slug must be 2-30 characters, lowercase letters, numbers, and hyphens only' }, { status: 400 })
    }

    // 4. Validate file: type + extension + size
    const ext = portrait.name.split('.').pop()?.toLowerCase() || ''
    if (!ALLOWED_TYPES.includes(portrait.type) || !ALLOWED_EXTS.includes(ext)) {
      return NextResponse.json({ error: 'Portrait must be JPG, PNG, or WebP' }, { status: 400 })
    }
    if (portrait.size > MAX_SIZE) {
      return NextResponse.json({ error: 'Portrait must be under 4MB' }, { status: 400 })
    }

    // 5. Check slug uniqueness via service client (global, not RLS-filtered)
    const serviceClient = await createServiceClient()
    const { count } = await serviceClient
      .from('presenters')
      .select('id', { count: 'exact', head: true })
      .eq('slug', slug)
    if (count && count > 0) {
      return NextResponse.json({ error: 'This slug is already taken' }, { status: 409 })
    }

    // 6. Upload portrait to BOTH buckets (parallel + compensating cleanup)
    const buffer = new Uint8Array(await portrait.arrayBuffer())
    const storagePath = `presenters/${slug}/portrait.${ext}`

    const [r1, r2] = await Promise.all([
      serviceClient.storage.from('video_gen_A47').upload(storagePath, buffer, { contentType: portrait.type, upsert: true }),
      serviceClient.storage.from('A47').upload(storagePath, buffer, { contentType: portrait.type, upsert: true }),
    ])

    if (r1.error || r2.error) {
      // Compensate: clean up whichever succeeded
      if (!r1.error) await serviceClient.storage.from('video_gen_A47').remove([storagePath])
      if (!r2.error) await serviceClient.storage.from('A47').remove([storagePath])
      console.error('[presenters] Upload error:', r1.error || r2.error)
      return NextResponse.json({ error: 'Failed to upload portrait' }, { status: 500 })
    }

    // 7. Get public URL
    const { data: urlData } = serviceClient.storage.from('video_gen_A47').getPublicUrl(storagePath)

    // 8. Insert into presenters table.
    // default_voice is picked from the DashScope stock voice list based on gender
    // (Neil = male, Cherry = female). Users can change it later via presenter edit.
    const defaultVoice = gender === 'female' ? 'Cherry' : 'Neil'
    const { data, error } = await supabase.from('presenters').insert({
      publisher_id: user.id,
      slug,
      name: name.trim(),
      thumbnail_url: urlData.publicUrl,
      video_prompt_base: 'A professional news presenter, front-facing, looking at camera, neutral expression, studio lighting, clean background',
      negative_prompt: 'over-sharpened skin, waxy skin, blurry, distorted',
      gender,
      default_voice: defaultVoice,
      is_active: true,
    }).select('id, slug, name, thumbnail_url, is_active, publisher_id').single()

    if (error) {
      // Clean up uploaded portraits if INSERT fails
      await Promise.allSettled([
        serviceClient.storage.from('video_gen_A47').remove([storagePath]),
        serviceClient.storage.from('A47').remove([storagePath]),
      ])
      if (error.code === '23505') {
        return NextResponse.json({ error: 'This slug is already taken' }, { status: 409 })
      }
      throw error
    }

    return NextResponse.json({ presenter: data })
  } catch (err) {
    console.error('[presenters] Error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
