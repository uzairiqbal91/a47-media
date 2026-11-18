import { describe, expect, it, vi } from 'vitest'
import { REFERENCE_COPY_MAX_BYTES, referenceLibraryFrom } from '@/lib/mcp/video-references'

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
