/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkDbRateLimit } from '@/lib/api/db-rate-limit'
import { MCP_TOOL_ROLE_REFUSAL_SUFFIX } from '@/lib/mcp/tool-access'
import { API_RATE_LIMIT, callApiTool, rateLimitKey } from '../call-tool'

vi.mock('@/lib/api/db-rate-limit', () => ({ checkDbRateLimit: vi.fn() }))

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
})
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

describe('callApiTool (ENG-2304)', () => {
  it('forwards one tools/call to the MCP with the caller’s own key, and answers its result as JSON', async () => {
    const callMcp = vi.fn(async () => toolResult({ content: [{ type: 'text', text: '40% of this week used.' }], structuredContent: { leftCents: 345 } }))
    const res = await callApiTool(apiRequest('{"x":1}'), 'usage_left', callMcp)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      tool: 'usage_left',
      text: '40% of this week used.',
      content: [{ type: 'text', text: '40% of this week used.' }],
      structuredContent: { leftCents: 345 },
    })
    const forwarded = callMcp.mock.calls[0][0] as Request
    expect(new URL(forwarded.url).pathname).toBe('/api/mcp')
    expect(forwarded.headers.get('authorization')).toBe(`Bearer ${KEY}`)
    expect(forwarded.headers.get('accept')).toContain('text/event-stream')
    expect(await forwarded.json()).toEqual({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'usage_left', arguments: { x: 1 } } })
  })

  it('reads a plain JSON answer as well as a server-sent event, and an empty body as {}', async () => {
    const callMcp = vi.fn(async () => Response.json({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'ok' }] } }))
    const res = await callApiTool(apiRequest(''), 'usage_left', callMcp)
    expect((await res.json()).text).toBe('ok')
    expect((await (callMcp.mock.calls[0][0] as Request).json()).params.arguments).toEqual({})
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

  it('counts calls per key, by a hash of the key, and answers 429 with Retry-After past the limit', async () => {
    vi.mocked(checkDbRateLimit).mockResolvedValue({ allowed: false, retryAfterSec: 17, window: API_RATE_LIMIT })
    const callMcp = vi.fn()
    const res = await callApiTool(apiRequest(), 'usage_left', callMcp)
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('17')
    expect((await errorOf(res)).error.code).toBe('rate_limited')
    expect(callMcp).not.toHaveBeenCalled()
    expect(checkDbRateLimit).toHaveBeenCalledWith(rateLimitKey(KEY), [{ windowSeconds: 60, max: 60 }])
    expect(rateLimitKey(KEY)).not.toContain(KEY)
    expect(rateLimitKey(KEY).length).toBeLessThanOrEqual(200)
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
    const scope = await callApiTool(apiRequest(), 'start_image', async () => Response.json({ error: 'insufficient_scope' }, { status: 403 }))
    expect(scope.status).toBe(403)
    expect((await errorOf(scope)).error.code).toBe('insufficient_scope')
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
