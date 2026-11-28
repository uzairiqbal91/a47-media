/**
 * ENG-2450 — what a refused workspace check says, in one place for the tool executor and the MCP desk
 * tools. `workspace_not_found` and `not_authorized` stay one sentence, so a stranger cannot tell a
 * missing workspace from someone else's. `not_onboarded` is only returned after authorization passes
 * (`resolveWorkspaceActor`), so naming the brand and what is left to do leaks nothing.
 */
import { mcpWorkspaceLockedRefusal, WORKSPACE_LOCKED_REFUSAL } from '@/lib/clients/onboarding-copy'
import type { WorkspaceActorResult } from '@/lib/workspace/resolve-workspace-actor'

export const NO_WORKSPACE_ACCESS = 'Workspace not found or access denied.'
export const WORKSPACE_CHECK_FAILED = 'Workspace access check failed. Try again.'

/**
 * `surface: 'mcp'` is a chat caller: it is told to finish the brand voice with set_up_brand_voice. A
 * brand made in chat (`origin: 'chat'`) is finished the same way, so Mission Control callers get that
 * wording for it too; other brands keep the Mission Control sentence.
 */
export function workspaceRefusalMessage(
  actor: Exclude<WorkspaceActorResult, { ok: true }>,
  surface?: 'mcp',
): string {
  if (actor.reason === 'infra_error') return WORKSPACE_CHECK_FAILED
  if (actor.reason === 'not_onboarded') {
    return surface === 'mcp' || actor.workspace.origin === 'chat'
      ? mcpWorkspaceLockedRefusal(actor.workspace.name)
      : WORKSPACE_LOCKED_REFUSAL
  }
  return NO_WORKSPACE_ACCESS
}
