import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { MAX_AVATAR_SIZE, ALLOWED_AVATAR_TYPES } from '@/types/brand-kit'

export const maxDuration = 30

// POST - Upload avatar for workspace brand kit
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  try {
    const { workspaceId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const actor = await resolveWorkspaceActor(workspaceId, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    {
      const capabilityDenial = await forbidIfExternal(actor.client, user.id)
      if (capabilityDenial) return capabilityDenial
    }
    const { client } = actor

    const formData = await request.formData()
    const file = formData.get('file') as File | null

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    if (file.size > MAX_AVATAR_SIZE) {
      return NextResponse.json({ error: 'File must be under 10MB' }, { status: 400 })
    }

    if (!ALLOWED_AVATAR_TYPES.includes(file.type)) {
      return NextResponse.json({ error: 'File must be PNG, JPEG, WebP, or GIF' }, { status: 400 })
    }

    // Validate file magic bytes (Content-Type is attacker-controlled)
    const headerBytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
    const isPNG = headerBytes[0] === 0x89 && headerBytes[1] === 0x50 && headerBytes[2] === 0x4E && headerBytes[3] === 0x47
    const isJPEG = headerBytes[0] === 0xFF && headerBytes[1] === 0xD8 && headerBytes[2] === 0xFF
    const isGIF = headerBytes[0] === 0x47 && headerBytes[1] === 0x49 && headerBytes[2] === 0x46 && headerBytes[3] === 0x38
    const isWebP = headerBytes[0] === 0x52 && headerBytes[1] === 0x49 && headerBytes[2] === 0x46 && headerBytes[3] === 0x46
      && headerBytes[8] === 0x57 && headerBytes[9] === 0x45 && headerBytes[10] === 0x42 && headerBytes[11] === 0x50

    if (!isPNG && !isJPEG && !isGIF && !isWebP) {
      return NextResponse.json({ error: 'File content does not match a supported image format' }, { status: 400 })
    }

    const extMap: Record<string, string> = {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/webp': 'webp',
      'image/gif': 'gif',
    }
    const ext = extMap[file.type] || 'png'

    // Get workspace's brand kit
    const { data: workspace } = await client
      .from('client_workspaces')
      .select('brand_kit_id')
      .eq('id', workspaceId)
      .single()

    // Delete old avatar if exists
    if (workspace?.brand_kit_id) {
      const { data: existingKit } = await client
        .from('brand_kits')
        .select('avatar_url')
        .eq('id', workspace.brand_kit_id)
        .single()

      if (existingKit?.avatar_url) {
        const urlParts = existingKit.avatar_url.split('/storage/v1/object/public/avatars/')
        if (urlParts[1]) {
          await client.storage.from('avatars').remove([urlParts[1]])
        }
      }
    }

    // Upload new avatar (workspace-scoped path)
    const filePath = `workspace/${workspaceId}/avatar.${ext}`
    const arrayBuffer = await file.arrayBuffer()
    const uint8Array = new Uint8Array(arrayBuffer)

    const { error: uploadError } = await client.storage
      .from('avatars')
      .upload(filePath, uint8Array, {
        contentType: file.type,
        upsert: true,
      })

    if (uploadError) {
      console.error('Error uploading workspace avatar:', uploadError)
      return NextResponse.json({ error: 'Failed to upload avatar' }, { status: 500 })
    }

    const { data: publicUrl } = client.storage
      .from('avatars')
      .getPublicUrl(filePath)

    // Update or create brand kit with avatar
    if (workspace?.brand_kit_id) {
      await client
        .from('brand_kits')
        .update({ avatar_url: publicUrl.publicUrl, updated_at: new Date().toISOString() })
        .eq('id', workspace.brand_kit_id)
    } else {
      // Create brand kit and link to workspace. Workspace-scoped, so no `publisher_id` — see the
      // long note in ../route.ts: a client kit must stay invisible to the legacy
      // `.eq('publisher_id', user.id).single()` readers, and NULL is what keeps it that way.
      const { data: newKit } = await client
        .from('brand_kits')
        .insert({
          client_workspace_id: workspaceId,
          avatar_url: publicUrl.publicUrl,
        })
        .select('id')
        .single()

      if (newKit) {
        await client
          .from('client_workspaces')
          .update({ brand_kit_id: newKit.id })
          .eq('id', workspaceId)
      }
    }

    return NextResponse.json({
      success: true,
      avatar_url: publicUrl.publicUrl,
    })
  } catch (error: unknown) {
    if (error instanceof Error && error.message.includes('Not workspace owner')) {
      return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
    }
    console.error('Error in POST /api/w/[workspaceId]/brand-kit/avatar:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// DELETE - Remove workspace avatar
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  try {
    const { workspaceId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const actor = await resolveWorkspaceActor(workspaceId, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    {
      const capabilityDenial = await forbidIfExternal(actor.client, user.id)
      if (capabilityDenial) return capabilityDenial
    }
    const { client } = actor

    const { data: workspace } = await client
      .from('client_workspaces')
      .select('brand_kit_id')
      .eq('id', workspaceId)
      .single()

    if (workspace?.brand_kit_id) {
      const { data: brandKit } = await client
        .from('brand_kits')
        .select('avatar_url')
        .eq('id', workspace.brand_kit_id)
        .single()

      if (brandKit?.avatar_url) {
        const urlParts = brandKit.avatar_url.split('/storage/v1/object/public/avatars/')
        if (urlParts[1]) {
          await client.storage.from('avatars').remove([urlParts[1]])
        }

        await client
          .from('brand_kits')
          .update({ avatar_url: null, updated_at: new Date().toISOString() })
          .eq('id', workspace.brand_kit_id)
      }
    }

    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    if (error instanceof Error && error.message.includes('Not workspace owner')) {
      return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
    }
    console.error('Error in DELETE /api/w/[workspaceId]/brand-kit/avatar:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
