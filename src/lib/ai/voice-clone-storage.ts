export const PRIVATE_VOICE_CLONE_BUCKET = 'voice-clone-samples'
export const LEGACY_VOICE_CLONE_BUCKET = 'voice-samples'
const MAX_PROVIDER_SIGNED_URL_SECONDS = 10 * 60

type StorageErrorBody = {
  code?: unknown
  message?: unknown
  resource?: unknown
  signedURL?: unknown
}

function errorBody(value: unknown): StorageErrorBody | null {
  if (!value || typeof value !== 'object') return null
  return value as StorageErrorBody
}

export async function createVoiceCloneProviderSignedUrl(
  clone: { id: string; ref_audio_bucket: string; ref_audio_path: string },
  expiresInSeconds = MAX_PROVIDER_SIGNED_URL_SECONDS,
): Promise<string> {
  if (clone.ref_audio_bucket !== PRIVATE_VOICE_CLONE_BUCKET) {
    throw new Error('Voice clone provider URLs require the private bucket')
  }
  if (!clone.ref_audio_path) throw new Error('Voice clone sample path is required')
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds <= 0 || expiresInSeconds > MAX_PROVIDER_SIGNED_URL_SECONDS) {
    throw new Error('Voice clone provider URLs may be valid for at most 10 minutes')
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceKey) throw new Error('Supabase storage signing is not configured')

  const storageUrl = `${supabaseUrl.replace(/\/$/, '')}/storage/v1`
  const encodedObjectPath = clone.ref_audio_path.split('/').map(encodeURIComponent).join('/')
  const response = await fetch(
    `${storageUrl}/object/sign/${encodeURIComponent(clone.ref_audio_bucket)}/${encodedObjectPath}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${serviceKey}`,
        'apikey': serviceKey,
      },
      body: JSON.stringify({ expiresIn: expiresInSeconds }),
    },
  )
  const text = await response.text().catch(() => '')
  let body: unknown = text
  try { body = JSON.parse(text) } catch { /* malformed storage responses are fatal */ }
  const signedPath = errorBody(body)?.signedURL
  if (!response.ok || typeof signedPath !== 'string' || !signedPath.startsWith('/')) {
    const code = errorBody(body)?.code ?? 'unstructured'
    throw new Error(`Clone sample signing failed (${response.status}, ${String(code)})`)
  }
  return `${storageUrl}${signedPath}`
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
