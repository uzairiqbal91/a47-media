// ENG-2304: POST /api/v1/tools/{name} runs the MCP tool of that name for the caller. It forwards one JSON-RPC
// `tools/call` to the MCP route with the caller's own token, so the MCP decides everything that matters: who
// the key belongs to, whether the tool is open to them, whether the key may spend, the quote and the charge.
// This file checks the request, verifies the token once so only real keys are counted against the per-key
// limit, and turns the MCP answer into JSON with HTTP status codes and the API error shape (errors.ts).
import { checkDbRateLimit } from '@/lib/api/db-rate-limit'
import { authenticatePersonalApiKey } from '@/lib/api/v1/api-key-auth'
import { LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { jwtLooksLike } from '@/lib/mcp/oauth/scopes'
import { verifyMcpOAuthAccessToken } from '@/lib/mcp/oauth/verify'
import { CANNOT_SPEND, RECONNECT_FOR_WRITE } from '@/lib/mcp/start-media'
import { MCP_TOOL_ROLE_REFUSAL_SUFFIX } from '@/lib/mcp/tool-access'
import { requestOrigin } from '@/lib/net/request-origin'
import { API_RATE_LIMIT } from './constants'
import { apiError } from './errors'
import { isApiTool, toolSpends } from './tools'

export { API_RATE_LIMIT } from './constants'

type McpCall = (request: Request) => Promise<Response>

type ContentBlock = { type?: string; text?: string; [key: string]: unknown }
type ToolPayload = {
  result?: { isError?: boolean; content?: ContentBlock[]; structuredContent?: Record<string, unknown> }
  error?: { code?: number; message?: string }
}

const KEY_HINT = 'Send Authorization: Bearer <your a47_live_ key>. Create a key in Settings → API & MCP.'

/** The token from `Authorization: Bearer <token>`, read the same way as the MCP (one space, then the token). */
function bearerToken(request: Request): string | null {
  const [type, token, ...rest] = (request.headers.get('authorization') ?? '').split(' ')
  return type?.toLowerCase() === 'bearer' && token && rest.length === 0 ? token : null
}

/**
 * The rate-limit bucket for a verified caller: the key's own hash, or the person an OAuth token belongs to (a
 * token refreshes every hour, so it cannot be the bucket). Null when the token is not a live key or token.
 */
export async function rateLimitBucket(token: string, origin: string): Promise<string | null> {
  if (jwtLooksLike(token)) {
    const oauth = await verifyMcpOAuthAccessToken(token, origin)
    const publisherId = oauth?.extra?.publisherId
    return typeof publisherId === 'string' ? `public-api:oauth:${publisherId}` : null
  }
  const key = await authenticatePersonalApiKey(token)
  return key ? `public-api:key:${key.keyHash.slice(0, 40)}` : null
}

async function readArguments(request: Request): Promise<Record<string, unknown> | null> {
  const raw = await request.text()
  if (raw.trim() === '') return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch {
    return null
  }
  return null
}

/** The MCP answers as JSON or as one server-sent event; the JSON-RPC message is the last `data:` line. */
async function readPayload(response: Response): Promise<ToolPayload | null> {
  const raw = await response.text()
  const data = raw
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
    .filter((line) => line && line !== '[DONE]')
  try {
    return JSON.parse(data.at(-1) ?? raw) as ToolPayload
  } catch {
    return null
  }
}

function forwardHeaders(request: Request, token: string): Headers {
  const headers = new Headers({
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  })
  for (const name of ['host', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-for', 'user-agent']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  return headers
}

/**
 * What to do after an answer we could not read. A tool that spends may already have started and charged, so
 * a blind retry could pay twice (critical invariants: unknown effects are checked, never retried blindly).
 */
function retryHint(tool: string): string {
  return toolSpends(tool)
    ? 'It may already have started. Check list_library_links before trying again, and retry only with the same idempotencyKey.'
    : 'Try again in a minute.'
}

export async function callApiTool(request: Request, tool: string, callMcp: McpCall): Promise<Response> {
  const origin = requestOrigin(request)
  if (!isApiTool(tool)) {
    return apiError(origin, 404, 'unknown_tool', `${tool} is not an A47 Media API endpoint.`, `See ${origin}/openapi.json for the tools you can call.`)
  }
  const token = bearerToken(request)
  if (!token) {
    return apiError(origin, 401, 'unauthorized', 'This endpoint needs an API key.', KEY_HINT, {
      headers: { 'WWW-Authenticate': 'Bearer realm="A47 Media API"' },
    })
  }
  const bucket = await rateLimitBucket(token, origin)
  if (!bucket) return invalidToken(origin)
  const limit = await checkDbRateLimit(bucket, [API_RATE_LIMIT])
  if (!limit.allowed) {
    return apiError(
      origin,
      429,
      'rate_limited',
      `This key made more than ${API_RATE_LIMIT.max} API calls in a minute.`,
      `Wait ${limit.retryAfterSec} seconds, then try again.`,
      { headers: { 'Retry-After': String(limit.retryAfterSec), 'X-RateLimit-Limit': String(API_RATE_LIMIT.max) } },
    )
  }
  const args = await readArguments(request)
  if (!args) {
    return apiError(origin, 400, 'invalid_body', 'The request body must be a JSON object of the tool arguments.', 'Send {} when the tool needs no arguments.')
  }

  const mcpResponse = await callMcp(
    new Request(new URL('/api/mcp', request.url), {
      method: 'POST',
      headers: forwardHeaders(request, token),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
    }),
  )

  if (mcpResponse.status === 401) return invalidToken(origin)
  if (mcpResponse.status === 403) {
    const detail = (await mcpResponse.json().catch(() => null)) as { error?: string; error_description?: string } | null
    return apiError(
      origin,
      403,
      'insufficient_scope',
      detail?.error_description ?? `This key or token cannot run ${tool}.`,
      'Use an a47_live_ key, or sign in again and leave "View and create media" on.',
    )
  }
  if (!mcpResponse.ok) {
    console.error('[api/v1/tools] MCP answered', mcpResponse.status, 'for', tool)
    return apiError(origin, 502, 'server_error', `${tool} could not be run.`, retryHint(tool))
  }

  const payload = await readPayload(mcpResponse)
  if (!payload || (!payload.result && !payload.error)) {
    return apiError(origin, 502, 'server_error', `${tool} gave an answer that could not be read.`, retryHint(tool))
  }
  if (payload.error) {
    const invalid = payload.error.code === -32602
    return apiError(
      origin,
      invalid ? 400 : 502,
      invalid ? 'invalid_arguments' : 'server_error',
      payload.error.message ?? `${tool} failed.`,
      invalid ? `Check the arguments against ${origin}/openapi.json.` : retryHint(tool),
    )
  }

  const content = payload.result?.content ?? []
  const text = content.filter((block) => block.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n\n')
  const body = {
    tool,
    text,
    content,
    ...(payload.result?.structuredContent ? { structuredContent: payload.result.structuredContent } : {}),
  }

  // These refusals come back from the MCP as ordinary text, without isError, so they are matched exactly.
  if (text === RECONNECT_FOR_WRITE) {
    return apiError(origin, 403, 'insufficient_scope', text, 'Use an a47_live_ key, or sign in again and leave "View and create media" on.', { extra: body })
  }
  if (text === CANNOT_SPEND) {
    return apiError(origin, 403, 'tool_not_allowed', text, 'This account can look up files but cannot spend usage through a key.', { extra: body })
  }
  if (text === LINK_SERVER_ERROR) {
    return apiError(origin, 502, 'server_error', text, retryHint(tool), { extra: body })
  }
  if (!payload.result?.isError) return Response.json(body, { headers: { 'Cache-Control': 'no-store' } })

  if (text.endsWith(MCP_TOOL_ROLE_REFUSAL_SUFFIX)) {
    return apiError(origin, 403, 'tool_not_allowed', text, 'This tool is not open to this account.', { extra: body })
  }
  // The MCP SDK answers a schema miss as a tool error: "Input validation error: Invalid arguments for tool …".
  if (/^(Input validation error:|MCP error -32602\b)/.test(text)) {
    return apiError(origin, 400, 'invalid_arguments', text, `Check the arguments against ${origin}/openapi.json.`, { extra: body })
  }
  return apiError(origin, 422, 'tool_error', text || `${tool} could not finish.`, 'Read the message: it says what to change, or when to try again.', { extra: body })
}

function invalidToken(origin: string): Response {
  return apiError(origin, 401, 'invalid_token', 'The API key or token was not accepted.', `${KEY_HINT} A revoked key stops working at once.`, {
    headers: { 'WWW-Authenticate': 'Bearer realm="A47 Media API", error="invalid_token"' },
  })
}
