/**
 * Resolve (or create) a workspace's brand kit id, client-side.
 *
 * Extracted from `BrandSources` in ENG-404 U2 when the website field moved into Basics: two
 * surfaces now start a brand-kit ingest — Sources for Instagram/YouTube, Basics for the client's
 * website — and they must resolve the same kit the same way. A second hand-rolled copy would drift
 * the moment one of them learned about a new kit-creation precondition.
 *
 * Returns `null` when the kit can neither be found nor created; every caller must handle that
 * rather than passing `null` into an ingest URL.
 */
export async function ensureBrandKitId(workspaceId: string): Promise<string | null> {
  const existing = await fetch(`/api/w/${workspaceId}/brand-kit`)
  if (existing.ok) {
    const data = await existing.json()
    if (data.brandKit?.id) return data.brandKit.id as string
  }
  // No kit yet — create a minimal one so the mirrored assets have a parent to hang off.
  const created = await fetch(`/api/w/${workspaceId}/brand-kit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  if (created.ok) {
    const data = await created.json()
    return (data.brandKit?.id as string) ?? null
  }
  return null
}
