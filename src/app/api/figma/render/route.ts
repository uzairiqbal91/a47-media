import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const maxDuration = 60

/**
 * DEPRECATED: Template rendering is now client-side via Konva.
 *
 * This route is kept for backwards compatibility and can be used to
 * upload a client-rendered PNG to Supabase storage.
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()

    // Handle client-side rendered image upload
    if (body.image_data_url && body.template_id) {
      // Validate template_id is a UUID (prevent path traversal)
      if (typeof body.template_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.template_id)) {
        return NextResponse.json({ error: 'Invalid template_id' }, { status: 400 })
      }

      const base64 = body.image_data_url.split(',')[1]
      if (!base64) {
        return NextResponse.json({ error: 'Invalid image data URL' }, { status: 400 })
      }

      // Size check before decoding (5MB base64 ≈ 3.75MB decoded)
      if (base64.length > 5 * 1024 * 1024) {
        return NextResponse.json({ error: 'Image data too large' }, { status: 413 })
      }

      const buffer = Buffer.from(base64, 'base64')
      const filename = `${user.id}/${body.template_id}/renders/render_${Date.now()}.png`

      const { error: uploadError } = await supabase.storage
        .from('figma_templates')
        .upload(filename, buffer, {
          contentType: 'image/png',
          upsert: true,
        })

      if (uploadError) {
        console.error('[Figma Render] Upload error:', uploadError)
        return NextResponse.json({ error: 'Failed to upload rendered image' }, { status: 500 })
      }


      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
      const imageUrl = `${supabaseUrl}/storage/v1/object/public/figma_templates/${filename}`

      return NextResponse.json({ image_url: imageUrl })
    }

    return NextResponse.json({
      error: 'Template rendering is now client-side. Use the Konva renderer in the browser.',
      hint: 'Send { image_data_url, template_id } to upload a client-rendered image.',
    }, { status: 400 })
  } catch (error: any) {
    console.error('[Figma Render] Error:', error)
    return NextResponse.json({ error: error?.message || 'Internal server error' }, { status: 500 })
  }
}
