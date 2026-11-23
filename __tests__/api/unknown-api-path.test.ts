/**
 * @vitest-environment node
 *
 * ENG-2304: an /api path no route answers gets a JSON 404, not the HTML not-found page.
 */
import { describe, expect, it } from 'vitest'
import { DELETE, GET, OPTIONS, POST } from '@/app/api/[[...path]]/route'

describe('unknown /api paths', () => {
  it('answer every method with a JSON 404 that says where to look', async () => {
    for (const handler of [GET, POST, DELETE, OPTIONS]) {
      const res = handler(new Request('https://a47media.com/api/does-not-exist', { headers: { host: 'a47media.com' } }))
      expect(res.status).toBe(404)
      expect(res.headers.get('content-type')).toContain('application/json')
      const { error } = (await res.json()) as { error: { code: string; message: string; hint: string; docs: string } }
      expect(error.code).toBe('not_found')
      expect(error.message).toContain('/api/does-not-exist')
      expect(error.hint).toContain('https://a47media.com/openapi.json')
      expect(error.docs).toBe('https://a47media.com/developers#api')
    }
  })
})
