import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { parseStoredGraphStateInput } from '@/lib/power-studio/graph-state'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const maxDuration = 30

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const patchProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    graphState: z.unknown().optional(),
    /**
     * The `updatedAt` this tab last saw. When given, an out-of-date save gets 409 instead of overwriting (ENG-1985).
     * GET, resign-previews, and video playback checks do not write this row, so they do not change this value.
     */
    expectedUpdatedAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:?\d{2})?$/)
      .optional(),
  })
  .refine(body => body.name !== undefined || body.graphState !== undefined, {
    message: 'Nothing to update',
  })

function durableGraphState(raw: unknown): unknown {
  const parsed = parseStoredGraphStateInput(raw)
  return parsed.ok ? parsed.state : raw
}

function projectJson(row: {
  id: string
  name: string
  template_id: string | null
  graph_state: unknown
  created_at: string
  updated_at: string
}) {
  return {
    id: row.id,
    name: row.name,
    templateId: row.template_id,
    graphState: durableGraphState(row.graph_state),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('power_studio_projects')
    .select('id, name, template_id, graph_state, created_at, updated_at')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()

  if (error) {
    console.error('[power-studio] get project failed:', error)
    return NextResponse.json({ error: 'Failed to load project' }, { status: 500 })
  }
  if (!data) return NextResponse.json({ error: 'Project not found' }, { status: 404 })

  return NextResponse.json({ project: projectJson(data) })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const externalDenial = await forbidExternalUser(user.id, 'own_account')
  if (externalDenial) return externalDenial

  const body = await req.json().catch(() => null)
  const parsed = patchProjectSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid input' },
      { status: 400 },
    )
  }

  const update: Record<string, unknown> = {}
  if (parsed.data.name !== undefined) update.name = parsed.data.name
  if (parsed.data.graphState !== undefined) {
    const graph = parseStoredGraphStateInput(parsed.data.graphState)
    if (!graph.ok) return NextResponse.json({ error: graph.error }, { status: graph.status })
    update.graph_state = graph.state
  }

  const expectedUpdatedAt = parsed.data.expectedUpdatedAt
  let query = supabase.from('power_studio_projects').update(update).eq('id', id).eq('publisher_id', user.id)
  if (expectedUpdatedAt !== undefined) query = query.eq('updated_at', expectedUpdatedAt)
  const { data, error } = await query
    .select('id, name, template_id, graph_state, created_at, updated_at')
    .maybeSingle()

  if (error) {
    console.error('[power-studio] patch project failed:', error)
    return NextResponse.json({ error: 'Failed to update project' }, { status: 500 })
  }
  if (!data) {
    if (expectedUpdatedAt === undefined) return NextResponse.json({ error: 'Project not found' }, { status: 404 })
    // No row matched: either the project is gone, or another tab saved since this one loaded.
    const { data: current, error: currentError } = await supabase
      .from('power_studio_projects')
      .select('updated_at')
      .eq('id', id)
      .eq('publisher_id', user.id)
      .maybeSingle()
    if (currentError) {
      console.error('[power-studio] patch project conflict check failed:', currentError)
      return NextResponse.json({ error: 'Failed to update project' }, { status: 500 })
    }
    if (!current) return NextResponse.json({ error: 'Project not found' }, { status: 404 })
    return NextResponse.json(
      { error: 'This project changed somewhere else', code: 'project_changed', updatedAt: current.updated_at },
      { status: 409 },
    )
  }

  return NextResponse.json({ project: projectJson(data) })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const externalDenial = await forbidExternalUser(user.id, 'own_account')
  if (externalDenial) return externalDenial

  const { data, error } = await supabase
    .from('power_studio_projects')
    .delete()
    .eq('id', id)
    .eq('publisher_id', user.id)
    .select('id')
    .maybeSingle()

  if (error) {
    console.error('[power-studio] delete project failed:', error)
    return NextResponse.json({ error: 'Failed to delete project' }, { status: 500 })
  }
  if (!data) return NextResponse.json({ error: 'Project not found' }, { status: 404 })

  return NextResponse.json({ ok: true })
}
