/** Provenance keys stored on `content_output_posts.payload`. No migration. */

export function isPostizPostPayload(payload?: Record<string, unknown> | null): boolean {
  if (!payload) return false
  if (payload.provider === 'postiz') return true
  return typeof payload.postiz_post_id === 'string' && Boolean(payload.postiz_post_id)
}

export function isPostformePostPayload(
  externalId: string | null | undefined,
  payload?: Record<string, unknown> | null,
): boolean {
  if (payload && typeof payload.postforme_post_id === 'string' && payload.postforme_post_id) return true
  if (isPostizPostPayload(payload)) return false
  return Boolean(externalId?.startsWith('sp_'))
}
