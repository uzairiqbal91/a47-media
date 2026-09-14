/**
 * The search param naming the open content piece (ENG-439 U17, R24a).
 *
 * Its own module so the feed that WRITES it and the excerpt that LINKS to it cannot drift over the
 * spelling — a mismatch here produces a link that silently opens nothing.
 */
export const OPEN_PIECE_PARAM = 'piece'

/** The address of one piece on the surface currently being viewed. */
export function openPieceHref(pathname: string, id: string): string {
  return `${pathname}?${OPEN_PIECE_PARAM}=${encodeURIComponent(id)}`
}

/**
 * Today has no piece viewer. The Library feed does, including on a phone, so a made
 * pick must deep-link there — `/w/{id}?piece=` opens nothing on a phone (that route
 * renders chat only).
 */
export function workspaceLibraryPieceHref(workspaceId: string, contentOutputId: string): string {
  return openPieceHref(`/w/${encodeURIComponent(workspaceId)}/library`, contentOutputId)
}
