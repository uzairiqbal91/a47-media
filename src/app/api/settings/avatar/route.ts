import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

const MAX_SIZE = 5 * 1024 * 1024 // 5MB
const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp']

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

    if (file.size > MAX_SIZE) {
      return NextResponse.json({ error: 'File must be under 5MB' }, { status: 400 })
    }

    if (!ALLOWED_TYPES.includes(file.type)) {
      return NextResponse.json({ error: 'File must be PNG, JPEG, or WebP' }, { status: 400 })
    }

    const extMap: Record<string, string> = {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/webp': 'webp',
    }
    const ext = extMap[file.type] || 'png'
    const filePath = `${user.id}/avatar.${ext}`

    // Delete old avatar files (might be different extension)
    const { data: existingFiles } = await supabase.storage
      .from('profile-avatars')
      .list(user.id)

    if (existingFiles && existingFiles.length > 0) {
      const filesToRemove = existingFiles.map(f => `${user.id}/${f.name}`)
      await supabase.storage.from('profile-avatars').remove(filesToRemove)
    }

    // Upload new avatar
    const arrayBuffer = await file.arrayBuffer()
    const uint8Array = new Uint8Array(arrayBuffer)

    const { error: uploadError } = await supabase.storage
      .from('profile-avatars')
      .upload(filePath, uint8Array, {
        contentType: file.type,
        upsert: true,
      })

    if (uploadError) {
      console.error('[settings/avatar] Upload error:', uploadError)
      return NextResponse.json({ error: 'Failed to upload avatar' }, { status: 500 })
    }

    // Get public URL
    const { data: publicUrl } = supabase.storage
      .from('profile-avatars')
      .getPublicUrl(filePath)

    // Update publishers table
    const { error: updateError } = await supabase
      .from('publishers')
      .update({
        avatar_url: publicUrl.publicUrl,
        updated_at: new Date().toISOString(),
      })
      .eq('publisher_id', user.id)

    if (updateError) {
      console.error('[settings/avatar] DB update error:', updateError)
      return NextResponse.json({ error: 'Failed to save avatar URL' }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      avatar_url: publicUrl.publicUrl,
    })
  } catch (error) {
    console.error('[settings/avatar] Error:', error)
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

    // Remove all files in user's avatar folder
    const { data: existingFiles } = await supabase.storage
      .from('profile-avatars')
      .list(user.id)

    if (existingFiles && existingFiles.length > 0) {
      const filesToRemove = existingFiles.map(f => `${user.id}/${f.name}`)
      await supabase.storage.from('profile-avatars').remove(filesToRemove)
    }

    // Clear avatar_url in publishers
    await supabase
      .from('publishers')
      .update({
        avatar_url: null,
        updated_at: new Date().toISOString(),
      })
      .eq('publisher_id', user.id)

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[settings/avatar] Delete error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
