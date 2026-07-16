import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { agentConfigSchema, generateSlug, isValidSlug } from '@/lib/workspace/workspace-types'

/** GET /api/workspaces — List workspaces for current user */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', { uid: user.id })
  if (staffError || !isStaff) {
    return NextResponse.json({ error: 'Staff access required' }, { status: 403 })
  }

  const { data: workspaces, error } = await supabase
    .from('client_workspaces')
    .select(`
      *,
      lenses!client_workspaces_lens_id_fkey (id, name),
      brand_kits!client_workspaces_brand_kit_id_fkey (id, colors, guidelines),
      workspace_content_stats (
        draft_count,
        pending_review_count,
        approved_count,
        published_count
      )
    `)
    .is('archived_at', null)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('[workspaces] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch workspaces' }, { status: 500 })
  }

  return NextResponse.json({ workspaces })
}

/** POST /api/workspaces — Create a new workspace */
export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', { uid: user.id })
  if (staffError || !isStaff) {
    return NextResponse.json({ error: 'Staff access required' }, { status: 403 })
  }

  const body = await req.json()
  const { name, slug: rawSlug, lens_id, brand_kit_id, agent_config: rawConfig } = body

  if (!name || typeof name !== 'string' || name.trim().length === 0) {
    return NextResponse.json({ error: 'Name is required' }, { status: 400 })
  }

  // Generate or validate slug
  const slug = rawSlug ? String(rawSlug).trim() : generateSlug(name)
  if (!isValidSlug(slug)) {
    return NextResponse.json(
      { error: 'Invalid slug. Use lowercase letters, numbers, and hyphens only.' },
      { status: 400 }
    )
  }

  // Validate agent_config if provided
  let agentConfig = {}
  if (rawConfig) {
    const parsed = agentConfigSchema.safeParse(rawConfig)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid agent_config', details: parsed.error.flatten() },
        { status: 400 }
      )
    }
    agentConfig = parsed.data
  }

  // Validate lens_id belongs to user (if provided)
  if (lens_id) {
    const { data: lens } = await supabase
      .from('lenses')
      .select('id')
      .eq('id', lens_id)
      .eq('publisher_id', user.id)
      .is('archived_at', null)
      .single()
    if (!lens) {
      return NextResponse.json({ error: 'Lens not found or not owned by you' }, { status: 400 })
    }
  }

  // Validate brand_kit_id belongs to user (if provided)
  if (brand_kit_id) {
    const { data: brandKit } = await supabase
      .from('brand_kits')
      .select('id')
      .eq('id', brand_kit_id)
      .eq('publisher_id', user.id)
      .single()
    if (!brandKit) {
      return NextResponse.json({ error: 'Brand kit not found or not owned by you' }, { status: 400 })
    }
  }

  const { data: workspace, error } = await supabase
    .from('client_workspaces')
    .insert({
      name: name.trim(),
      slug,
      lens_id: lens_id || null,
      brand_kit_id: brand_kit_id || null,
      agent_config: agentConfig,
      created_by: user.id,
      // Default the Account Manager to the creating staff member. The Master-Lens→Definitive
      // promotion (a prerequisite for generating the editorial guideline) hard-requires a non-null
      // am_user_id, and a name-only Add Client would otherwise leave it NULL and dead-end the
      // onboarding flow. Staff can reassign the AM later.
      am_user_id: user.id,
      // O4: a client created via Add Client starts in onboarding and is locked to the onboarding
      // flow until its editorial guideline is approved (the hard gate, O6). This is explicit even
      // though the column defaults to 'onboarding' — the intent is load-bearing, not incidental.
      onboarding_status: 'onboarding',
    })
    .select()
    .single()

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json(
        { error: 'A workspace with this slug already exists' },
        { status: 409 }
      )
    }
    console.error('[workspaces] POST error:', error)
    return NextResponse.json({ error: 'Failed to create workspace' }, { status: 500 })
  }

  return NextResponse.json({ workspace }, { status: 201 })
}
