export const PRIVATE_VOICE_CLONE_BUCKET = 'voice-clone-samples'
export const LEGACY_VOICE_CLONE_BUCKET = 'voice-samples'

type StorageErrorBody = {
  code?: unknown
  message?: unknown
  resource?: unknown
}

function errorBody(value: unknown): StorageErrorBody | null {
  if (!value || typeof value !== 'object') return null
  return value as StorageErrorBody
}

/**
 * A delete is idempotently complete only when Storage names this exact object.
 * Bucket failures, proxy/gateway 404s, and another object's NoSuchKey all retain
 * the tombstone so an operator can retry without losing cleanup coordinates.
 */
export function isExactVoiceCloneObjectMissing(
  status: number,
  body: unknown,
  bucket: string,
  path: string,
): boolean {
  const value = errorBody(body)
  if (!value || status !== 404) return false
  const exactResource = value.resource === path || value.resource === `${bucket}/${path}`
  return value.code === 'NoSuchKey'
    && value.message === 'Object not found'
    && exactResource
}

export async function deleteVoiceCloneSample(
  bucket: string,
  path: string,
  signal?: AbortSignal,
): Promise<void> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceKey) throw new Error('Supabase storage cleanup is not configured')

  const response = await fetch(
    `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/${encodeURIComponent(bucket)}`,
    {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${serviceKey}`,
        'apikey': serviceKey,
      },
      body: JSON.stringify({ prefixes: [path] }),
      signal,
    },
  )
  if (response.ok) return

  const text = await response.text().catch(() => '')
  let body: unknown = text
  try { body = JSON.parse(text) } catch { /* proxy/gateway responses are intentionally fatal */ }
  if (isExactVoiceCloneObjectMissing(response.status, body, bucket, path)) return
  const code = errorBody(body)?.code ?? 'unstructured'
  throw new Error(`Clone sample delete failed (${response.status}, ${String(code)})`)
}
