/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/mcp/route'
import { MCP_PUBLIC_TOOLS } from '@/lib/mcp/public-tools'
import { MCP_TOOL_ROLE_REFUSAL_SUFFIX } from '@/lib/mcp/tool-access'
import { createServiceClient } from '@/lib/supabase/server'
import { PUBLISHER_ID, makeChain } from '../v1/test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

const RAW_KEY = 'personal-key-personal-key-personal'

function installClient(staff: boolean, publisherId: string | null = PUBLISHER_ID) {
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: (name: string) => {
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
      if (name === 'external_workspace_allowlist_block') {
        return makeChain({ data: null, error: null })
      }
      throw new Error(`unexpected table ${name}`)
    },
    rpc: async (name: string) => {
      if (name === 'is_staff') return { data: staff, error: null }
      if (name === 'get_allowlisted_workspaces') return { data: [], error: null }
      return { data: null, error: null }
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
})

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
    expect(names).not.toEqual(expect.arrayContaining([
      'research_ad',
      'check_ad',
      'search_ad_library',
      'setup_brand_from_store',
      'watch_video',
    ]))
    const modelTools = (listed.result?.tools ?? []).filter((tool) => {
      const visibility = tool._meta?.ui?.visibility
      if (!Array.isArray(visibility) || visibility.length === 0) return true
      return visibility.includes('model')
    })
    expect(modelTools.map((tool) => tool.name).sort()).toEqual(
      [...MCP_PUBLIC_TOOLS].map((tool) => tool.name).sort(),
    )

    for (const name of ['research_ad', 'check_ad', 'search_ad_library', 'setup_brand_from_store', 'watch_video', 'future_unlisted_tool']) {
      const refused = await rpcPayload(await post({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name, arguments: {} },
      }))
      expect(refused.result?.isError).toBe(true)
      expect(refused.result?.content?.[0]?.text).toBe(`${name} ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}`)
    }

    const existing = await rpcPayload(await post({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'list_video_models', arguments: {} },
    }))
    const text = existing.result?.content?.map((part) => part.text).join('\n') ?? ''
    expect(text).not.toContain(MCP_TOOL_ROLE_REFUSAL_SUFFIX)
    expect(text.length).toBeGreaterThan(0)
  })

  it('lets a staff user call a staff-only tool name', async () => {
    installClient(true)
    const listed = await rpcPayload(await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }))
    const names = (listed.result?.tools ?? []).map((tool) => tool.name)
    expect(names).toEqual(expect.arrayContaining([
      'start_image',
      'research_ad',
      'check_ad',
      'search_ad_library',
      'setup_brand_from_store',
    ]))
    expect(names).not.toContain('watch_video')

    const called = await rpcPayload(await post({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'check_ad', arguments: {} },
    }))
    const text = called.result?.content?.map((part) => part.text).join('\n') ?? ''
    expect(text).toBe('Staff only. Review an ad against the brand.')
    expect(text).not.toContain(MCP_TOOL_ROLE_REFUSAL_SUFFIX)
    expect(called.result?.isError).not.toBe(true)
  })

  it('refuses a staff tool when the verified key has no uuid publisher id', async () => {
    for (const publisherId of ['not-a-uuid', null]) {
      installClient(true, publisherId)
      const res = await post({
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'research_ad', arguments: {} },
      })
      expect(res.status).toBe(200)
      const refused = await rpcPayload(res)
      expect(refused.result?.isError).toBe(true)
      expect(refused.result?.content?.[0]?.text).toBe(`research_ad ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}`)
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
      params: { name: 'research_ad', arguments: {} },
    })
    expect(res.status).toBe(401)
    expect(await res.text()).not.toContain(MCP_TOOL_ROLE_REFUSAL_SUFFIX)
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
