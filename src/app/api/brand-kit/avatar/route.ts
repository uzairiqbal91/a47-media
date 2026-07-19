import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolvePersonalBrandKit, getOrCreatePersonalBrandKitId } from '@/lib/brand/personal-brand-kit'
import { MAX_AVATAR_SIZE, ALLOWED_AVATAR_TYPES } from '@/types/brand-kit'

// POST - Upload avatar image
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const formData = await request.formData()
    const file = formData.get('file') as File | null

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    // Validate file size
    if (file.size > MAX_AVATAR_SIZE) {
      return NextResponse.json({ error: 'File must be under 10MB' }, { status: 400 })
    }

    // Validate file type
    if (!ALLOWED_AVATAR_TYPES.includes(file.type)) {
      return NextResponse.json({ error: 'File must be PNG, JPEG, WebP, or GIF' }, { status: 400 })
    }

    // Get file extension from mime type
    const extMap: Record<string, string> = {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/webp': 'webp',
      'image/gif': 'gif',
    }
    const ext = extMap[file.type] || 'png'

    // #344 — the brand kit resolves workspace-first (personal workspace) with a legacy fallback.
    const service = await createServiceClient()

    // Delete old avatar if exists
    const { kit: existingKit } = await resolvePersonalBrandKit(service, user.id, 'avatar_url')
    const oldAvatarUrl = existingKit?.avatar_url as string | undefined
    if (oldAvatarUrl) {
      // Extract file path from URL and delete
      const urlParts = oldAvatarUrl.split('/storage/v1/object/public/avatars/')
      if (urlParts[1]) {
        await supabase.storage.from('avatars').remove([urlParts[1]])
      }
    }

    // Upload new avatar
    const filePath = `${user.id}/avatar.${ext}`
    const arrayBuffer = await file.arrayBuffer()
    const uint8Array = new Uint8Array(arrayBuffer)

    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(filePath, uint8Array, {
        contentType: file.type,
        upsert: true,
      })

    if (uploadError) {
      console.error('Error uploading avatar:', uploadError)
      return NextResponse.json({ error: 'Failed to upload avatar' }, { status: 500 })
    }

    // Get public URL
    const { data: publicUrl } = supabase.storage
      .from('avatars')
      .getPublicUrl(filePath)

    // Update the brand kit with the new avatar URL — workspace-first, creating a workspace kit if the
    // user has none (retires the per-user create path).
    const target = await getOrCreatePersonalBrandKitId(service, user.id)
    if (!target.ok) {
      console.error('Error preparing brand kit for avatar:', target.reason)
      return NextResponse.json({ error: 'Failed to save avatar' }, { status: 500 })
    }
    await service
      .from('brand_kits')
      .update({ avatar_url: publicUrl.publicUrl, updated_at: new Date().toISOString() })
      .eq('id', target.brandKitId)

    return NextResponse.json({
      success: true,
      avatar_url: publicUrl.publicUrl,
    })
  } catch (error) {
    console.error('Error in POST /api/brand-kit/avatar:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// DELETE - Remove avatar image
export async function DELETE() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // #344 — the brand kit resolves workspace-first (personal workspace) with a legacy fallback.
    const service = await createServiceClient()
    const { kit: brandKit } = await resolvePersonalBrandKit(service, user.id, 'id, avatar_url')
    const avatarUrl = brandKit?.avatar_url as string | undefined

    if (brandKit && avatarUrl) {
      // Extract file path from URL and delete
      const urlParts = avatarUrl.split('/storage/v1/object/public/avatars/')
      if (urlParts[1]) {
        await supabase.storage.from('avatars').remove([urlParts[1]])
      }

      // Update brand kit to remove avatar URL
      await service
        .from('brand_kits')
        .update({ avatar_url: null, updated_at: new Date().toISOString() })
        .eq('id', brandKit.id as string)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error in DELETE /api/brand-kit/avatar:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
