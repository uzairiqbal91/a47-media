/**
 * Storage paths a saved Power Studio canvas points at (ENG-1361).
 * Upload blocks store Supabase object URLs (public-shaped or signed) somewhere in graph_state;
 * we scan the whole JSON so new node fields are covered without a schema change.
 */
export function canvasUploadPaths(graphState: unknown, bucket: string): string[] {
  const text = typeof graphState === 'string' ? graphState : JSON.stringify(graphState ?? null)
  const pattern = new RegExp(`/${bucket}/([^/?#"\\s]+/uploads/[^/?#"\\s]+)`, 'g')
  const paths: string[] = []
  for (const match of text.matchAll(pattern)) {
    try {
      paths.push(decodeURIComponent(match[1]))
    } catch {
      paths.push(match[1])
    }
  }
  return paths
}
