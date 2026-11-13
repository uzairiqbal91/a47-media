/** The lasting Check link path. `libraryCheckUrl` adds the request host. Automation links add the app origin. */
const ITEM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function libraryCheckPath(id: string): string | null {
  if (!ITEM_ID.test(id)) return null
  return `/dashboard/library?item=${id}`
}
