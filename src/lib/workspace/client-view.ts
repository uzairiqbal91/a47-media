import type { McCapabilities } from './mc-capabilities'

/**
 * ENG-1073 — the Mission Control client view.
 *
 * An invited client is an allowlisted external user (`getMcCapabilities().kind === 'external'`). They get
 * their own shell with four pages. Staff and owners keep the existing workspace view. Never branch on
 * `actor.via === 'allowlist'`: the owner check short-circuits first, so it is not a role check.
 */
export const CLIENT_VIEW_SEGMENTS = ['approvals', 'calendar', 'channels', 'brand'] as const
export type ClientViewSegment = (typeof CLIENT_VIEW_SEGMENTS)[number]

export function isClientView(capabilities: Pick<McCapabilities, 'kind'>): boolean {
  return capabilities.kind === 'external'
}

/**
 * Where a client should be sent from `pathname`, or null when the page belongs to the client view.
 * `/connectors` maps to `/channels` and keeps its query so an OAuth return still lands with its result.
 * Every other workspace page (chat, library, today, automations, config, video) goes to Approvals.
 */
export function clientViewRedirect(pathname: string, workspaceId: string, search = ''): string | null {
  const base = `/w/${workspaceId}`
  if (pathname !== base && !pathname.startsWith(`${base}/`)) return `${base}/approvals`
  const segment = pathname.slice(base.length).split('/').filter(Boolean)[0] ?? ''
  if ((CLIENT_VIEW_SEGMENTS as readonly string[]).includes(segment)) return null
  if (segment === 'connectors') return `${base}/channels${search && !search.startsWith('?') ? `?${search}` : search}`
  return `${base}/approvals`
}
