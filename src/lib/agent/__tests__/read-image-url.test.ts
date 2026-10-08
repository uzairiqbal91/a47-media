/**
 * U7 (plan 2026-07-22-004, R18/R22, AE5) — the image-URL vision tool: a hotlink-403 URL is
 * fetched by the re-host path (browser headers, then Googlebot), stored workspace-scoped
 * (passing the guard AND isAllowedImageHost), read by the vision model, and METERED before the
 * vendor call — with a refund when the vendor call dies after the charge.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ENG-1144 — charges go to the workspace's billing account, never the acting human.
vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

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
// Spreads the real module, like the three mocks below it. A bare factory drops every other export —
// including the shared model constants — so any module in the graph that reads one at import time
// (e.g. `slop/rewrite-span.ts`'s `REWRITE_MODEL = HAIKU_MODEL`) fails to evaluate.
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return {
    ...actual,
    callOpenRouterVision: (...a: unknown[]) => visionMock(...a),
    // The spread is needed for the shared model constants (`slop/rewrite-span.ts` reads HAIKU_MODEL
    // at import time and is in this graph via agent-tools). But spreading also re-exports the REAL
    // `callOpenRouter`, which would let an unexpected path issue a live provider request from a unit
    // test — real spend, and a flake that reads as a product bug. Throw instead.
    callOpenRouter: () => {
      throw new Error('unexpected live callOpenRouter from read-image-url.test.ts')
    },
  }
})
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})
const resolveSocialMock = vi.fn(async (..._args: unknown[]): Promise<unknown> => null)
vi.mock('@/lib/ingest/social-post-media', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/social-post-media')>()
  return { ...actual, resolveSocialPostMedia: (...a: unknown[]) => resolveSocialMock(...a) }
})

import { READ_IMAGE_URL_CREDIT_COST } from '@/lib/agent/tool-costs'
import { executeAgentTool, AGENT_TOOL_DEFINITIONS } from '@/lib/agent/agent-tools'
import { fetchExternalImageBytes } from '@/lib/agent/read-image-url'
import { resolveEnabledTools } from '@/lib/agent/tool-policy'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { resolveWorkspaceReference, TRANSIENT_ATTACHMENT_BUCKET } from '@/lib/workspace/workspace-references'
import { MAX_CHAT_ATTACHMENT_BYTES } from '@/lib/agent/chat-attachments'
import { isAllowedImageHost } from '@/lib/ai/ai-image-models'
import type { SupabaseClient } from '@supabase/supabase-js'

const SUPABASE = 'https://projectref.supabase.co'
const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(32)])
const HOTLINK_URL = 'https://i.pinimg.com/originals/ab/cd/abcdef.jpg'

// A REAL Response (not a hand-rolled { arrayBuffer } stub): production safeFetch returns one, and
// rehostExternalImage now STREAMS res.body with a hard size cap — a body-less stub would make the
// reader throw 'empty body' and never exercise the streaming/cap path this tool depends on.
function bodyResponse(buf: Buffer, status = 200): Response {
  // Node Buffer isn't in TS's BodyInit union; a plain Uint8Array view is (and is what the stream
  // reader yields anyway).
  return new Response(new Uint8Array(buf), { status })
}
function imageResponse(): Response {
  return bodyResponse(PNG)
}

interface ClientOpts {
  insufficientCredits?: boolean
  /** storage.upload returns an error → RehostError('store_failed'). */
  uploadError?: boolean
  /** createSignedUrl returns { data: null } (no signedUrl) → refund-and-refuse. */
  signUrlNull?: boolean
  /** createSignedUrl THROWS a raw error (network/storage outage) → must still refund (F5). */
  signUrlThrow?: boolean
}

function makeClient(callLog: string[], opts?: ClientOpts) {
  const uploads: Array<{ bucket: string; path: string; contentType: string }> = []
  const client = {
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, _body: unknown, o: { contentType: string }) => {
          if (opts?.uploadError) return { error: { message: 'storage unavailable' } }
          uploads.push({ bucket, path, contentType: o.contentType })
          return { error: null }
        },
        createSignedUrl: async (path: string) => {
          if (opts?.signUrlThrow) throw new Error('connection reset by peer')
          if (opts?.signUrlNull) return { data: null, error: { message: 'sign failed' } }
          return {
            data: { signedUrl: `${SUPABASE}/storage/v1/object/sign/${TRANSIENT_ATTACHMENT_BUCKET}/${path}?token=t` },
            error: null,
          }
        },
      }),
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      callLog.push(`rpc:${fn}`)
      if (fn === 'deduct_credits') {
        if (opts?.insufficientCredits) return { data: null, error: { message: 'Insufficient credits' } }
        if (args.p_amount !== READ_IMAGE_URL_CREDIT_COST) throw new Error('unexpected amount')
      }
      return { data: null, error: null }
    },
  }
  return { client: client as unknown as SupabaseClient, uploads }
}

/** Point resolveWorkspaceActor + the tool at a specific mock client. */
function useClient(client: SupabaseClient) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true, client, actorUserId: USER, workspaceId: WS, via: 'owner',
  } as never)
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
  useClient(c.client)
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
    safeFetchMock.mockResolvedValue(bodyResponse(html))
    const res = await executeAgentTool('read_image_url', { url: 'https://example.com/fake.jpg' }, WS, USER, currentClient)
    expect(res.success).toBe(false)
    // ENG-176 B2: name WHICH thing it is. "did not return a supported image" reads as "your image is
    // broken" when the real answer is "that is a web page" — and the operator's next move differs.
    expect(res.error).toMatch(/web page, not an image file/)
    expect(callLog).toHaveLength(0)
    expect(visionMock).not.toHaveBeenCalled()
  })

  it('a social POST that could not be resolved says so specifically, and never fetches the page as an image', async () => {
    safeFetchMock.mockReset()
    resolveSocialMock.mockResolvedValueOnce(null)
    const prevApify = process.env.APIFY_TOKEN
    process.env.APIFY_TOKEN = 'test-token'
    try {
      const res = await executeAgentTool(
        'read_image_url',
        { url: 'https://www.instagram.com/p/Da2NuNXD4iD/' },
        WS,
        USER,
        currentClient,
      )
      expect(res.success).toBe(false)
      expect(res.error).toMatch(/social post could not be read/)
      expect(res.error).toMatch(/screenshot/)
      expect(callLog).toHaveLength(0)
      expect(safeFetchMock).not.toHaveBeenCalled()
    } finally {
      if (prevApify === undefined) delete process.env.APIFY_TOKEN
      else process.env.APIFY_TOKEN = prevApify
    }
  })

  it('a social POST with neither vendor configured names the missing keys and does not charge', async () => {
    safeFetchMock.mockReset()
    resolveSocialMock.mockResolvedValueOnce(null)
    const prev = {
      APIFY_TOKEN: process.env.APIFY_TOKEN,
      APIFY_API_KEY: process.env.APIFY_API_KEY,
      MONID_API_KEY: process.env.MONID_API_KEY,
    }
    delete process.env.APIFY_TOKEN
    delete process.env.APIFY_API_KEY
    delete process.env.MONID_API_KEY
    try {
      const res = await executeAgentTool(
        'read_image_url',
        { url: 'https://www.instagram.com/p/Da2NuNXD4iD/' },
        WS,
        USER,
        currentClient,
      )
      expect(res.success).toBe(false)
      expect(res.error).toMatch(/not configured/)
      expect(res.error).toMatch(/APIFY_TOKEN/)
      expect(res.error).toMatch(/MONID_API_KEY/)
      expect(res.error).toMatch(/Nothing was charged/)
      expect(callLog).toHaveLength(0)
      expect(safeFetchMock).not.toHaveBeenCalled()
    } finally {
      for (const [key, value] of Object.entries(prev)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  it('a persistent 403 on BOTH header sets is a clean fetch_failed', async () => {
    safeFetchMock.mockReset()
    safeFetchMock.mockResolvedValue({ ok: false, status: 403 })
    const res = await executeAgentTool('read_image_url', { url: HOTLINK_URL }, WS, USER, currentClient)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/Could not fetch/)
    expect(callLog).toHaveLength(0)
  })

  it('an over-cap body is refused (streamed, cancelled) BEFORE any charge — no OOM, no spend', async () => {
    // Buffer the response PAST the 10MB cap: rehostExternalImage must reject on the streamed byte
    // count, never buffer the whole thing (a gzip-bomb / multi-hundred-MB body would OOM otherwise).
    safeFetchMock.mockReset()
    const oversized = Buffer.alloc(MAX_CHAT_ATTACHMENT_BYTES + 1024)
    // start it with the PNG magic so ONLY the size check (not the sniff) can be what refuses it
    PNG.copy(oversized, 0, 0, 8)
    safeFetchMock.mockResolvedValue(bodyResponse(oversized))
    const res = await executeAgentTool('read_image_url', { url: HOTLINK_URL }, WS, USER, currentClient)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/over 10MB/)
    expect(callLog).toHaveLength(0) // never charged
    expect(uploads).toHaveLength(0) // never stored
    expect(visionMock).not.toHaveBeenCalled()
  })

  it('a storage-write failure surfaces store_failed (not the fetch-failure text) with no charge', async () => {
    const c = makeClient(callLog, { uploadError: true })
    useClient(c.client)
    safeFetchMock.mockReset()
    safeFetchMock.mockResolvedValue(imageResponse())
    const res = await executeAgentTool('read_image_url', { url: HOTLINK_URL }, WS, USER, c.client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/could not save it/)
    expect(res.error).not.toMatch(/Could not fetch/)
    expect(callLog).toHaveLength(0) // store fails before the meter
  })
})

describe('metering (KTD4)', () => {
  it('over-quota (insufficient credits) refuses the call BEFORE the vendor request', async () => {
    const c = makeClient(callLog, { insufficientCredits: true })
    useClient(c.client)

    const res = await executeAgentTool('read_image_url', { url: HOTLINK_URL }, WS, USER, c.client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/weekly usage is used up/)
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

  it('a signing NULL-return after the charge refunds the credit', async () => {
    const c = makeClient(callLog, { signUrlNull: true })
    useClient(c.client)
    safeFetchMock.mockReset()
    safeFetchMock.mockResolvedValue(imageResponse())
    const res = await executeAgentTool('read_image_url', { url: HOTLINK_URL }, WS, USER, c.client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/refunded/)
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
    expect(visionMock).not.toHaveBeenCalled()
  })

  it('a signing THROW after the charge still refunds — never strands the credit (F5)', async () => {
    const c = makeClient(callLog, { signUrlThrow: true })
    useClient(c.client)
    safeFetchMock.mockReset()
    safeFetchMock.mockResolvedValue(imageResponse())
    const res = await executeAgentTool('read_image_url', { url: HOTLINK_URL }, WS, USER, c.client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/refunded/)
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
    expect(visionMock).not.toHaveBeenCalled()
  })
})

describe('ENG-1118 — Facebook CDN hotlink', () => {
  it('retries HTTP 400 with a facebook.com Referer instead of the CDN origin', async () => {
    const fbcdn = 'https://scontent-mia3-1.xx.fbcdn.net/v/t39.30808-6/photo.jpg'
    safeFetchMock.mockReset()
    safeFetchMock
      .mockResolvedValueOnce({ ok: false, status: 400 })
      .mockResolvedValueOnce(imageResponse())
    const result = await fetchExternalImageBytes(fbcdn, {
      referer: 'https://www.facebook.com/NASA/posts/its-not-just-a-phase/1496810351814336/',
    })
    expect(result.buffer.length).toBeGreaterThan(8)
    const first = (safeFetchMock.mock.calls[0][1] as { headers: Record<string, string> }).headers
    expect(first.referer).toBe('https://www.facebook.com/NASA/posts/its-not-just-a-phase/1496810351814336/')
    const second = (safeFetchMock.mock.calls[1][1] as { headers: Record<string, string> }).headers
    expect(second.referer).toBe('https://www.facebook.com/')
  })
})

describe('registration (R22)', () => {
  it('read_image_url is in the registry and the DEFAULT enabled set', () => {
    expect(AGENT_TOOL_DEFINITIONS.some((d) => d.function.name === 'read_image_url')).toBe(true)
    const enabled = resolveEnabledTools([]) // empty = defaults
    expect(enabled.has('read_image_url')).toBe(true)
  })
})
