/** ENG-588 (2) — the Library ZIP reads stored A47 / hero-images slides through the server. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { downloadAsZip } from '@/lib/downloads'

const ORIGIN = 'https://proj.supabase.co'
const STORED = `${ORIGIN}/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-1.png`
const SIGNED = `${ORIGIN}/storage/v1/object/sign/A47/CarouselVariants/run-1/v-1/slide-2.png?token=a.b.c`

const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => new Response(new Blob([Buffer.from('png')], { type: 'image/png' })))
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:zip')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('downloadAsZip', () => {
  it('fetches a stored link through /api/media/download and a signed link directly', async () => {
    await downloadAsZip([STORED, SIGNED], 'carousel.zip')
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `/api/media/download?url=${encodeURIComponent(STORED)}&filename=slide-1.png`,
      SIGNED,
    ])
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1)
  })

  it('fails the download instead of zipping an error page when a slide cannot be read', async () => {
    fetchMock.mockImplementation(async () => new Response('Bucket not found', { status: 400 }))
    await expect(downloadAsZip([STORED], 'carousel.zip')).rejects.toThrow(/Slide 1/)
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled()
  })
})
