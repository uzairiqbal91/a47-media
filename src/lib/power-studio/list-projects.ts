import { createClient } from '@/lib/supabase/server'
import { extractProjectListInsights, type ProjectPreviewEdge, type ProjectPreviewNode } from '@/lib/power-studio/project-list-insights'

export type PowerStudioProjectListItem = {
  id: string
  name: string
  templateId: string | null
  createdAt: string
  updatedAt: string
  preview: {
    nodes: ProjectPreviewNode[]
    edges: ProjectPreviewEdge[]
    cubeCount: number
  }
  coverUrls: string[]
}

export type PowerStudioProjectListResult =
  | { ok: true; projects: PowerStudioProjectListItem[] }
  | { ok: false; status: 401 | 500; error: string }

export async function listPowerStudioProjects(): Promise<PowerStudioProjectListResult> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, status: 401, error: 'Unauthorized' }

  const { data, error } = await supabase
    .from('power_studio_projects')
    .select('id, name, template_id, graph_state, created_at, updated_at')
    .eq('publisher_id', user.id)
    .order('updated_at', { ascending: false })

  if (error) {
    console.error('[power-studio] list projects failed:', error)
    return { ok: false, status: 500, error: 'Failed to load projects' }
  }

  return {
    ok: true,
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
  }
}
