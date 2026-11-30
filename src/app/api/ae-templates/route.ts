import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

/**
 * POST /api/ae-templates
 * Register a new video overlay template. Client uploads files directly to Supabase
 * storage first, then POSTs metadata here. This avoids the 4.5MB Vercel API route limit.
 *
 * C7: Uses serviceClient for INSERT (no INSERT RLS policy — service_role only).
 * Reads use anon client (public SELECT policy on active rows).
 * Admin-only: gated by ADMIN_USER_IDS env var (same pattern as /api/workspaces/migrate).
 */
export async function POST(request: NextRequest) {
  try {
    // Auth check via anon client (C7: don't use service_role for auth)
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Admin allowlist — only specific users can register templates
    const adminIds = (process.env.ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean)
    if (!adminIds.includes(user.id)) {
      return NextResponse.json({ error: 'Forbidden: admin access required' }, { status: 403 })
    }

    const body = await request.json()
    const {
      id,
      name,
      description,
      category,
      tags,
      preview_url,
      preview_video_url,
      thumbnail_url,
      dimensions,
      duration,
      fps,
      fonts_required,
      source,
      aep_bucket_path,
      file_size_bytes,
      fields,
    } = body

    if (!id || !name || !category || !aep_bucket_path) {
      return NextResponse.json(
        { error: 'Missing required fields: id, name, category, aep_bucket_path' },
        { status: 400 }
      )
    }

    // Validate id shape (kebab-case, no path traversal)
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || id.length > 64) {
      return NextResponse.json(
        { error: 'Invalid id: must be lowercase kebab-case, max 64 chars' },
        { status: 400 }
      )
    }

    // Validate category against whitelist (DB also enforces via CHECK constraint)
    const validCategories = ['overlay', 'caption', 'transition', 'intro', 'outro']
    if (!validCategories.includes(category)) {
      return NextResponse.json(
        { error: `Invalid category: must be one of ${validCategories.join(', ')}` },
        { status: 400 }
      )
    }

    // Prevent path-injection: aep_bucket_path MUST be scoped under this template's id.
    // Blocks a caller from pointing metadata at another template's .aep file.
    if (
      typeof aep_bucket_path !== 'string' ||
      !aep_bucket_path.startsWith(`${id}/`) ||
      aep_bucket_path.includes('..') ||
      aep_bucket_path.includes('//')
    ) {
      return NextResponse.json(
        { error: 'Invalid aep_bucket_path: must be scoped under the template id' },
        { status: 400 }
      )
    }

    // Service client for INSERT only (no INSERT RLS policy — writes are admin-only)
    const serviceClient = await createServiceClient()

    const { data, error } = await serviceClient
      .from('video_overlay_templates')
      .insert({
        id,
        name,
        description: description || null,
        category,
        tags: tags || [],
        preview_url: preview_url || null,
        preview_video_url: preview_video_url || null,
        thumbnail_url: thumbnail_url || preview_url || null,
        dimensions: dimensions || {},
        duration: duration || null,
        fps: fps || null,
        fields: fields || {},
        fonts_required: fonts_required || [],
        source: source || 'custom',
        aep_bucket_path,
        file_size_bytes: file_size_bytes || null,
      })
      .select()
      .single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: `Template "${id}" already exists` }, { status: 409 })
      }
      console.error('[ae-templates] insert failed:', error.message)
      return NextResponse.json({ error: 'Could not save this template. Please try again.' }, { status: 500 })
    }

    return NextResponse.json({ template: data })
  } catch (error) {
    console.error('[video-overlay-templates] POST error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
