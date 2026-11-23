/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkDbRateLimit } from '@/lib/api/db-rate-limit'
import { authenticatePersonalApiKey } from '@/lib/api/v1/api-key-auth'
import { LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { CANNOT_SPEND, RECONNECT_FOR_WRITE } from '@/lib/mcp/start-media'
import { MCP_TOOL_ROLE_REFUSAL_SUFFIX } from '@/lib/mcp/tool-access'
import { API_RATE_LIMIT, callApiTool, rateLimitBucket } from '../call-tool'

vi.mock('@/lib/api/db-rate-limit', () => ({ checkDbRateLimit: vi.fn() }))
vi.mock('@/lib/api/v1/api-key-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/v1/api-key-auth')>()),
  authenticatePersonalApiKey: vi.fn(),
}))

const KEY_HASH = 'f'.repeat(64)

const KEY = 'a47_live_testkeytestkeytestkey'

function apiRequest(body: string | null = '{}', authorization: string | null = `Bearer ${KEY}`) {
  return new Request('https://a47media.com/api/v1/tools/usage_left', {
    method: 'POST',
    headers: { host: 'a47media.com', 'x-forwarded-proto': 'https', ...(authorization ? { authorization } : {}) },
    body,
  })
}

function sse(message: unknown, status = 200) {
  return new Response(`event: message\ndata: ${JSON.stringify(message)}\n\n`, {
    status,
    headers: { 'content-type': 'text/event-stream' },
  })
}

function toolResult(result: Record<string, unknown>) {
  return sse({ jsonrpc: '2.0', id: 1, result })
}

async function errorOf(res: Response) {
  return (await res.json()) as { error: { code: string; message: string; hint: string; docs: string } }
}

beforeEach(() => {
  vi.mocked(checkDbRateLimit).mockResolvedValue({ allowed: true })
  vi.mocked(authenticatePersonalApiKey).mockResolvedValue({ publisherId: '11111111-1111-4111-8111-111111111111', scopes: ['media:read', 'media:write'], keyHash: KEY_HASH } as never)
})
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

describe('callApiTool (ENG-2304)', () => {
  it('forwards one tools/call to the MCP with the caller’s own key, and answers its result as JSON', async () => {
    const callMcp = vi.fn(async (_request: Request) => toolResult({ content: [{ type: 'text', text: '40% of this week used.' }], structuredContent: { leftCents: 345 } }))
    const res = await callApiTool(apiRequest('{"x":1}'), 'usage_left', callMcp)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      tool: 'usage_left',
      text: '40% of this week used.',
      content: [{ type: 'text', text: '40% of this week used.' }],
      structuredContent: { leftCents: 345 },
    })
    const forwarded = callMcp.mock.calls[0][0]
    expect(new URL(forwarded.url).pathname).toBe('/api/mcp')
    expect(forwarded.headers.get('authorization')).toBe(`Bearer ${KEY}`)
    expect(forwarded.headers.get('accept')).toContain('text/event-stream')
    expect(await forwarded.json()).toEqual({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'usage_left', arguments: { x: 1 } } })
  })

  it('reads a plain JSON answer as well as a server-sent event, and an empty body as {}', async () => {
    const callMcp = vi.fn(async (_request: Request) => Response.json({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'ok' }] } }))
    const res = await callApiTool(apiRequest(''), 'usage_left', callMcp)
    expect((await res.json()).text).toBe('ok')
    expect((await callMcp.mock.calls[0][0].json()).params.arguments).toEqual({})
  })

  it('refuses an unknown, chat-only or staff-only tool before anything else', async () => {
    const callMcp = vi.fn()
    for (const tool of ['nope', 'pick_reference', 'show_media_gallery', 'search_ad_library', 'post_it']) {
      const res = await callApiTool(apiRequest(), tool, callMcp)
      expect(res.status, tool).toBe(404)
      expect((await errorOf(res)).error.code).toBe('unknown_tool')
    }
    expect(callMcp).not.toHaveBeenCalled()
    expect(checkDbRateLimit).not.toHaveBeenCalled()
  })

  it('opens the brand tools only while brands are open to customers', async () => {
    const callMcp = vi.fn(async () => toolResult({ content: [{ type: 'text', text: 'done' }] }))
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    expect((await callApiTool(apiRequest(), 'add_brand', callMcp)).status).toBe(404)
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    expect((await callApiTool(apiRequest(), 'add_brand', callMcp)).status).toBe(200)
  })

  it('asks for a key with a JSON 401 and a hint', async () => {
    const res = await callApiTool(apiRequest('{}', null), 'usage_left', vi.fn())
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain('Bearer')
    const { error } = await errorOf(res)
    expect(error.code).toBe('unauthorized')
    expect(error.hint).toContain('Settings → API & MCP')
    expect(error.docs).toBe('https://a47media.com/developers#api')
  })

  it('counts calls per verified key, by the key hash, and answers 429 with Retry-After past the limit', async () => {
    vi.mocked(checkDbRateLimit).mockResolvedValue({ allowed: false, retryAfterSec: 17, window: API_RATE_LIMIT })
    const callMcp = vi.fn()
    const res = await callApiTool(apiRequest(), 'usage_left', callMcp)
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('17')
    expect((await errorOf(res)).error.code).toBe('rate_limited')
    expect(callMcp).not.toHaveBeenCalled()
    const bucket = `public-api:key:${KEY_HASH.slice(0, 40)}`
    expect(checkDbRateLimit).toHaveBeenCalledWith(bucket, [{ windowSeconds: 60, max: 60 }])
    expect(await rateLimitBucket(KEY, 'https://a47media.com')).toBe(bucket)
    expect(bucket).not.toContain(KEY)
  })

  it('answers a key that is not live with 401, without counting it or calling the MCP', async () => {
    vi.mocked(authenticatePersonalApiKey).mockResolvedValue(null)
    const callMcp = vi.fn()
    const res = await callApiTool(apiRequest(), 'usage_left', callMcp)
    expect(res.status).toBe(401)
    expect((await errorOf(res)).error.code).toBe('invalid_token')
    expect(checkDbRateLimit).not.toHaveBeenCalled()
    expect(callMcp).not.toHaveBeenCalled()
  })

  it('reads Authorization the way the MCP does, and forwards it in one form', async () => {
    for (const header of ['Bearer  two-spaces', 'Bearer', 'Basic abc', `Bearer ${KEY} extra`]) {
      const res = await callApiTool(apiRequest('{}', header), 'usage_left', vi.fn())
      expect(res.status, header).toBe(401)
      expect((await errorOf(res)).error.code).toBe('unauthorized')
    }
    const callMcp = vi.fn(async (_request: Request) => toolResult({ content: [{ type: 'text', text: 'ok' }] }))
    await callApiTool(apiRequest('{}', `bearer ${KEY}`), 'usage_left', callMcp)
    expect(callMcp.mock.calls[0][0].headers.get('authorization')).toBe(`Bearer ${KEY}`)
  })

  it('maps the MCP refusals that come back as plain text to 403, and its server error to 502', async () => {
    const answer = (text: string) => async () => toolResult({ content: [{ type: 'text', text }] })
    const reconnect = await callApiTool(apiRequest(), 'start_image', answer(RECONNECT_FOR_WRITE))
    expect(reconnect.status).toBe(403)
    expect((await errorOf(reconnect)).error.code).toBe('insufficient_scope')
    const cannot = await callApiTool(apiRequest(), 'start_image', answer(CANNOT_SPEND))
    expect(cannot.status).toBe(403)
    expect((await errorOf(cannot)).error.code).toBe('tool_not_allowed')
    const broken = await callApiTool(apiRequest(), 'get_generation_link', async () => toolResult({ isError: true, content: [{ type: 'text', text: LINK_SERVER_ERROR }] }))
    expect(broken.status).toBe(502)
    expect((await errorOf(broken)).error.code).toBe('server_error')
  })

  it('warns against a blind retry when a tool that spends gave an unreadable answer', async () => {
    const spend = await callApiTool(apiRequest(), 'start_image', async () => new Response('not json'))
    expect((await errorOf(spend)).error.hint).toContain('same idempotencyKey')
    const free = await callApiTool(apiRequest(), 'usage_left', async () => new Response('not json'))
    expect((await errorOf(free)).error.hint).toBe('Try again in a minute.')
  })

  it('rejects a body that is not a JSON object', async () => {
    for (const body of ['[1]', 'nope', '"text"', 'null']) {
      const res = await callApiTool(apiRequest(body), 'usage_left', vi.fn())
      expect(res.status, body).toBe(400)
      expect((await errorOf(res)).error.code).toBe('invalid_body')
    }
  })

  it('turns the MCP auth answers into JSON 401 and 403', async () => {
    const unauthorized = await callApiTool(apiRequest(), 'usage_left', async () => Response.json({ error: 'invalid_token' }, { status: 401 }))
    expect(unauthorized.status).toBe(401)
    expect((await errorOf(unauthorized)).error.code).toBe('invalid_token')
    const scope = await callApiTool(apiRequest(), 'start_image', async () =>
      Response.json({ error: 'insufficient_scope', error_description: 'Creating media needs media:write' }, { status: 403 }))
    expect(scope.status).toBe(403)
    const { error } = await errorOf(scope)
    expect(error.code).toBe('insufficient_scope')
    expect(error.message).toBe('Creating media needs media:write')
  })

  it('maps a refused, invalid or failed tool to 403, 400 and 422, keeping the tool text', async () => {
    const refused = await callApiTool(apiRequest(), 'usage_left', async () =>
      toolResult({ isError: true, content: [{ type: 'text', text: `usage_left ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}` }] }))
    expect(refused.status).toBe(403)
    expect((await errorOf(refused)).error.code).toBe('tool_not_allowed')

    const invalid = await callApiTool(apiRequest(), 'start_image', async () =>
      toolResult({ isError: true, content: [{ type: 'text', text: 'Input validation error: Invalid arguments for tool start_image: prompt: Invalid input: expected string, received undefined' }] }))
    expect(invalid.status).toBe(400)
    expect((await errorOf(invalid)).error.code).toBe('invalid_arguments')

    const rpcInvalid = await callApiTool(apiRequest(), 'start_image', async () => sse({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'bad' } }))
    expect(rpcInvalid.status).toBe(400)

    const failed = await callApiTool(apiRequest(), 'start_image', async () =>
      toolResult({ isError: true, content: [{ type: 'text', text: 'Not enough usage left. This image needs $0.14.' }] }))
    expect(failed.status).toBe(422)
    const body = (await failed.json()) as { error: { code: string; message: string }; text: string }
    expect(body.error.code).toBe('tool_error')
    expect(body.error.message).toBe('Not enough usage left. This image needs $0.14.')
    expect(body.text).toBe('Not enough usage left. This image needs $0.14.')
  })

  it('answers 502 when the MCP fails or answers something unreadable', async () => {
    for (const answer of [new Response('boom', { status: 500 }), new Response('not json', { status: 200 })]) {
      const res = await callApiTool(apiRequest(), 'usage_left', async () => answer)
      expect(res.status).toBe(502)
      expect((await errorOf(res)).error.code).toBe('server_error')
    }
  })
})
