import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfLimited } from '@/lib/workspace/mc-capability-gates'
import { resolvePersonalBrandKit, getOrCreatePersonalBrandKitId } from '@/lib/brand/personal-brand-kit'
import { BRAND_NEEDED, BRAND_NEEDED_WEB_TEXT } from '@/lib/workspace/brand-launch'
import { MAX_AVATAR_SIZE, ALLOWED_AVATAR_TYPES } from '@/types/brand-kit'
import { sniffRasterImage } from '@/lib/agent/chat-attachments'

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    {
      const capabilityDenial = await forbidIfLimited(await createServiceClient(), user.id)
      if (capabilityDenial) return capabilityDenial
    }

    const formData = await request.formData()
    const file = formData.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    if (file.size > MAX_AVATAR_SIZE) {
      return NextResponse.json({ error: 'File must be under 10MB' }, { status: 400 })
    }

    const buffer = Buffer.from(await file.arrayBuffer())
    const sniffed = sniffRasterImage(buffer)
    if (!sniffed || !ALLOWED_AVATAR_TYPES.includes(sniffed.mime)) {
      return NextResponse.json({ error: 'File must be PNG, JPEG, WebP, or GIF' }, { status: 400 })
    }

    // #344 — the brand kit resolves workspace-first (personal workspace) with a legacy fallback.
    const service = await createServiceClient()

    const { kit: existingKit } = await resolvePersonalBrandKit(service, user.id, 'avatar_url')
    const oldAvatarUrl = existingKit?.avatar_url as string | undefined
    if (oldAvatarUrl) {
      const urlParts = oldAvatarUrl.split('/storage/v1/object/public/avatars/')
      if (urlParts[1]) {
        await supabase.storage.from('avatars').remove([urlParts[1]])
      }
    }

    const filePath = `${user.id}/avatar.${sniffed.ext}`

    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(filePath, buffer, {
        contentType: sniffed.mime,
        upsert: true,
      })

    if (uploadError) {
      console.error('Error uploading avatar:', uploadError)
      return NextResponse.json({ error: 'Failed to upload avatar' }, { status: 500 })
    }

    const { data: publicUrl } = supabase.storage
      .from('avatars')
      .getPublicUrl(filePath)

    // Update the brand kit with the new avatar URL — workspace-first, creating a workspace kit if the
    // user has none (retires the per-user create path).
    const target = await getOrCreatePersonalBrandKitId(service, user.id)
    if (!target.ok) {
      if (target.reason === BRAND_NEEDED) return NextResponse.json({ error: BRAND_NEEDED_WEB_TEXT, code: BRAND_NEEDED }, { status: 409 })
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

export async function DELETE() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    {
      const capabilityDenial = await forbidIfLimited(await createServiceClient(), user.id)
      if (capabilityDenial) return capabilityDenial
    }

    // #344 — the brand kit resolves workspace-first (personal workspace) with a legacy fallback.
    const service = await createServiceClient()
    const { kit: brandKit } = await resolvePersonalBrandKit(service, user.id, 'id, avatar_url')
    const avatarUrl = brandKit?.avatar_url as string | undefined

    if (brandKit && avatarUrl) {
      const urlParts = avatarUrl.split('/storage/v1/object/public/avatars/')
      if (urlParts[1]) {
        await supabase.storage.from('avatars').remove([urlParts[1]])
      }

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
