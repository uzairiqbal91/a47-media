import { cache } from 'react'
import { notFound, redirect } from 'next/navigation'
import { createServiceClient } from '@/lib/supabase/server'
import { getRequestAuth } from '@/lib/auth/request-auth'
import { getMcCapabilities, type McCapabilities } from './mc-capabilities'
import { isClientView, isOwnBrandClientView } from './client-view'
import { guestOwnAccountEnabled } from './guest-own-account'
import { isGuestOwnBrandView } from './guest-own-brand-view'
import { resolveWorkspaceActorForRender } from './render-workspace-actor'

/**
 * ENG-1073 — server-side gates for the Mission Control client view.
 *
 * Layouts and pages render in parallel and a layout cannot see the pathname, so every client page
 * checks for itself. `getViewerCapabilities` is cached per request, so the layout and the page share
 * one capability lookup.
 */
export const getViewerCapabilities = cache(async (userId: string): Promise<McCapabilities> => {
  return getMcCapabilities(await createServiceClient(), userId)
})

/** ENG-1219 — the same Auth answer the layout already asked for in this request. */
async function currentUserId(): Promise<string | null> {
  const { user } = await getRequestAuth()
  return user?.id ?? null
}

/**
 * ENG-2108 — a customer on a brand they created for themselves. The same request-cached access read
 * the layout made (`resolveWorkspaceActor`), so this adds no query. A failed read fails closed.
 */
async function isOwnBrandViewer(workspaceId: string, userId: string, capabilities: McCapabilities): Promise<boolean> {
  if (capabilities.kind !== 'none') return false
  const actor = await resolveWorkspaceActorForRender(workspaceId, userId)
  if (!actor.ok) {
    if (actor.reason === 'infra_error') throw new Error('Unable to verify workspace access')
    return false
  }
  return isOwnBrandClientView(capabilities, actor.workspace, userId)
}

/** ENG-2365 — an invited client on a brand of their own. Off, no read is made. */
async function isGuestOwnBrandViewer(workspaceId: string, userId: string, capabilities: McCapabilities): Promise<boolean> {
  if (!guestOwnAccountEnabled()) return false
  const actor = await resolveWorkspaceActorForRender(workspaceId, userId)
  if (!actor.ok) {
    if (actor.reason === 'infra_error') throw new Error('Unable to verify workspace access')
    return false
  }
  return isGuestOwnBrandView(actor.client, capabilities, actor.workspace, userId)
}

/**
 * For the client-only pages (approvals, calendar, channels). Invited clients, and customers on their
 * own brand (ENG-2108), get the page. Staff and agency owners are sent back to the workspace they know.
 * A lookup failure fails closed, and a client on another company's workspace gets the same 404 as the
 * layout gives them. ENG-2365: with the guest switch on, a client also gets a brand of their own.
 */
export async function requireClientViewer(workspaceId: string): Promise<{ userId: string; capabilities: McCapabilities; guestOwnBrand?: true }> {
  const userId = await currentUserId()
  if (!userId) redirect('/auth/login')
  const capabilities = await getViewerCapabilities(userId)
  if (capabilities.kind === 'unknown') throw new Error('Unable to verify workspace access')
  if (isClientView(capabilities)) {
    if (capabilities.workspaceIds.includes(workspaceId)) return { userId, capabilities }
    if (await isGuestOwnBrandViewer(workspaceId, userId, capabilities)) return { userId, capabilities, guestOwnBrand: true }
    notFound()
  }
  if (await isOwnBrandViewer(workspaceId, userId, capabilities)) return { userId, capabilities }
  redirect(`/w/${workspaceId}`)
}

/**
 * For the staff entry pages (chat + feed, library, connectors). A client is redirected to the client
 * page before anything staff-only renders; everyone else falls through to the existing page.
 */
export async function redirectClientViewer(workspaceId: string, target: 'approvals' | 'channels', search = ''): Promise<void> {
  const userId = await currentUserId()
  if (!userId) return
  const capabilities = await getViewerCapabilities(userId)
  if (isClientView(capabilities) || (await isOwnBrandViewer(workspaceId, userId, capabilities))) {
    redirect(`/w/${workspaceId}/${target}${search}`)
  }
}
