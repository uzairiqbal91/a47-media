import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

export function workbenchTitle(page: string): string {
  return `${page} | A47 Media Workbench`
}

export async function workspaceWorkbenchMetadata(workspaceId: string): Promise<Metadata> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { title: workbenchTitle('Workspace') }

  // Only reads the name for the tab title, so a viewer may see it (ENG-914).
  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { allowViewer: true })
  if (!actor.ok) return { title: workbenchTitle('Workspace') }

  return { title: workbenchTitle(actor.workspace.name) }
}
