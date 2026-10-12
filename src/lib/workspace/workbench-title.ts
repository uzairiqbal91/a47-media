import type { Metadata } from 'next'
import { getRequestAuth } from '@/lib/auth/request-auth'
import { resolveWorkspaceActorForRender } from '@/lib/workspace/render-workspace-actor'

export function workbenchTitle(page: string): string {
  return `${page} | A47 Media Workbench`
}

/**
 * The browser tab title for a workspace page. ENG-1219: shares the request's Auth call and actor
 * check with the workspace layout instead of repeating both.
 */
export async function workspaceWorkbenchMetadata(workspaceId: string): Promise<Metadata> {
  const { user } = await getRequestAuth()
  if (!user) return { title: workbenchTitle('Workspace') }

  const actor = await resolveWorkspaceActorForRender(workspaceId, user.id)
  if (!actor.ok) return { title: workbenchTitle('Workspace') }

  return { title: workbenchTitle(actor.workspace.name) }
}
