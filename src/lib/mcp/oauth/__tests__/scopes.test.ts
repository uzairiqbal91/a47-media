/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest'
import { pageSearchParams } from '@/lib/mcp/oauth/authorize'
import {
  advertiseConnectorScopes,
  approvedMediaScopes,
  consentCreateDefault,
  grantedMediaScopes,
  insufficientScopeChallenge,
  MCP_CONSENT_CREATE_LABEL,
  MCP_OAUTH_REQUESTED_SCOPE,
  requestedMediaScopes,
  scopeQueryValue,
  spendToolName,
} from '@/lib/mcp/oauth/scopes'

describe('MCP OAuth scopes', () => {
  it('asks clients for read and write, and keeps an explicit read-only request read-only', () => {
    expect(MCP_OAUTH_REQUESTED_SCOPE).toBe('media:read media:write')
    expect(requestedMediaScopes(null)).toEqual(['media:read', 'media:write'])
    expect(requestedMediaScopes('media:read media:write')).toEqual(['media:read', 'media:write'])
    expect(requestedMediaScopes('media:read+media:write')).toEqual(['media:read', 'media:write'])
    expect(requestedMediaScopes('media:read,media:write offline_access')).toEqual(['media:read', 'media:write'])
    expect(requestedMediaScopes('media:read')).toEqual(['media:read'])
    expect(requestedMediaScopes('media:write')).toBeNull()
    expect(requestedMediaScopes('openid')).toBeNull()
  })

  it('joins repeated scope query params before approval', () => {
    const params = pageSearchParams({
      scope: ['media:read', 'media:write'],
      client_id: 'client',
    })
    expect(scopeQueryValue(params)).toBe('media:read media:write')
    expect(requestedMediaScopes(scopeQueryValue(params))).toEqual(['media:read', 'media:write'])
    expect(requestedMediaScopes(scopeQueryValue(pageSearchParams({ scope: 'media:read' })))).toEqual(['media:read'])
  })

  it('issues write only when the user approved it', () => {
    expect(approvedMediaScopes(['media:write', 'media:read', 'offline_access'])).toEqual(['media:read', 'media:write'])
    expect(approvedMediaScopes(['media:read'])).toEqual(['media:read'])
    expect(approvedMediaScopes(['media:write'])).toBeNull()
  })

  it('offers create on the consent screen and grants write only when the user leaves it on', () => {
    expect(MCP_CONSENT_CREATE_LABEL).toBe('View and create media (uses usage)')
    expect(consentCreateDefault(['media:read', 'media:write'])).toBe(true)
    expect(consentCreateDefault(['media:read'])).toBe(false)
    expect(grantedMediaScopes(['media:read', 'media:write'], true)).toEqual(['media:read', 'media:write'])
    expect(grantedMediaScopes(['media:read', 'media:write'], false)).toEqual(['media:read'])
    expect(grantedMediaScopes(['media:read'], true)).toEqual(['media:read', 'media:write'])
    expect(grantedMediaScopes(['media:read'], false)).toEqual(['media:read'])
    expect(grantedMediaScopes(['media:write'], true)).toBeNull()
  })

  it('names a spend tool call and builds the insufficient_scope challenge', () => {
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'start_image' } })).toBe('start_image')
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'start_video' } })).toBe('start_video')
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'start_speech' } })).toBe('start_speech')
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'start_sound_scene' } })).toBe('start_sound_scene')
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'cancel_generation' } })).toBe('cancel_generation')
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'plan_ad', arguments: { confirmedUsageCents: 27 } } })).toBe('plan_ad')
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'plan_ad', arguments: { template: 'x' } } })).toBeNull()
    // ENG-2390: the stills yes spends too; a redo spends only once confirmed.
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'plan_ad', arguments: { stills: true, confirmedStillsCents: 108 } } })).toBe('plan_ad')
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'plan_ad', arguments: { stills: true } } })).toBeNull()
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'review_stills', arguments: { action: 'redo', confirmedUsageCents: 27 } } })).toBe('review_stills')
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'review_stills', arguments: { action: 'approve' } } })).toBeNull()
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'run_automation', arguments: { confirm_spend: true } } })).toBe('run_automation')
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'run_automation', arguments: {} } })).toBeNull()
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'make_ad' } })).toBe('make_ad')
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_ad' } })).toBe('check_ad')
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'resize_ad' } })).toBe('resize_ad')
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'research_topic' } })).toBe('research_topic')
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_articles' } })).toBeNull()
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_voices' } })).toBeNull()
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_library_links' } })).toBeNull()
    expect(spendToolName({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).toBeNull()
    expect(spendToolName(null)).toBeNull()
    // A JSON-RPC batch is checked call by call.
    const call = (name: string, args?: unknown) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
    expect(spendToolName([call('list_voices'), call('plan_ad', { confirmedUsageCents: 27 })])).toBe('plan_ad')
    expect(spendToolName([call('list_voices'), null, call('start_image')])).toBe('start_image')
    expect(spendToolName([call('list_voices'), call('plan_ad', {})])).toBeNull()
    expect(spendToolName([])).toBeNull()
    const challenge = insufficientScopeChallenge('https://stg.a47media.com/.well-known/oauth-protected-resource/api/mcp')
    expect(challenge).toBe('Bearer error="insufficient_scope", scope="media:read media:write", resource_metadata="https://stg.a47media.com/.well-known/oauth-protected-resource/api/mcp"')
  })

  it('puts write on the 401 scope challenge and leaves other responses alone', async () => {
    const denied = new Response(JSON.stringify({ error: 'invalid_token' }), {
      status: 401,
      headers: {
        'content-type': 'application/json',
        'www-authenticate': 'Bearer error="invalid_token", error_description="No authorization provided", scope="media:read", resource_metadata="https://stg.a47media.com/.well-known/oauth-protected-resource/api/mcp"',
      },
    })
    const advertised = advertiseConnectorScopes(denied)
    expect(advertised.headers.get('www-authenticate')).toContain('scope="media:read media:write"')
    expect(advertised.headers.get('www-authenticate')).toContain('resource_metadata=')
    expect(advertised.status).toBe(401)

    const listed = new Response('ok', { status: 200 })
    expect(advertiseConnectorScopes(listed)).toBe(listed)
  })
})
