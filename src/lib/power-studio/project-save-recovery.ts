/** A project PATCH that never answers. Longer than a normal save, shorter than the shared debounce wait. */
export const PROJECT_SAVE_TIMEOUT_MS = 45_000

export type ProjectSaveBody = { graphState: unknown } | { name: string }

export type SeenProject = {
  updatedAt: string
  name: string
  graphState: unknown
}

/** What to do after a save request timed out, so the next save is not a false 409. */
export type SaveTimeoutRecovery = { kind: 'retry' } | { kind: 'landed'; updatedAt: string } | { kind: 'conflict' }

/**
 * The timed-out request may still have been written.
 * Same `updatedAt` means it did not land, so the next edit can retry.
 * A matching graph or name means it did land, so the tab keeps that `updatedAt`.
 * Anything else was written by someone else.
 */
export function recoverProjectSave(
  seenUpdatedAt: string | null,
  sent: ProjectSaveBody,
  current: SeenProject,
): SaveTimeoutRecovery {
  if (current.updatedAt === seenUpdatedAt) return { kind: 'retry' }
  const landed =
    'graphState' in sent
      ? JSON.stringify(current.graphState) === JSON.stringify(sent.graphState)
      : current.name === sent.name
  if (landed) return { kind: 'landed', updatedAt: current.updatedAt }
  return { kind: 'conflict' }
}

export function isRequestTimeout(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const name = (error as { name?: unknown }).name
  return name === 'TimeoutError' || name === 'AbortError'
}
