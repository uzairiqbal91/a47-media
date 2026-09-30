import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { DEFAULT_GRAPH_STATE, parseGraphStateInput } from '@/lib/power-studio/graph-state'
import { extractProjectListInsights } from '@/lib/power-studio/project-list-insights'
import { resolvePowerStudioTemplate } from '@/lib/power-studio/templates'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const maxDuration = 30

const MAX_PROJECTS_PER_USER = parseInt(process.env.MAX_POWER_STUDIO_PROJECTS ?? '50', 10) || 50

const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  templateId: z.string().trim().min(1).max(64).nullable().optional(),
  graphState: z.unknown().optional(),
})

export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('power_studio_projects')
    .select('id, name, template_id, graph_state, created_at, updated_at')
    .eq('publisher_id', user.id)
    .order('updated_at', { ascending: false })

  if (error) {
    console.error('[power-studio] list projects failed:', error)
    return NextResponse.json({ error: 'Failed to load projects' }, { status: 500 })
  }

  return NextResponse.json({
    projects: (data ?? []).map(row => {
      const insights = extractProjectListInsights(row.graph_state)
      return {
        id: row.id,
        name: row.name,
        templateId: row.template_id,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        preview: {
          nodes: insights.nodes,
          edges: insights.edges,
          cubeCount: insights.cubeCount,
        },
        coverUrls: insights.coverUrls,
      }
    }),
  })
}

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const externalDenial = await forbidExternalUser(user.id)
  if (externalDenial) return externalDenial

  const body = await req.json().catch(() => null)
  const parsed = createProjectSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid input' },
      { status: 400 },
    )
  }

  const requestedTemplateId = parsed.data.templateId ?? null
  const templateSeed =
    requestedTemplateId && parsed.data.graphState === undefined
      ? resolvePowerStudioTemplate(requestedTemplateId)
      : null
  if (requestedTemplateId && parsed.data.graphState === undefined && !templateSeed) {
    return NextResponse.json({ error: `Unknown template: ${requestedTemplateId}` }, { status: 400 })
  }

  let graphState = templateSeed?.graphState ?? DEFAULT_GRAPH_STATE
  if (parsed.data.graphState !== undefined) {
    const graph = parseGraphStateInput(parsed.data.graphState)
    if (!graph.ok) return NextResponse.json({ error: graph.error }, { status: graph.status })
    graphState = graph.state
  }

  const { count } = await supabase
    .from('power_studio_projects')
    .select('id', { count: 'exact', head: true })
    .eq('publisher_id', user.id)
  if ((count ?? 0) >= MAX_PROJECTS_PER_USER) {
    return NextResponse.json(
      { error: `Project limit reached (${MAX_PROJECTS_PER_USER}). Delete an old project first.` },
      { status: 429 },
    )
  }

  const name = parsed.data.name?.trim() || templateSeed?.name || 'Untitled project'
  const { data: project, error } = await supabase
    .from('power_studio_projects')
    .insert({
      publisher_id: user.id,
      name,
      template_id: requestedTemplateId,
      graph_state: graphState,
    })
    .select('id, name, template_id, graph_state, created_at, updated_at')
    .single()

  if (error || !project) {
    console.error('[power-studio] create project failed:', error)
    return NextResponse.json({ error: 'Failed to create project' }, { status: 500 })
  }

  return NextResponse.json(
    {
      project: {
        id: project.id,
        name: project.name,
        templateId: project.template_id,
        graphState: project.graph_state,
        createdAt: project.created_at,
        updatedAt: project.updated_at,
      },
    },
    { status: 201 },
  )
}
