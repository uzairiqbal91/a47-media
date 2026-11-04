/**
 * ENG-1908 (prod, 5 Nov: a painted Fix-slides slide was thrown away over one "HTTP 504 error" upload) —
 * a server-side storage failure is tried once more; a refusal is not.
 */
import { describe, expect, it, vi } from 'vitest'

import { isRetryableStorageError, uploadWithRetry } from '@/lib/storage/upload-retry'

const clientWith = (results: Array<{ error: { message: string; status?: number } | null }>) => {
  const upload = vi.fn()
  for (const result of results) upload.mockResolvedValueOnce(result)
  return { client: { storage: { from: () => ({ upload }) } } as never, upload }
}
const noWait = async () => {}

describe('which storage errors are worth one more try', () => {
  it('a gateway timeout, a 5xx or a dropped connection; never a refusal', () => {
    expect(isRetryableStorageError({ message: 'HTTP 504 error' })).toBe(true)
    expect(isRetryableStorageError({ message: 'Bad Gateway', status: 502 })).toBe(true)
    expect(isRetryableStorageError({ message: 'fetch failed' })).toBe(true)
    expect(isRetryableStorageError({ message: 'request timed out' })).toBe(true)
    expect(isRetryableStorageError({ message: 'The object exceeded the maximum allowed size', status: 413 })).toBe(false)
    expect(isRetryableStorageError({ message: 'new row violates row-level security policy', statusCode: 403 })).toBe(false)
    expect(isRetryableStorageError({ message: 'mime type not supported' })).toBe(false)
    expect(isRetryableStorageError(null)).toBe(false)
  })
})

describe('uploadWithRetry', () => {
  it('a 504 then a success: stored, after one retry', async () => {
    const { client, upload } = clientWith([{ error: { message: 'HTTP 504 error' } }, { error: null }])
    await expect(uploadWithRetry(client, 'A47', 'p.png', Buffer.from('x'), { contentType: 'image/png', upsert: true }, noWait)).resolves.toEqual({ error: null, retried: true })
    expect(upload).toHaveBeenCalledTimes(2)
  })
  it('a refusal is returned at once, never retried', async () => {
    const { client, upload } = clientWith([{ error: { message: 'too big', status: 413 } }])
    await expect(uploadWithRetry(client, 'A47', 'p.png', Buffer.from('x'), {}, noWait)).resolves.toMatchObject({ error: { message: 'too big' }, retried: false })
    expect(upload).toHaveBeenCalledTimes(1)
  })
  it('two server failures: the second error is returned (one retry only)', async () => {
    const { client, upload } = clientWith([{ error: { message: 'HTTP 504 error' } }, { error: { message: 'HTTP 503 error' } }])
    await expect(uploadWithRetry(client, 'A47', 'p.png', Buffer.from('x'), {}, noWait)).resolves.toMatchObject({ error: { message: 'HTTP 503 error' }, retried: true })
    expect(upload).toHaveBeenCalledTimes(2)
  })
})
