/**
 * @vitest-environment node
 *
 * ENG-2304: POST /api/v1/tools/{name} end to end, through the real MCP route: the key is checked by the MCP,
 * the tool runs, and the API answers JSON. Only the database is faked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST, GET } from '@/app/api/v1/tools/[tool]/route'
import { listVoicesText } from '@/lib/mcp/speech'
import { createServiceClient } from '@/lib/supabase/server'

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/api/db-rate-limit', () => ({ checkDbRateLimit: vi.fn(async () => ({ allowed: true })) }))

const PUBLISHER_ID = '11111111-1111-4111-8111-111111111111'
const KEY = 'a47_live_personal-key-personal-key'

function installDatabase({ keyValid }: { keyValid: boolean }) {
  const chain = (data: unknown) => {
    const c: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'is', 'in', 'order', 'limit']) c[method] = () => c
    c.maybeSingle = async () => ({ data, error: null })
    c.single = async () => ({ data, error: null })
    return c
  }
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: (name: string) => {
      if (name === 'api_keys') {
        return chain(keyValid ? { publisher_id: PUBLISHER_ID, scopes: ['media:read', 'media:write'], revoked_at: null } : null)
      }
      if (name === 'publishers') return chain({ is_staff: false })
      return chain(null)
    },
    rpc: async () => ({ data: false, error: null }),
  }) as never)
}

function call(tool: string, body: unknown = {}, authorization: string | null = `Bearer ${KEY}`) {
  return POST(
    new Request(`http://localhost:3000/api/v1/tools/${tool}`, {
      method: 'POST',
      headers: { host: 'localhost:3000', 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ tool }) },
  )
}

beforeEach(() => vi.clearAllMocks())

describe('POST /api/v1/tools/{name} through the MCP (ENG-2304)', () => {
  it('runs list_voices for a valid key and answers the MCP tool text as JSON', async () => {
    installDatabase({ keyValid: true })
    const res = await call('list_voices')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    const body = (await res.json()) as { tool: string; text: string; content: { type: string }[] }
    expect(body.tool).toBe('list_voices')
    expect(body.text).toContain(listVoicesText())
    expect(body.content[0].type).toBe('text')
  })

  it('answers a wrong key with a JSON 401 from the MCP check', async () => {
    installDatabase({ keyValid: false })
    const res = await call('list_voices')
    expect(res.status).toBe(401)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('invalid_token')
  })

  it('answers missing arguments with a JSON 400 from the MCP schema', async () => {
    installDatabase({ keyValid: true })
    const res = await call('start_sound_scene', {})
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { code: string; message: string } }
    expect(body.error.code).toBe('invalid_arguments')
    expect(body.error.message).toContain('prompt')
  })

  it('answers GET with a JSON 405 and Allow: POST', async () => {
    const res = GET(new Request('http://localhost:3000/api/v1/tools/list_voices', { headers: { host: 'localhost:3000' } }))
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('POST')
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('method_not_allowed')
  })
})
