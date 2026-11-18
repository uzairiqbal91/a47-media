import type { McCapabilities } from './mc-capabilities'

/**
 * ENG-1073 — the Mission Control client view.
 *
 * An invited client is an allowlisted external user (`getMcCapabilities().kind === 'external'`). They get
 * their own shell with four pages. Staff and owners keep the existing workspace view. Never branch on
 * `actor.via === 'allowlist'`: the owner check short-circuits first, so it is not a role check.
 */
// ENG-2116: `ads` — the brand's ads made in chat (play, download, post).
export const CLIENT_VIEW_SEGMENTS = ['approvals', 'calendar', 'ads', 'channels', 'brand'] as const
export type ClientViewSegment = (typeof CLIENT_VIEW_SEGMENTS)[number]

export function isClientView(capabilities: Pick<McCapabilities, 'kind'>): boolean {
  return capabilities.kind === 'external'
}

/**
 * ENG-2108 — a customer (no Mission Control role) opening a brand they created for themselves gets the
 * same client view, and may approve or reject its posts. Making things stays in chat. Their hidden
 * personal workspace is not a brand. `unknown` capabilities never qualify (a blip is not a role).
 * Access itself is still `resolveWorkspaceActor` (`created_by = actor`), so nobody sees another's brand.
 */
export function isOwnBrandClientView(
  capabilities: Pick<McCapabilities, 'kind'>,
  workspace: { created_by: string; is_personal?: boolean | null; origin?: string | null },
  userId: string,
): boolean {
  // The role first: an invited client's layout passes no workspace row to check (it never needs one).
  return ownBrandOpensFor(capabilities, workspace) && workspace.created_by === userId
}

/**
 * ENG-2142 — whether this viewer can open this own brand in the client view: a customer (role `none`) on a
 * brand made in chat. The one rule for the view and for every link to it (`/dashboard/brands`), so a link
 * is never shown to someone the view would turn away (an invited client, staff, an unknown role).
 */
export function ownBrandOpensFor(
  capabilities: Pick<McCapabilities, 'kind'>,
  workspace: { is_personal?: boolean | null; origin?: string | null },
): boolean {
  return capabilities.kind === 'none' && canOpenOwnBrand(workspace)
}

/**
 * ENG-2109 / ENG-2131 — which of a customer's own workspaces they can open as a brand: one made in chat,
 * never their personal workspace. A creator who is not staff is not enough on its own (an agency
 * workspace whose creator lost staff, or older staging rows, would qualify). The one rule shared by
 * this view and every customer brand list (`listOwnBrands(..., { openableOnly: true })`).
 */
export function canOpenOwnBrand(workspace: { is_personal?: boolean | null; origin?: string | null }): boolean {
  return workspace.is_personal !== true && workspace.origin === 'chat'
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
