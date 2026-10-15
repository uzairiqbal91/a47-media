/**
 * ENG-1332 — whose cloned voice a brand's voice list is showing. Brand Setup used to list a
 * staffer's personal clones under "This client's own voice".
 *
 * `client`: recorded for this workspace. `you`: the signed-in staffer's own. `teammate`: another
 * staffer's own clone that this brand uses.
 */
export type CloneOwner = 'client' | 'you' | 'teammate'

export function cloneOwner(row: { client_workspace_id: string | null; publisher_id: string }, workspaceId: string, userId: string): CloneOwner {
  if (row.client_workspace_id === workspaceId) return 'client'
  return row.publisher_id === userId ? 'you' : 'teammate'
}
