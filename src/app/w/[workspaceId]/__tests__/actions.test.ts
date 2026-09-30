/**
 * U4 (plan 2026-07-22-004, R12/R14, AE3) — the upload Server Action: an upload lands under the
 * ACTING workspace's transient prefix and passes the workspace reference guard; SVG / non-raster
 * / oversized files are refused with a clear message; large-but-legal files ride the Server
 * Action (no 4.5MB API-route cap).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const getUserMock = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
  // ENG-912 external gates (forbidIfExternal / assertCanGenerate) ask for a service client. A bare
  // stub has no `rpc`, so getMcCapabilities reports kind 'none': a regular creator, not external.
  createServiceClient: async () => ({}),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})

import { uploadChatAttachment } from '../actions'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { resolveWorkspaceReference, TRANSIENT_ATTACHMENT_BUCKET } from '@/lib/workspace/workspace-references'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(64)])

function makeActorClient() {
  const uploads: Array<{ path: string; contentType?: string; bytes: number }> = []
  const client = {
    storage: {
      from: (bucket: string) => {
        expect(bucket).toBe(TRANSIENT_ATTACHMENT_BUCKET)
        return {
          upload: async (path: string, body: Buffer, opts: { contentType: string }) => {
            uploads.push({ path, contentType: opts.contentType, bytes: body.byteLength })
            return { error: null }
          },
          createSignedUrl: async (path: string) => ({
            data: { signedUrl: `https://signed.example/${path}?token=t` },
            error: null,
          }),
        }
      },
    },
  }
  return { client, uploads }
}

function formWith(file: File) {
  const form = new FormData()
  form.append('file', file)
  return form
}

let uploads: Array<{ path: string; contentType?: string; bytes: number }>

beforeEach(() => {
  vi.clearAllMocks()
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
  const actorClient = makeActorClient()
  uploads = actorClient.uploads
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    client: actorClient.client,
    actorUserId: USER,
    workspaceId: WS,
  } as never)
})

describe('uploadChatAttachment', () => {
  it('AE3: a valid upload lands under the ACTING workspace prefix and passes the guard', async () => {
    const file = new File([PNG_BYTES], 'photo.png', { type: 'image/png' })
    const result = await uploadChatAttachment(WS, formWith(file))
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(uploads).toHaveLength(1)
    expect(uploads[0].path.startsWith(`${WS}/`)).toBe(true)
    expect(uploads[0].path.endsWith('.png')).toBe(true)
    expect(uploads[0].contentType).toBe('image/png')
    // The returned reference is the normalized {bucket}/{path} — and it round-trips the guard.
    expect(result.path).toBe(`${TRANSIENT_ATTACHMENT_BUCKET}/${uploads[0].path}`)
    expect(resolveWorkspaceReference(result.path, WS)).toEqual({
      ok: true,
      ref: { bucket: TRANSIENT_ATTACHMENT_BUCKET, path: uploads[0].path },
    })
    expect(result.signedUrl).toContain('token=')
  })

  it('a >4.5MB image uploads fine via the Server Action (under the 10MB enforced max)', async () => {
    const big = Buffer.concat([PNG_BYTES, Buffer.alloc(6 * 1024 * 1024)])
    const file = new File([big], 'big.png', { type: 'image/png' })
    const result = await uploadChatAttachment(WS, formWith(file))
    expect(result.ok).toBe(true)
    expect(uploads[0]?.bytes).toBeGreaterThan(4.5 * 1024 * 1024)
  })

  it('REJECTS an SVG even when it claims to be one (raster-only)', async () => {
    const svg = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')
    const file = new File([svg], 'icon.svg', { type: 'image/svg+xml' })
    const result = await uploadChatAttachment(WS, formWith(file))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatch(/PNG, JPEG, WebP, or GIF/)
    expect(uploads).toHaveLength(0)
  })

  it('rejects a non-raster payload that LIES about its type (sniff, not claim)', async () => {
    const pdf = Buffer.from('%PDF-1.7 and a lot of pretending')
    const file = new File([pdf], 'sneaky.png', { type: 'image/png' })
    const result = await uploadChatAttachment(WS, formWith(file))
    expect(result.ok).toBe(false)
    expect(uploads).toHaveLength(0)
  })

  it('rejects an oversized file (>10MB) before reading it through', async () => {
    const huge = Buffer.alloc(11 * 1024 * 1024, 1)
    const file = new File([huge], 'huge.png', { type: 'image/png' })
    const result = await uploadChatAttachment(WS, formWith(file))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatch(/under 10MB/)
    expect(uploads).toHaveLength(0)
  })

  it('unauthenticated → refused; not-onboarded workspace → the onboarding message', async () => {
    getUserMock.mockResolvedValue({ data: { user: null } })
    const file = new File([PNG_BYTES], 'photo.png', { type: 'image/png' })
    expect(await uploadChatAttachment(WS, formWith(file))).toEqual({ ok: false, error: 'Unauthorized' })

    getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_onboarded' } as never)
    const result = await uploadChatAttachment(WS, formWith(file))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatch(/still onboarding/)
  })
})
