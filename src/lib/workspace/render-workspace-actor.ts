import { cache } from 'react'
import { resolveWorkspaceActor } from './resolve-workspace-actor'

/**
 * ENG-1219 — {@link resolveWorkspaceActor} for READ-ONLY server rendering, once per request.
 *
 * The workspace layout, its tab title and the Brand page each resolved the same actor for the same
 * request (owner / staff / allowlist, up to four database calls each). They now share one answer.
 * The check itself is unchanged; React `cache` only remembers it for the rest of this request.
 *
 * Never use this before a side effect. Side-effecting routes and tools must call
 * `resolveWorkspaceActor` again right before they act, so a revoked staff flag or allowlist entry
 * takes effect at once.
 */
export const resolveWorkspaceActorForRender = cache((workspaceId: string, actorUserId: string) =>
  resolveWorkspaceActor(workspaceId, actorUserId),
)
