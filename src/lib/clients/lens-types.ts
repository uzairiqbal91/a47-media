/**
 * Shared lens-version shape for the client onboarding pipeline.
 *
 * This is the shape `getCurrentLensVersion` (`./lens-persistence.ts`) returns, narrowed
 * to what the pipeline UI actually reads. It is declared here rather than exported from
 * the persistence module so a client component can import the type without pulling a
 * server module — the same split `./editorial-guideline-types.ts` makes.
 *
 * It lived on `ClientDetailLayout` until 2026-07-25, which meant five live components
 * and two test files imported a type from a module no route rendered. That layout is
 * gone; this is its home now.
 */
export interface LensVersionLite {
  lensId: string
  versionId: string
  versionNumber: number
  jsonPayload: Record<string, unknown>
}
