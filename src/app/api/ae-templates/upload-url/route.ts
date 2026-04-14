import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

/**
 * POST /api/ae-templates/upload-url
 * Returns short-lived signed upload URLs so the admin client can upload .aep
 * and preview files directly to Supabase Storage without going through this
 * Vercel API route (which has a 4.5MB body limit).
 *
 * Admin-gated via ADMIN_USER_IDS. Uses service_role because the
 * video_overlay_templates bucket is now locked down to service_role writes.
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const adminIds = (process.env.ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean)
    if (!adminIds.includes(user.id)) {
      return NextResponse.json({ error: 'Forbidden: admin access required' }, { status: 403 })
    }

    const { templateId, aepFileName, previewFileName } = await request.json()

    // id shape check mirrors /api/ae-templates route
    if (!templateId || !/^[a-z0-9][a-z0-9-]*$/.test(templateId) || templateId.length > 64) {
      return NextResponse.json(
        { error: 'Invalid templateId: must be lowercase kebab-case, max 64 chars' },
        { status: 400 }
      )
    }

    if (!aepFileName || typeof aepFileName !== 'string' || !/^[\w.\- ]+\.aep$/i.test(aepFileName)) {
      return NextResponse.json(
        { error: 'Invalid aepFileName: must be a plain .aep filename' },
        { status: 400 }
      )
    }

    if (previewFileName !== undefined && previewFileName !== null) {
      if (typeof previewFileName !== 'string' || !/^[\w.\- ]+\.(png|jpg|jpeg|webp)$/i.test(previewFileName)) {
        return NextResponse.json(
          { error: 'Invalid previewFileName: must be a plain image filename' },
          { status: 400 }
        )
      }
    }

    const serviceClient = await createServiceClient()

    const aepPath = `${templateId}/${aepFileName}`
    const { data: aepSigned, error: aepError } = await serviceClient.storage
      .from('video_overlay_templates')
      .createSignedUploadUrl(aepPath, { upsert: true })

    if (aepError || !aepSigned) {
      return NextResponse.json(
        { error: `Failed to create .aep upload URL: ${aepError?.message || 'unknown'}` },
        { status: 500 }
      )
    }

    let previewUpload: { path: string; token: string; publicUrl: string } | null = null
    if (previewFileName) {
      const previewPath = `${templateId}/${previewFileName}`
      const { data: previewSigned, error: previewError } = await serviceClient.storage
        .from('video_overlay_previews')
        .createSignedUploadUrl(previewPath, { upsert: true })

      if (previewError || !previewSigned) {
        return NextResponse.json(
          { error: `Failed to create preview upload URL: ${previewError?.message || 'unknown'}` },
          { status: 500 }
        )
      }

      const { data: publicUrlData } = serviceClient.storage
        .from('video_overlay_previews')
        .getPublicUrl(previewPath)

      previewUpload = {
        path: previewSigned.path,
        token: previewSigned.token,
        publicUrl: publicUrlData.publicUrl,
      }
    }

    return NextResponse.json({
      aep: {
        path: aepSigned.path,
        token: aepSigned.token,
      },
      preview: previewUpload,
    })
  } catch (error) {
    console.error('[ae-templates/upload-url] POST error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
