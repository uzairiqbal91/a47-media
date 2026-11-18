/**
 * ENG-2131 — the picture reader my_brand's logo uses: our own stored picture is read privately for a
 * person who may see it (a signed link works), anything else through the SSRF-safe fetch, and only a
 * raster picture is accepted.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: (...a: unknown[]) => safeFetchMock(...a) }))
const mayReadMock = vi.fn(async (..._a: unknown[]) => true)
vi.mock('@/lib/storage/authorize-mc-image', () => ({ viewerMayReadMcImage: (...a: unknown[]) => mayReadMock(...a) }))
const downloadMock = vi.fn()
vi.mock('@/lib/storage/stored-picture-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/storage/stored-picture-fetch')>()
  return { ...actual, downloadMcImage: (...a: unknown[]) => downloadMock(...a) }
})

import { readPictureForActor, RehostError } from '../read-image-url'

const SUPABASE = 'https://projectref.supabase.co'
const RUN = '22222222-2222-2222-2222-222222222222'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(32)])
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>')
const SIGNED = `${SUPABASE}/storage/v1/object/sign/A47/Graphic/${RUN}/logo.png?token=aa.bb.cc`
const client = {} as SupabaseClient

function response(body: Buffer, type: string) {
  return new Response(new Uint8Array(body), { status: 200, headers: { 'content-type': type } })
}

beforeEach(() => {
  vi.clearAllMocks()
  mayReadMock.mockResolvedValue(true)
})

describe('readPictureForActor (ENG-2131)', () => {
  it('a signed link to our own picture is read privately for a person who may see it', async () => {
    downloadMock.mockResolvedValue({ bytes: PNG, mime: 'image/png' })
    await expect(readPictureForActor(client, SIGNED, 'user-1')).resolves.toMatchObject({ mime: 'image/png', ext: 'png' })
    expect(mayReadMock).toHaveBeenCalledWith(client, 'user-1', { bucket: 'A47', path: `Graphic/${RUN}/logo.png` })
    expect(safeFetchMock).not.toHaveBeenCalled()
  })

  it('our own picture that person may not see is refused, unread', async () => {
    mayReadMock.mockResolvedValue(false)
    await expect(readPictureForActor(client, SIGNED, 'user-1')).rejects.toMatchObject({ code: 'not_allowed' })
    expect(downloadMock).not.toHaveBeenCalled()
  })

  it('any other link goes through the SSRF-safe fetch; SVG or a page is refused by its bytes', async () => {
    safeFetchMock.mockResolvedValue(response(PNG, 'image/png'))
    await expect(readPictureForActor(client, 'https://brand.example/logo.png', 'user-1')).resolves.toMatchObject({ ext: 'png' })
    for (const [body, type] of [[SVG, 'image/svg+xml'], [Buffer.from('<html><body>hi</body></html>'), 'image/png']] as const) {
      safeFetchMock.mockResolvedValue(response(body, type))
      const failure = readPictureForActor(client, 'https://brand.example/logo.svg', 'user-1')
      await expect(failure).rejects.toBeInstanceOf(RehostError)
      await expect(failure).rejects.toMatchObject({ code: 'not_an_image' })
    }
  })
})
