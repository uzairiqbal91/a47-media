import { describe, expect, it, vi } from 'vitest'
import { REFERENCE_COPY_MAX_BYTES, referenceLibraryFrom, uploadObjectPathForReference } from '@/lib/mcp/video-references'

describe('uploadObjectPathForReference (ENG-2426)', () => {
  const publisher = '123e4567-e89b-12d3-a456-426614174000'
  const brandId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

  it('keys brand story photos on brand-{uuid} so BytePlus reuses the face asset', () => {
    expect(uploadObjectPathForReference(
      publisher,
      '11111111-1111-4111-8111-111111111111',
      `${publisher}/product-references/brand-${brandId}.jpg`,
      'jpg',
    )).toBe(`${publisher}/uploads/brand-ref-${brandId}.jpg`)
  })

  it('keeps mcp-ref-{libraryId} for non-brand library files', () => {
    const imageId = '22222222-2222-4222-8222-222222222222'
    expect(uploadObjectPathForReference(
      publisher,
      imageId,
      `${publisher}/product-references/${imageId}.png`,
      'png',
    )).toBe(`${publisher}/uploads/mcp-ref-${imageId}.png`)
  })
})

const SOURCE = { bucket: 'ai-generated-images', path: 'u1/a.png' }
const DEST = 'u1/uploads/mcp-ref-a.png'

function client(listed: number | null) {
  const download = vi.fn(async () => ({ data: new Blob(['x']), error: null }))
  const upload = vi.fn(async () => ({ error: null }))
  const bucket = {
    exists: vi.fn(async () => ({ data: false })),
    copy: vi.fn(async () => ({ error: new Error('copy refused') })),
    info: vi.fn(async () => listed === null
      ? { data: null, error: new Error('no info') }
      : { data: { size: listed }, error: null }),
    download,
    upload,
  }
  const service = { storage: { from: () => bucket } }
  return { library: referenceLibraryFrom(service as never), download, upload }
}

describe('reference copy fallback (ENG-2124)', () => {
  it('downloads and re-uploads a file under the cap when the server-side copy fails', async () => {
    const { library, download, upload } = client(2 * 1024 * 1024)
    await expect(library.copyToUploads('u1', SOURCE, DEST)).resolves.toBe(true)
    expect(download).toHaveBeenCalledTimes(1)
    expect(upload).toHaveBeenCalledTimes(1)
  })

  it('refuses a file over the cap from its listed size, without downloading it', async () => {
    const { library, download } = client(REFERENCE_COPY_MAX_BYTES + 1)
    await expect(library.copyToUploads('u1', SOURCE, DEST)).resolves.toBe(false)
    expect(download).not.toHaveBeenCalled()
  })

  it('refuses when the storage API has no object info (it throws), without downloading it', async () => {
    const download = vi.fn()
    const bucket = {
      exists: vi.fn(async () => ({ data: false })),
      copy: vi.fn(async () => ({ error: new Error('copy refused') })),
      download,
      upload: vi.fn(),
    }
    const library = referenceLibraryFrom({ storage: { from: () => bucket } } as never)
    await expect(library.copyToUploads('u1', SOURCE, DEST)).resolves.toBe(false)
    expect(download).not.toHaveBeenCalled()
  })

  it('refuses when the size cannot be read, without downloading it', async () => {
    const { library, download } = client(null)
    await expect(library.copyToUploads('u1', SOURCE, DEST)).resolves.toBe(false)
    expect(download).not.toHaveBeenCalled()
  })
})
