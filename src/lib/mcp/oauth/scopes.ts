import { MEDIA_READ_SCOPE, MEDIA_WRITE_SCOPE } from '@/lib/api/v1/api-key-auth'
import { MCP_OAUTH_OFFLINE_SCOPE, MCP_OAUTH_SCOPES } from '@/lib/mcp/oauth/constants'
import { MCP_DESK_TOOLS } from '@/lib/mcp/public-tools'

/** Scope value Claude and ChatGPT copy from the 401 challenge and from discovery. */
export const MCP_OAUTH_REQUESTED_SCOPE = MCP_OAUTH_SCOPES.join(' ')

/** Consent checkbox. On by default only when the client asked for write. */
export const MCP_CONSENT_CREATE_LABEL = 'View and create media (uses usage)'

const SPEND_TOOL_NAMES = new Set<string>([
  'start_image',
  'start_video',
  'start_speech',
  'start_sound_scene',
  'cancel_generation',
  'make_ad',
  'check_ad',
  'resize_ad',
  ...MCP_DESK_TOOLS.filter((tool) => tool.spends).map((tool) => tool.name),
])

export function scopeQueryValue(params: URLSearchParams): string | null {
  const joined = params.getAll('scope').join(' ').trim()
  return joined.length > 0 ? joined : null
}

export function requestedMediaScopes(scope: string | null): string[] | null {
  if (!scope || !scope.trim()) return [MEDIA_READ_SCOPE, MEDIA_WRITE_SCOPE]
  const requested = scope.split(/[\s+,]+/).filter((part) => part && part !== MCP_OAUTH_OFFLINE_SCOPE)
  const allowed = requested.filter((part): part is typeof MCP_OAUTH_SCOPES[number] =>
    (MCP_OAUTH_SCOPES as readonly string[]).includes(part),
  )
  if (allowed.length !== requested.length) return null
  if (!allowed.includes(MEDIA_READ_SCOPE)) return null
  return approvedMediaScopes(allowed)
}

/** Scopes kept after the user clicks Allow, and again when the access token is minted. */
export function approvedMediaScopes(granted: readonly string[]): string[] | null {
  const present = new Set(granted)
  const scopes = MCP_OAUTH_SCOPES.filter((scope) => present.has(scope))
  if (!scopes.includes(MEDIA_READ_SCOPE)) return null
  return [...scopes]
}

/** The create checkbox starts checked when the client included media:write. */
export function consentCreateDefault(requested: readonly string[]): boolean {
  return requested.includes(MEDIA_WRITE_SCOPE)
}

/**
 * Scopes written onto the authorization code.
 * Create adds media:write when the user leaves the box on, including when the
 * client asked only for media:read. Unchecking keeps the grant read-only.
 */
export function grantedMediaScopes(requested: readonly string[], createMedia: boolean): string[] | null {
  const approved = approvedMediaScopes(requested)
  if (!approved) return null
  if (!createMedia) return approved.filter((scope) => scope !== MEDIA_WRITE_SCOPE)
  if (approved.includes(MEDIA_WRITE_SCOPE)) return approved
  return [...approved, MEDIA_WRITE_SCOPE]
}

/**
 * Free until the call confirms a spend.
 * `plan_ad` quotes Enhance with media:read and charges only with confirmedUsageCents (and its Reel
 * stills only with confirmedStillsCents, ENG-2390). `review_stills` charges only for a confirmed redo.
 * `run_automation` explains the cost until `confirm_spend` is true.
 */
const SPEND_WHEN_CONFIRMED_TOOL_NAMES = new Set(['plan_ad', 'review_stills', 'run_automation'])

/** The first call in the body that spends. A JSON-RPC batch is checked call by call. */
export function spendToolName(body: unknown): string | null {
  if (Array.isArray(body)) {
    for (const message of body) {
      const name = spendToolName(message)
      if (name) return name
    }
    return null
  }
  if (!body || typeof body !== 'object') return null
  const message = body as { method?: unknown; params?: { name?: unknown; arguments?: unknown } }
  if (message.method !== 'tools/call') return null
  const name = message.params?.name
  if (typeof name !== 'string') return null
  if (SPEND_TOOL_NAMES.has(name)) return name
  const args = message.params?.arguments
  return SPEND_WHEN_CONFIRMED_TOOL_NAMES.has(name) && confirmsSpend(name, args) ? name : null
}

function confirmsSpend(name: string, args: unknown): boolean {
  if (!args || typeof args !== 'object') return false
  const record = args as { confirmedUsageCents?: unknown; confirmedStillsCents?: unknown; confirm_spend?: unknown }
  switch (name) {
    case 'plan_ad':
      return record.confirmedUsageCents !== undefined || record.confirmedStillsCents !== undefined
    case 'review_stills':
      return record.confirmedUsageCents !== undefined
    case 'run_automation':
      return record.confirm_spend === true
    default:
      return false
  }
}

/** MCP authorization spec scope step-up. Clients re-authorize with this scope set. */
export function insufficientScopeChallenge(resourceMetadata: string): string {
  return `Bearer error="insufficient_scope", scope="${MCP_OAUTH_REQUESTED_SCOPE}", resource_metadata="${resourceMetadata}"`
}

/**
 * The initial 401 is the scope request MCP clients send to the authorize endpoint.
 * `requiredScopes` stays `media:read` so a read-only token can still list files.
 */
export function advertiseConnectorScopes(response: Response): Response {
  if (response.status !== 401) return response
  const challenge = response.headers.get('www-authenticate')
  if (!challenge?.startsWith('Bearer')) return response
  const scope = `scope="${MCP_OAUTH_REQUESTED_SCOPE}"`
  const next = /scope="[^"]*"/.test(challenge)
    ? challenge.replace(/scope="[^"]*"/, scope)
    : `${challenge}, ${scope}`
  if (next === challenge) return response
  const headers = new Headers(response.headers)
  headers.set('www-authenticate', next)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export function jwtLooksLike(token: string): boolean {
  const parts = token.split('.')
  return parts.length === 3 && parts.every((part) => part.length > 0)
}
