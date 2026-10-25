/**
 * ENG-588 — a Mission Control picture (`A47`, `hero-images`) pasted into chat is read privately, for
 * a person who may see its run, and never fetched by its public link (which dies when the buckets go
 * private). Anyone else is refused before any charge.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', () => ({
  safeFetch: (...a: unknown[]) => safeFetchMock(...a),
}))
const visionMock = vi.fn(async (..._a: unknown[]) => 'A carousel slide about rates.')
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return {
    ...actual,
    callOpenRouterVision: (...a: unknown[]) => visionMock(...a),
    callOpenRouter: () => {
      throw new Error('unexpected live callOpenRouter from read-image-url-mc.test.ts')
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
const mayReadMock = vi.fn(async (..._a: unknown[]) => true)
vi.mock('@/lib/storage/authorize-mc-image', () => ({
  viewerMayReadMcImage: (...a: unknown[]) => mayReadMock(...a),
}))
const downloadMock = vi.fn()
vi.mock('@/lib/storage/stored-picture-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/storage/stored-picture-fetch')>()
  return { ...actual, downloadMcImage: (...a: unknown[]) => downloadMock(...a) }
})

import { READ_IMAGE_URL_CREDIT_COST } from '@/lib/agent/tool-costs'
import { executeAgentTool } from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { TRANSIENT_ATTACHMENT_BUCKET } from '@/lib/workspace/workspace-references'
import type { SupabaseClient } from '@supabase/supabase-js'

const SUPABASE = 'https://projectref.supabase.co'
const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const RUN = '22222222-2222-2222-2222-222222222222'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(32)])
const SLIDE = `${SUPABASE}/storage/v1/object/public/A47/CarouselVariants/${RUN}/variant-1/slide-1.png`

let callLog: string[]
let uploads: Array<{ bucket: string; path: string }>
let client: SupabaseClient

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
  delete process.env.MC_IMAGE_SIGNED_LINKS
  callLog = []
  uploads = []
  client = {
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string) => {
          uploads.push({ bucket, path })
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
      if (fn === 'deduct_credits' && args.p_amount !== READ_IMAGE_URL_CREDIT_COST) throw new Error('unexpected amount')
      return { data: null, error: null }
    },
  } as unknown as SupabaseClient
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true, client, actorUserId: USER, workspaceId: WS, via: 'owner',
  } as never)
  mayReadMock.mockResolvedValue(true)
  downloadMock.mockResolvedValue({ bytes: PNG, mime: 'image/png' })
})
afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
  delete process.env.MC_IMAGE_SIGNED_LINKS
})

describe('ENG-588 — a pasted Mission Control picture', () => {
  it('is read with the service client for a person who may see it, never by its public link', async () => {
    const res = await executeAgentTool('read_image_url', { url: SLIDE }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(safeFetchMock).not.toHaveBeenCalled()
    expect(mayReadMock).toHaveBeenCalledWith(client, USER, { bucket: 'A47', path: `CarouselVariants/${RUN}/variant-1/slide-1.png` })
    expect(downloadMock).toHaveBeenCalledTimes(1)
    expect(uploads).toHaveLength(1)
    expect(uploads[0].bucket).toBe(TRANSIENT_ATTACHMENT_BUCKET)
    expect(uploads[0].path.startsWith(`${WS}/`)).toBe(true)
    expect(callLog).toContain('rpc:deduct_credits')
    expect(visionMock).toHaveBeenCalledTimes(1)
  })

  it('a signed link handed out by a response is read the same way', async () => {
    const signed = `${SUPABASE}/storage/v1/object/sign/hero-images/${RUN}/hero.png?token=a.b.c`
    const res = await executeAgentTool('read_image_url', { url: signed }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(safeFetchMock).not.toHaveBeenCalled()
    expect(mayReadMock).toHaveBeenCalledWith(client, USER, { bucket: 'hero-images', path: `${RUN}/hero.png` })
  })

  it('is refused, with nothing read, stored or charged, for someone who may not see it', async () => {
    mayReadMock.mockResolvedValue(false)
    const res = await executeAgentTool('read_image_url', { url: SLIDE }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/piece you cannot open/)
    expect(downloadMock).not.toHaveBeenCalled()
    expect(safeFetchMock).not.toHaveBeenCalled()
    expect(uploads).toHaveLength(0)
    expect(callLog).toHaveLength(0)
    expect(visionMock).not.toHaveBeenCalled()
  })

  it('a stored picture that cannot be read fails cleanly, with no fallback to the public link and no charge', async () => {
    downloadMock.mockResolvedValue(null)
    const res = await executeAgentTool('read_image_url', { url: SLIDE }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/could not be read/)
    expect(safeFetchMock).not.toHaveBeenCalled()
    expect(callLog).toHaveLength(0)
  })

  it('stored bytes that are not a picture are refused before any charge', async () => {
    downloadMock.mockResolvedValue({ bytes: Buffer.from('<html>nope</html>'), mime: 'image/png' })
    const res = await executeAgentTool('read_image_url', { url: SLIDE }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(uploads).toHaveLength(0)
    expect(callLog).toHaveLength(0)
  })

  it('with MC_IMAGE_SIGNED_LINKS=0 the link is fetched as before', async () => {
    process.env.MC_IMAGE_SIGNED_LINKS = '0'
    safeFetchMock.mockResolvedValueOnce(new Response(new Uint8Array(PNG), { status: 200 }))
    const res = await executeAgentTool('read_image_url', { url: SLIDE }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(mayReadMock).not.toHaveBeenCalled()
    expect(downloadMock).not.toHaveBeenCalled()
    expect(safeFetchMock).toHaveBeenCalledTimes(1)
  })

  it('another project\'s storage link is an ordinary web image', async () => {
    safeFetchMock.mockResolvedValueOnce(new Response(new Uint8Array(PNG), { status: 200 }))
    const res = await executeAgentTool('read_image_url', { url: 'https://other.supabase.co/storage/v1/object/public/A47/CarouselVariants/x/y/slide-1.png' }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(mayReadMock).not.toHaveBeenCalled()
    expect(safeFetchMock).toHaveBeenCalledTimes(1)
  })
})
