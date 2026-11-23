/**
 * @vitest-environment node
 *
 * ENG-2304: the OpenAPI request bodies are the MCP tools' own input schemas, saved in tool-schemas.json. This
 * test asks the MCP route for tools/list (as a customer key, with brands open) and fails if any saved schema
 * differs. After changing an MCP tool's inputs, refresh the file with:
 *   UPDATE_TOOL_SCHEMAS=1 npx vitest run src/lib/api/public/__tests__/tool-schemas.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/mcp/route'
import { MCP_B2C_TOOL_NAMES } from '@/lib/mcp/tool-access'
import { createServiceClient } from '@/lib/supabase/server'
import { API_TOOL_NAMES, BRAND_API_TOOL_NAMES, CHAT_ONLY_TOOL_NAMES } from '../tools'

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))

const PUBLISHER_ID = '11111111-1111-4111-8111-111111111111'
const SCHEMA_FILE = join(__dirname, '../tool-schemas.json')

function installCustomerKey() {
  const chain = (data: unknown) => {
    const c: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'is', 'in', 'order', 'limit']) c[method] = () => c
    c.maybeSingle = async () => ({ data, error: null })
    c.single = async () => ({ data, error: null })
    return c
  }
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: (name: string) => {
      if (name === 'api_keys') return chain({ publisher_id: PUBLISHER_ID, scopes: ['media:read', 'media:write'], revoked_at: null })
      if (name === 'publishers') return chain({ is_staff: false })
      return chain(null)
    },
    rpc: async () => ({ data: false, error: null }),
  }) as never)
}

async function listTools(): Promise<{ name: string; title?: string; inputSchema: Record<string, unknown> }[]> {
  const res = await POST(new Request('http://localhost:3000/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: 'Bearer personal-key-personal-key-personal',
      host: 'localhost:3000',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  }))
  const raw = await res.text()
  const data = raw.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim())
  return (JSON.parse(data.at(-1) ?? raw) as { result: { tools: never[] } }).result.tools
}

afterEach(() => vi.unstubAllEnvs())

describe('API tools (ENG-2304)', () => {
  it('split every customer MCP tool into API or chat-only, exactly once', () => {
    const split = [...API_TOOL_NAMES, ...CHAT_ONLY_TOOL_NAMES]
    expect(new Set(split).size).toBe(split.length)
    expect([...split].sort()).toEqual([...MCP_B2C_TOOL_NAMES].sort())
  })

  it('opens the same brand tools as the brands launch switch', async () => {
    const { BRAND_TOOLS } = await import('@/lib/workspace/brand-launch')
    expect([...BRAND_API_TOOL_NAMES]).toEqual([...BRAND_TOOLS])
  })

  it('tool-schemas.json matches the input schemas the MCP lists', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    installCustomerKey()
    const listed = new Map((await listTools()).map((tool) => [tool.name, tool]))
    const names = [...API_TOOL_NAMES, ...BRAND_API_TOOL_NAMES]
    const current: Record<string, { title: string | null; inputSchema: Record<string, unknown> }> = {}
    for (const name of names) {
      const tool = listed.get(name)
      expect(tool, `${name} is not in the MCP tools/list`).toBeDefined()
      current[name] = { title: tool?.title ?? null, inputSchema: tool!.inputSchema }
    }
    if (process.env.UPDATE_TOOL_SCHEMAS === '1') writeFileSync(SCHEMA_FILE, `${JSON.stringify(current, null, 2)}\n`)
    const saved = JSON.parse(readFileSync(SCHEMA_FILE, 'utf8'))
    expect(saved, 'an MCP tool changed its inputs: refresh tool-schemas.json (see the top of this file)').toEqual(current)
  })
})
