import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { validateFontFile } from '@/lib/brand/font-file'
import { suggestedMatch } from '@/lib/brand/font-suggestions'

export const runtime = 'nodejs'
export const maxDuration = 30

const FONT_ROLES = ['heading', 'body', 'accent'] as const
type FontRole = typeof FONT_ROLES[number]

function parseFontRole(value: unknown): FontRole | null {
  return typeof value === 'string' && FONT_ROLES.includes(value as FontRole) ? value as FontRole : null
}

async function authorize(workspaceId: string, readOnly = false) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { response: workspaceActorErrorResponse(actor) }
  // The default is a write: only GET passes `readOnly = true` to skip the external-user refusal, so
  // a new handler that forgets the argument is refused for an external user, never admitted.
  if (!readOnly) {
    const capabilityDenial = await forbidIfExternal(actor.client, user.id)
    if (capabilityDenial) return { response: capabilityDenial }
  }
  return { client: actor.client, user }
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params
  const auth = await authorize(workspaceId, true)
  if ('response' in auth) return auth.response
  const [{ data, error }, { data: catalog }, { data: selection }] = await Promise.all([
    auth.client.from('brand_kit_fonts')
      .select('id, family_name, postscript_name, font_weight, font_style, source_type, license_name, license_url, status, created_at')
      .eq('client_workspace_id', workspaceId).order('created_at', { ascending: false }),
    auth.client.from('system_font_catalog')
      .select('id, family_name, font_weight, font_style, category, tags, license_name, status')
      .eq('status', 'active').order('family_name'),
    auth.client.from('brand_kit_font_selections')
      .select('role, system_font_id, uploaded_font_id, selection_source, match_confidence')
      .eq('client_workspace_id', workspaceId),
  ])
  if (error) return NextResponse.json({ error: 'Failed to load fonts' }, { status: 500 })
  return NextResponse.json({ fonts: data ?? [], catalog: catalog ?? [], selections: selection ?? [] })
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params
  const auth = await authorize(workspaceId)
  if ('response' in auth) return auth.response
  const body = await request.json().catch(() => ({}))
  const role = parseFontRole(body.role)
  if (!role) return NextResponse.json({ error: 'role must be heading, body, or accent' }, { status: 400 })
  const systemFontId = typeof body.systemFontId === 'string' ? body.systemFontId : null
  const uploadedFontId = typeof body.uploadedFontId === 'string' ? body.uploadedFontId : null
  if (Number(Boolean(systemFontId)) + Number(Boolean(uploadedFontId)) !== 1) {
    return NextResponse.json({ error: 'Choose exactly one font' }, { status: 400 })
  }
  const { data: workspace } = await auth.client.from('client_workspaces').select('brand_kit_id').eq('id', workspaceId).single()
  if (!workspace?.brand_kit_id) return NextResponse.json({ error: 'Brand kit not found' }, { status: 404 })
  if (systemFontId) {
    const { data: font } = await auth.client.from('system_font_catalog').select('id').eq('id', systemFontId).eq('status', 'active').maybeSingle()
    if (!font) return NextResponse.json({ error: 'Catalog font not found' }, { status: 404 })
  }
  if (uploadedFontId) {
    const { data: font } = await auth.client.from('brand_kit_fonts').select('id').eq('id', uploadedFontId)
      .eq('client_workspace_id', workspaceId).eq('status', 'active').maybeSingle()
    if (!font) return NextResponse.json({ error: 'Uploaded font not found' }, { status: 404 })
  }
  // ENG-1552 — a pick from "find my fonts" saves the run's own confidence, read from the stored
  // suggestions; a font the run did not suggest for this role is refused.
  let detected: Awaited<ReturnType<typeof suggestedMatch>> = null
  if (body.fromSuggestion === true) {
    if (role === 'accent') return NextResponse.json({ error: 'Suggestions are for heading and body fonts' }, { status: 400 })
    detected = await suggestedMatch(auth.client, { workspaceId, brandKitId: workspace.brand_kit_id, role, fontId: (systemFontId ?? uploadedFontId)! })
    if (!detected || detected.match.kind !== (systemFontId ? 'catalog' : 'upload')) {
      return NextResponse.json({ error: 'That font is not one of the suggestions' }, { status: 409 })
    }
  }
  const { error } = await auth.client.from('brand_kit_font_selections').upsert({
    brand_kit_id: workspace.brand_kit_id,
    client_workspace_id: workspaceId,
    role,
    system_font_id: systemFontId,
    uploaded_font_id: uploadedFontId,
    selection_source: detected ? 'detector' : 'manual',
    match_confidence: detected ? detected.match.confidence : 1,
    detection_metadata: detected ? { rank: detected.rank, closeness: detected.match.closeness, samples: detected.samples } : {},
    created_by: auth.user.id,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'brand_kit_id,role' })
  if (error) return NextResponse.json({ error: 'Failed to select font' }, { status: 500 })
  return NextResponse.json({ success: true })
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ workspaceId: string }> }) {
  try {
    const { workspaceId } = await params
    const auth = await authorize(workspaceId)
    if ('response' in auth) return auth.response
    const form = await request.formData()
    const file = form.get('file') as File | null
    const licenseName = String(form.get('licenseName') ?? '').trim()
    const licenseUrl = String(form.get('licenseUrl') ?? '').trim() || null
    const attested = form.get('licenseAttested') === 'true'
    const role = parseFontRole(form.get('role'))
    if (!file) return NextResponse.json({ error: 'Font file is required' }, { status: 400 })
    if (!role) return NextResponse.json({ error: 'Choose a font role' }, { status: 400 })
    if (!licenseName || !attested) return NextResponse.json({ error: 'Licence name and attestation are required' }, { status: 400 })
    const buffer = Buffer.from(await file.arrayBuffer())
    let font
    try { font = validateFontFile(buffer) } catch (error) {
      return NextResponse.json({ error: (error as Error).message }, { status: 400 })
    }
    const { data: workspace } = await auth.client.from('client_workspaces').select('brand_kit_id').eq('id', workspaceId).single()
    let brandKitId = workspace?.brand_kit_id as string | null
    if (!brandKitId) {
      const { data: kit, error } = await auth.client.from('brand_kits').insert({ client_workspace_id: workspaceId }).select('id').single()
      if (error || !kit) return NextResponse.json({ error: 'Failed to prepare brand kit' }, { status: 500 })
      brandKitId = kit.id
      await auth.client.from('client_workspaces').update({ brand_kit_id: brandKitId }).eq('id', workspaceId)
    }
    const path = `${workspaceId}/${brandKitId}/${font.sha256}.${font.extension}`
    const { error: uploadError } = await auth.client.storage.from('brand-fonts').upload(path, buffer, { contentType: font.mimeType, upsert: true })
    if (uploadError) return NextResponse.json({ error: 'Failed to store font' }, { status: 500 })
    await auth.client.from('brand_kit_fonts').update({ status: 'disabled' })
      .eq('client_workspace_id', workspaceId).eq('family_key', font.familyKey).eq('font_weight', font.fontWeight).eq('font_style', font.fontStyle).eq('status', 'active')
    const { data, error } = await auth.client.from('brand_kit_fonts').upsert({
      brand_kit_id: brandKitId, client_workspace_id: workspaceId, family_name: font.familyName,
      family_key: font.familyKey, postscript_name: font.postscriptName, detected_aliases: font.aliases,
      font_weight: font.fontWeight, font_style: font.fontStyle, storage_path: path, sha256: font.sha256,
      mime_type: font.mimeType, file_size_bytes: buffer.length, source_type: 'client_upload', source_url: null,
      license_name: licenseName, license_url: licenseUrl, license_attested_by: auth.user.id,
      license_attested_at: new Date().toISOString(), status: 'active', created_by: auth.user.id,
      validation_metadata: { role, parser: 'sfnt-name-table-v1', original_filename: file.name },
    }, { onConflict: 'storage_path' }).select('id, family_name, font_weight, font_style, status').single()
    if (error) return NextResponse.json({ error: 'Failed to register font' }, { status: 500 })
    const { error: selectionError } = await auth.client.from('brand_kit_font_selections').upsert({
      brand_kit_id: brandKitId, client_workspace_id: workspaceId, role,
      system_font_id: null, uploaded_font_id: data.id, selection_source: 'manual', match_confidence: 1,
      detection_metadata: { source: 'upload', original_filename: file.name }, created_by: auth.user.id,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'brand_kit_id,role' })
    if (selectionError) return NextResponse.json({ error: 'Font stored but could not be selected' }, { status: 500 })
    return NextResponse.json({ font: data, role })
  } catch (error) {
    console.error('[brand-kit/fonts] upload failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params
  const auth = await authorize(workspaceId)
  if ('response' in auth) return auth.response
  const { id } = await request.json().catch(() => ({ id: '' }))
  if (typeof id !== 'string' || !id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
  const { data: row } = await auth.client.from('brand_kit_fonts').select('storage_path').eq('id', id).eq('client_workspace_id', workspaceId).maybeSingle()
  if (!row) return NextResponse.json({ error: 'Font not found' }, { status: 404 })
  const { data: selected } = await auth.client.from('brand_kit_font_selections').select('role')
    .eq('client_workspace_id', workspaceId).eq('uploaded_font_id', id)
  if ((selected ?? []).length > 0) {
    return NextResponse.json({ error: `Select another font for ${(selected ?? []).map((item) => item.role).join(', ')} before deleting this file` }, { status: 409 })
  }
  const { error } = await auth.client.from('brand_kit_fonts').delete().eq('id', id).eq('client_workspace_id', workspaceId)
  if (error) return NextResponse.json({ error: 'Failed to delete font' }, { status: 500 })
  await auth.client.storage.from('brand-fonts').remove([row.storage_path])
  return NextResponse.json({ success: true })
}
