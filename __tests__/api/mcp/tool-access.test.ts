/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/mcp/route'
import { signAccessToken } from '@/lib/mcp/oauth/crypto'
import { MCP_DESK_TOOLS, MCP_PUBLIC_TOOLS } from '@/lib/mcp/public-tools'
import { CHECK_AD_ID_NOT_FOUND } from '@/lib/mcp/check-ad'
import { MCP_AUTOMATION_TOOL_NAMES, MCP_B2C_TOOL_NAMES, MCP_POST_IT_TOOL_NAMES, MCP_TOOL_ROLE_REFUSAL_SUFFIX } from '@/lib/mcp/tool-access'
import { createServiceClient } from '@/lib/supabase/server'
import { PUBLISHER_ID, makeChain } from '../v1/test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

const RAW_KEY = 'personal-key-personal-key-personal'

function installClient(
  staff: boolean,
  publisherId: string | null = PUBLISHER_ID,
  options?: { publisherMissing?: boolean },
) {
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: (name: string) => {
      if (name === 'publishers') {
        return makeChain({
          data: options?.publisherMissing ? null : { is_staff: staff },
          error: null,
        })
      }
      if (name === 'api_keys') {
        return makeChain({
          data: {
            publisher_id: publisherId,
            scopes: ['media:read', 'media:write'],
            revoked_at: null,
          },
          error: null,
        })
      }
      if (
        name === 'external_workspace_allowlist_block' ||
        name === 'ai_video_generations' ||
        name === 'content_outputs' ||
        name === 'ad_library_items'
      ) {
        return makeChain({ data: name === 'ad_library_items' ? [] : null, error: null })
      }
      throw new Error(`unexpected table ${name}`)
    },
    rpc: async (name: string) => {
      if (name === 'is_staff') return { data: staff, error: null }
      if (name === 'get_allowlisted_workspaces') return { data: [], error: null }
      return { data: null, error: null }
    },
    storage: {
      from: () => ({
        createSignedUrls: async () => ({ data: [], error: null }),
      }),
    },
    auth: {
      admin: {
        getUserById: async () => ({
          data: {
            user: {
              id: PUBLISHER_ID,
              email: 'person@gmail.com',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          },
          error: null,
        }),
      },
    },
  }) as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.MASTER_LENS_EXPORT_TOKEN
  // ENG-2358: find_video_stills and get_stills_result are listed only when this switch is on. Off by
  // default, whatever the local .env says; a test that wants them turns it on.
  vi.stubEnv('FIND_VIDEO_STILLS_ENABLED', 'false')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

/** ENG-2358: the two stills tools, listed only while FIND_VIDEO_STILLS_ENABLED is on. */
const STILLS_TOOL_NAMES = ['find_video_stills', 'get_stills_result']
/** Every Mission Control tool the MCP lists with the stills switch off. */
const DESK_TOOL_NAMES_STILLS_OFF = MCP_DESK_TOOLS.map((tool) => tool.name).filter((name) => !STILLS_TOOL_NAMES.includes(name))

function post(body: unknown, authorization = `Bearer ${RAW_KEY}`) {
  return POST(new Request('http://localhost:3000/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(authorization ? { authorization } : {}),
      host: 'localhost:3000',
    },
    body: JSON.stringify(body),
  }))
}

async function rpcPayload(res: Response) {
  const raw = await res.text()
  const dataLines = raw
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
    .filter((line) => line && line !== '[DONE]')
  const jsonLine = dataLines.at(-1) ?? raw
  return JSON.parse(jsonLine) as {
    result?: {
      isError?: boolean
      content?: { type?: string; text?: string }[]
      tools?: { name: string; _meta?: { ui?: { visibility?: string[] } } }[]
    }
    error?: { message?: string }
  }
}

describe('POST /api/mcp tool access', () => {
  it('shows a B2C user the existing tools and refuses a staff-only call', async () => {
    installClient(false)
    const listed = await rpcPayload(await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }))
    const names = (listed.result?.tools ?? []).map((tool) => tool.name)
    // ENG-2049: check_ad is open to B2C.
    expect(names).toContain('check_ad')
    // Each staff-only name checked on its own: arrayContaining in a not.toEqual passes if any one is missing.
    for (const name of ['research_ad', 'search_ad_library', 'setup_brand_from_store', 'watch_video']) {
      expect(names).not.toContain(name)
    }
    const modelTools = (listed.result?.tools ?? []).filter((tool) => {
      const visibility = tool._meta?.ui?.visibility
      if (!Array.isArray(visibility) || visibility.length === 0) return true
      return visibility.includes('model')
    })
    expect(modelTools.map((tool) => tool.name).sort()).toEqual(
      [...MCP_PUBLIC_TOOLS].map((tool) => tool.name).sort(),
    )

    for (const name of ['research_ad', 'search_ad_library', 'watch_video', 'future_unlisted_tool']) {
      const refused = await rpcPayload(await post({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name, arguments: {} },
      }))
      expect(refused.result?.isError).toBe(true)
      expect(refused.result?.content?.[0]?.text).toBe(`${name} ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}`)
    }

    // A B2C call reaches the check. A clip that is not in this account's library is "not found".
    const b2cCheck = await rpcPayload(await post({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'check_ad',
        arguments: { mediaId: '99999999-9999-4999-8999-999999999999' },
      },
    }))
    const b2cCheckText = b2cCheck.result?.content?.map((part) => part.text).join('\n') ?? ''
    expect(b2cCheckText).toBe(CHECK_AD_ID_NOT_FOUND)
    expect(b2cCheckText).not.toContain(MCP_TOOL_ROLE_REFUSAL_SUFFIX)

    const existing = await rpcPayload(await post({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'list_video_models', arguments: {} },
    }))
    const text = existing.result?.content?.map((part) => part.text).join('\n') ?? ''
    expect(text).not.toContain(MCP_TOOL_ROLE_REFUSAL_SUFFIX)
    expect(text.length).toBeGreaterThan(0)

    const grouped = await rpcPayload(await post({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/list',
      params: { message: 'Make an ad for this tea' },
    }))
    const groupedNames = (grouped.result?.tools ?? []).map((tool) => tool.name)
    expect(groupedNames).toEqual(expect.arrayContaining(['make_ad', 'my_brand', 'check_ad', 'plan_ad', 'list_ad_templates']))
    expect(groupedNames).not.toContain('watch_video')
    expect(groupedNames).not.toContain('start_image')
    expect(groupedNames).not.toContain('research_ad')
    expect(groupedNames).not.toContain('usage_left')
  })

  it('lets a staff user call a staff-only tool name', async () => {
    installClient(true)
    const listed = await rpcPayload(await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }))
    const names = (listed.result?.tools ?? []).map((tool) => tool.name)
    expect(names).toEqual(expect.arrayContaining([
      'start_image',
      'check_ad',
      'search_ad_library',
      'review_stills',
      ...DESK_TOOL_NAMES_STILLS_OFF,
    ]))
    for (const name of STILLS_TOOL_NAMES) expect(names).not.toContain(name)
    // ENG-2145: retired. It wrote onto the caller's own brand kit; my_brand with a workspaceId replaces it.
    expect(names).not.toContain('setup_brand_from_store')
    expect(names).not.toContain('publish_content')
    expect(names).not.toContain('generate_full_pipeline')
    // ENG-2101: the empty research_ad placeholder is gone; the six readers it was meant to wrap stay.
    expect(names).not.toContain('research_ad')

    const grouped = await rpcPayload(await post({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/list',
      params: { message: 'Make an ad for this tea' },
    }))
    const groupedNames = (grouped.result?.tools ?? []).map((tool) => tool.name)
    expect(groupedNames).toEqual(expect.arrayContaining([
      'make_ad',
      'my_brand',
      'check_ad',
      'plan_ad',
      'review_stills',
      'list_ad_templates',
      'search_ad_library',
    ]))
    expect(groupedNames).not.toContain('watch_video')
    expect(groupedNames).not.toContain('start_image')
    expect(groupedNames).not.toContain('setup_brand_from_store')
    expect(groupedNames).not.toContain('usage_left')

    const missing = await rpcPayload(await post({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'check_ad', arguments: {} },
    }))
    const missingText = missing.result?.content?.map((part) => part.text).join('\n') ?? ''
    expect(missing.result?.isError).toBe(true)
    expect(missingText).toContain('Pass mediaId')
    expect(missingText).not.toContain(MCP_TOOL_ROLE_REFUSAL_SUFFIX)

    const unknown = await rpcPayload(await post({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'check_ad',
        arguments: { mediaId: '99999999-9999-4999-8999-999999999999' },
      },
    }))
    const unknownText = unknown.result?.content?.map((part) => part.text).join('\n') ?? ''
    expect(unknownText).toBe(CHECK_AD_ID_NOT_FOUND)
    expect(unknownText).not.toContain(MCP_TOOL_ROLE_REFUSAL_SUFFIX)
    expect(unknown.result?.isError).not.toBe(true)
  })

  it('lists the stills tools to staff only while FIND_VIDEO_STILLS_ENABLED is on (ENG-2358)', async () => {
    vi.stubEnv('FIND_VIDEO_STILLS_ENABLED', 'true')
    const listNames = async () => {
      const listed = await rpcPayload(await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }))
      return (listed.result?.tools ?? []).map((tool) => tool.name)
    }

    installClient(true)
    const staffNames = await listNames()
    expect(staffNames).toEqual(expect.arrayContaining([...MCP_DESK_TOOLS.map((tool) => tool.name), ...STILLS_TOOL_NAMES]))
    // ENG-2390: review_stills is one more staff tool.
    expect(staffNames).toHaveLength(62)

    // Still staff only: a non-staff account neither sees nor can call them.
    installClient(false)
    const b2cNames = await listNames()
    expect(b2cNames).toHaveLength(30)
    for (const name of STILLS_TOOL_NAMES) expect(b2cNames).not.toContain(name)
    const refused = await rpcPayload(await post({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'get_stills_result', arguments: { stills_id: '99999999-9999-4999-8999-999999999999' } },
    }))
    expect(refused.result?.isError).toBe(true)
    expect(refused.result?.content?.[0]?.text).toBe(`get_stills_result ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}`)
  })

  it('refuses a staff tool when the verified key has no uuid publisher id', async () => {
    for (const publisherId of ['not-a-uuid', null]) {
      installClient(true, publisherId)
      const res = await post({
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'search_ad_library', arguments: {} },
      })
      expect(res.status).toBe(200)
      const refused = await rpcPayload(res)
      expect(refused.result?.isError).toBe(true)
      expect(refused.result?.content?.[0]?.text).toBe(`search_ad_library ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}`)
    }
  })

  it('keeps a 401 when the bearer is not a live key', async () => {
    vi.mocked(createServiceClient).mockImplementation(async () => ({
      from: () => makeChain({ data: null, error: null }),
      rpc: async () => ({ data: null, error: null }),
    }) as never)
    const res = await post({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'search_ad_library', arguments: {} },
    })
    expect(res.status).toBe(401)
    expect(await res.text()).not.toContain(MCP_TOOL_ROLE_REFUSAL_SUFFIX)
  })

  it('uses publishers.is_staff for an OAuth subject on list and call', async () => {
    process.env.MCP_OAUTH_SIGNING_SECRET = 'mcp-oauth-test-secret-mcp-oauth-test-secret'
    const bearerFor = async (publisherId: string) => {
      const { token } = await signAccessToken({
        publisherId,
        clientId: 'oauth-client-not-the-publisher',
        scopes: ['media:read', 'media:write'],
        issuer: 'http://localhost:3000',
        audience: 'http://localhost:3000/api/mcp',
      })
      return `Bearer ${token}`
    }
    const listNames = async (authorization: string) => {
      const listed = await rpcPayload(await post(
        { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
        authorization,
      ))
      return (listed.result?.tools ?? []).map((tool) => tool.name)
    }
    const callSearchAdLibrary = async (authorization: string) => rpcPayload(await post({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'search_ad_library', arguments: {} },
    }, authorization))

    installClient(true)
    const staffBearer = await bearerFor(PUBLISHER_ID)
    const staffNames = await listNames(staffBearer)
    // ENG-2145: setup_brand_from_store retired. ENG-2358: the two stills tools are off here.
    expect(staffNames).toHaveLength(60)
    for (const name of STILLS_TOOL_NAMES) expect(staffNames).not.toContain(name)
    expect(staffNames).toEqual(expect.arrayContaining([
      ...MCP_B2C_TOOL_NAMES,
      'search_ad_library',
      'usage_left',
      'resize_ad',
      ...DESK_TOOL_NAMES_STILLS_OFF,
      // ENG-2034 — reads a kept watch_video answer; staff only, like watch_video.
      'get_watch_result',
      ...MCP_AUTOMATION_TOOL_NAMES,
      // ENG-2105 — create a brand workspace; staff only until ENG-2106.
      'add_brand',
      // ENG-2106 — set up a brand's voice; staff only, like add_brand.
      'set_up_brand_voice',
      ...MCP_POST_IT_TOOL_NAMES,
    ]))
    expect(staffNames).not.toContain('publish_content')
    const staffCall = await callSearchAdLibrary(staffBearer)
    expect(staffCall.result?.isError).not.toBe(true)
    // ENG-1880: real reader; empty library in this mock returns the empty sentence, not a stub.
    expect(staffCall.result?.content?.[0]?.text).toBe('No competitor ads matched those filters.')

    installClient(false)
    const b2cBearer = await bearerFor('44444444-4444-4444-8444-444444444444')
    const b2cNames = await listNames(b2cBearer)
    expect(b2cNames).toHaveLength(30)
    expect(b2cNames).toEqual(expect.arrayContaining([...MCP_B2C_TOOL_NAMES]))
    expect(b2cNames).not.toContain('research_ad')
    expect(b2cNames).not.toContain('get_watch_result')
    for (const name of [...MCP_AUTOMATION_TOOL_NAMES, ...MCP_POST_IT_TOOL_NAMES]) {
      expect(b2cNames).not.toContain(name)
    }
    const b2cCall = await callSearchAdLibrary(b2cBearer)
    expect(b2cCall.result?.isError).toBe(true)
    expect(b2cCall.result?.content?.[0]?.text).toBe(`search_ad_library ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}`)

    installClient(true, PUBLISHER_ID, { publisherMissing: true })
    const missingBearer = await bearerFor('55555555-5555-4555-8555-555555555555')
    const missingNames = await listNames(missingBearer)
    expect(missingNames).toHaveLength(30)
    expect(missingNames).not.toContain('research_ad')
    const missingCall = await callSearchAdLibrary(missingBearer)
    expect(missingCall.result?.isError).toBe(true)
    expect(missingCall.result?.content?.[0]?.text).toBe(`search_ad_library ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}`)
  })

  it('does not answer an anonymous staff-tool call with the role refusal', async () => {
    const res = await post({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'search_ad_library', arguments: {} },
    }, '')
    expect(res.status).toBe(401)
    expect(await res.text()).not.toContain(MCP_TOOL_ROLE_REFUSAL_SUFFIX)
  })
})
