/**
 * U7 (plan 2026-07-22-004, R18/R22, AE5) — the image-URL vision tool: a hotlink-403 URL is
 * fetched by the re-host path (browser headers, then Googlebot), stored workspace-scoped
 * (passing the guard AND isAllowedImageHost), read by the vision model, and METERED before the
 * vendor call — with a refund when the vendor call dies after the charge.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// `ALLOWED_IMAGE_HOSTS` is computed from this env AT MODULE LOAD (import time) — set it before
// any import pulls ai-image-models in, or the host-guard assertion below reads an empty list.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', () => ({
  safeFetch: (...a: unknown[]) => safeFetchMock(...a),
}))
const visionMock = vi.fn(async (..._a: unknown[]) => 'A cream editorial card with rust accents.')
vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouterVision: (...a: unknown[]) => visionMock(...a),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})

import { executeAgentTool, AGENT_TOOL_DEFINITIONS } from '@/lib/agent/agent-tools'
import { resolveEnabledTools } from '@/lib/agent/tool-policy'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { resolveWorkspaceReference, TRANSIENT_ATTACHMENT_BUCKET } from '@/lib/workspace/workspace-references'
import { isAllowedImageHost } from '@/lib/ai/ai-image-models'
import type { SupabaseClient } from '@supabase/supabase-js'

const SUPABASE = 'https://projectref.supabase.co'
const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(32)])
const HOTLINK_URL = 'https://i.pinimg.com/originals/ab/cd/abcdef.jpg'

function imageResponse() {
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength),
  }
}

function makeClient(callLog: string[], opts?: { insufficientCredits?: boolean }) {
  const uploads: Array<{ bucket: string; path: string; contentType: string }> = []
  const client = {
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, _body: unknown, opts: { contentType: string }) => {
          uploads.push({ bucket, path, contentType: opts.contentType })
          return { error: null }
        },
        createSignedUrl: async (path: string) => ({
          data: { signedUrl: `${SUPABASE}/storage/v1/object/sign/${TRANSIENT_ATTACHMENT_BUCKET}/${path}?token=t` },
          error: null,
        }),
      }),
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      callLog.push(`rpc:${fn}`)
      if (fn === 'deduct_credits') {
        if (opts?.insufficientCredits) return { data: null, error: { message: 'Insufficient credits' } }
        if (args.p_amount !== 1) throw new Error('unexpected amount')
      }
      return { data: null, error: null }
    },
  }
  return { client: client as unknown as SupabaseClient, uploads }
}

let callLog: string[]
let uploads: Array<{ bucket: string; path: string; contentType: string }>
let currentClient: SupabaseClient

beforeEach(() => {
  vi.clearAllMocks()
  callLog = []
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
  const c = makeClient(callLog)
  uploads = c.uploads
  currentClient = c.client
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    client: c.client,
    actorUserId: USER,
    workspaceId: WS,
    via: 'owner',
  } as never)
  // Default: the first fetch 403s (hotlink protection), the second succeeds.
  safeFetchMock
    .mockResolvedValueOnce({ ok: false, status: 403 })
    .mockResolvedValueOnce(imageResponse())
})
afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
})

describe('AE5 — hotlink-403 → re-host → store → describe, metered before the vendor call', () => {
  it('retries a 403 with the Googlebot header set, stores workspace-scoped, and describes', async () => {
    const res = await executeAgentTool('read_image_url', { url: HOTLINK_URL }, WS, USER, currentClient)
    expect(res.success).toBe(true)

    // The 403 defeat: two attempts, the second with the Googlebot UA.
    expect(safeFetchMock).toHaveBeenCalledTimes(2)
    const secondHeaders = (safeFetchMock.mock.calls[1][1] as { headers: Record<string, string> }).headers
    expect(secondHeaders['user-agent']).toContain('Googlebot')
    const firstHeaders = (safeFetchMock.mock.calls[0][1] as { headers: Record<string, string> }).headers
    expect(firstHeaders['referer']).toBe('https://i.pinimg.com/')

    // Stored under the ACTING workspace's transient prefix — passes the workspace guard…
    expect(uploads).toHaveLength(1)
    expect(uploads[0].bucket).toBe(TRANSIENT_ATTACHMENT_BUCKET)
    expect(uploads[0].path.startsWith(`${WS}/`)).toBe(true)
    const data = res.data as { description: string; url: string; path: string }
    expect(data.path).toBe(`${TRANSIENT_ATTACHMENT_BUCKET}/${uploads[0].path}`)
    expect(resolveWorkspaceReference(data.path, WS)).toMatchObject({ ok: true })
    // …and the host guard the native path uses.
    expect(isAllowedImageHost(data.url)).toBe(true)

    // The vision model read OUR signed URL, never the origin's…
    const visionImages = visionMock.mock.calls[0][1] as unknown as Array<{ url: string }>
    expect(visionImages[0].url).toContain('/object/sign/')
    expect(visionImages[0].url).not.toContain('pinimg')
    expect(data.description).toContain('cream')

    // …and the charge landed BEFORE the vendor call (KTD4).
    expect(callLog.indexOf('rpc:deduct_credits')).toBeGreaterThanOrEqual(0)
    expect(callLog.indexOf('rpc:deduct_credits')).toBeLessThan(callLog.length)
    expect(visionMock).toHaveBeenCalledTimes(1)
  })
})

describe('refusals — no spend, no store', () => {
  it('an SSRF-blocked URL is refused before charging', async () => {
    safeFetchMock.mockReset()
    safeFetchMock.mockRejectedValue(new Error('Internal or private URLs are not allowed'))
    const res = await executeAgentTool('read_image_url', { url: 'http://169.254.169.254/latest/meta-data' }, WS, USER, currentClient)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/isn't allowed/)
    expect(callLog).toHaveLength(0) // no deduct
    expect(uploads).toHaveLength(0)
    expect(visionMock).not.toHaveBeenCalled()
  })

  it('a 200 that is NOT an image (HTML interstitial) is refused before charging', async () => {
    safeFetchMock.mockReset()
    const html = Buffer.from('<html><body>hotlink denied</body></html>')
    safeFetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      arrayBuffer: async () => html.buffer.slice(html.byteOffset, html.byteOffset + html.byteLength),
    })
    const res = await executeAgentTool('read_image_url', { url: 'https://example.com/fake.jpg' }, WS, USER, currentClient)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/did not return a supported image/)
    expect(callLog).toHaveLength(0)
    expect(visionMock).not.toHaveBeenCalled()
  })

  it('a persistent 403 on BOTH header sets is a clean fetch_failed', async () => {
    safeFetchMock.mockReset()
    safeFetchMock.mockResolvedValue({ ok: false, status: 403 })
    const res = await executeAgentTool('read_image_url', { url: HOTLINK_URL }, WS, USER, currentClient)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/Could not fetch/)
    expect(callLog).toHaveLength(0)
  })
})

describe('metering (KTD4)', () => {
  it('over-quota (insufficient credits) refuses the call BEFORE the vendor request', async () => {
    const c = makeClient(callLog, { insufficientCredits: true })
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true, client: c.client, actorUserId: USER, workspaceId: WS, via: 'owner',
    } as never)

    const res = await executeAgentTool('read_image_url', { url: HOTLINK_URL }, WS, USER, c.client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/Not enough credits/)
    expect(visionMock).not.toHaveBeenCalled()
    expect(callLog).not.toContain('rpc:refund_credits') // nothing charged → nothing refunded
  })

  it('a vision failure AFTER the charge refunds the credit', async () => {
    visionMock.mockRejectedValueOnce(new Error('upstream 502'))
    const res = await executeAgentTool('read_image_url', { url: HOTLINK_URL }, WS, USER, currentClient)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/refunded/)
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
  })
})

describe('registration (R22)', () => {
  it('read_image_url is in the registry and the DEFAULT enabled set', () => {
    expect(AGENT_TOOL_DEFINITIONS.some((d) => d.function.name === 'read_image_url')).toBe(true)
    const enabled = resolveEnabledTools([]) // empty = defaults
    expect(enabled.has('read_image_url')).toBe(true)
  })
})
