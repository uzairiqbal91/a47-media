import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

const SIGNED_URL_SECONDS = 15 * 60

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const service = await createServiceClient()
    const { data: job, error: jobError } = await service
      .from('image_layer_decompositions')
      .select('id,publisher_id,workspace_id,source_kind,source_image_generation_id,status,prompt,size,expected_asset_count,error_code,error_message,created_at,completed_at')
      .eq('id', id)
      .maybeSingle()
    if (jobError) return NextResponse.json({ error: 'Failed to read decomposition' }, { status: 500 })
    if (!job) return NextResponse.json({ error: 'Decomposition not found' }, { status: 404 })
    if (job.publisher_id !== user.id) {
      if (!job.workspace_id) return NextResponse.json({ error: 'Decomposition not found' }, { status: 404 })
      const actor = await resolveWorkspaceActor(job.workspace_id, user.id, service, { requireOnboarded: true })
      if (!actor.ok) return workspaceActorErrorResponse(actor)
    }
    const { publisher_id: _publisherId, workspace_id: _workspaceId, ...safeJob } = job
    const { data: billing, error: billingError } = await service
      .from('image_layer_billing')
      .select('status,credits_charged')
      .eq('decomposition_id', id)
      .maybeSingle()
    if (billingError) return NextResponse.json({ error: 'Failed to read layer billing' }, { status: 500 })
    const safeDecomposition = { ...safeJob, billing: billing ?? null }
    if (job.status !== 'ready') return NextResponse.json({ decomposition: safeDecomposition, assets: [] })

    const { data: assets, error: assetsError } = await service
      .from('image_layer_assets')
      .select('id,kind,storage_bucket,storage_path,z_index,name,description,width,height,output_format,bounding_box_absolute,bounding_box_normalized,byte_size')
      .eq('decomposition_id', id)
      .order('z_index', { ascending: true })
    if (assetsError) return NextResponse.json({ error: 'Failed to read layer assets' }, { status: 500 })

    const signedAssets = await Promise.all((assets ?? []).map(async asset => {
      const { data, error } = await service.storage
        .from(asset.storage_bucket)
        .createSignedUrl(asset.storage_path, SIGNED_URL_SECONDS)
      if (error || !data?.signedUrl) throw new Error(`Failed to sign layer asset ${asset.id}`)
      const { storage_bucket: _bucket, storage_path: _path, ...safeAsset } = asset
      return { ...safeAsset, url: data.signedUrl }
    }))
    return NextResponse.json({ decomposition: safeDecomposition, assets: signedAssets })
  } catch (error) {
    console.error('[Layer decomposition] Read error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
