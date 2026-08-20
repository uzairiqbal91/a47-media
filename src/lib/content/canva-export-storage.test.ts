import { describe, expect, it, vi } from 'vitest'
import {
  CANVA_EXPORT_BUCKET,
  CANVA_EXPORT_MIME_TYPE,
  CANVA_EXPORT_SIGNED_URL_TTL_SECONDS,
  CanvaExportStorageError,
  CanvaExportTooLargeError,
  storeCanvaPptxExport,
} from './canva-export-storage'

function makeClient(overrides?: {
  uploadError?: { message?: string; statusCode?: string | number } | null
  signedUrl?: string | null
  signError?: { message?: string } | null
}) {
  const upload = vi.fn(async () => ({ error: overrides?.uploadError ?? null }))
  const createSignedUrl = vi.fn(async () => ({
    data: overrides?.signedUrl === null ? null : { signedUrl: overrides?.signedUrl ?? 'https://storage.example/signed' },
    error: overrides?.signError ?? null,
  }))
  const from = vi.fn(() => ({ upload, createSignedUrl }))
  return {
    client: { storage: { from } },
    from,
    upload,
    createSignedUrl,
  }
}

describe('storeCanvaPptxExport', () => {
  it('uploads the PPTX to a workspace-scoped hash path and returns a signed URL', async () => {
    const storage = makeClient()
    const result = await storeCanvaPptxExport({
      serviceClient: storage.client,
      workspaceId: 'workspace-1',
      contentOutputId: 'output-1',
      variantId: 'variant-1',
      filename: 'deck.pptx',
      pptx: Buffer.from('pptx'),
      now: new Date('2026-08-20T12:00:00.000Z'),
    })

    expect(storage.from).toHaveBeenCalledWith(CANVA_EXPORT_BUCKET)
    expect(storage.upload).toHaveBeenCalledWith(
      expect.stringMatching(/^workspace-1\/content-outputs\/output-1\/render-variants\/variant-1\/[a-f0-9]{64}\.pptx$/),
      Buffer.from('pptx'),
      { contentType: CANVA_EXPORT_MIME_TYPE, upsert: false },
    )
    expect(storage.createSignedUrl).toHaveBeenCalledWith(
      result.storagePath,
      CANVA_EXPORT_SIGNED_URL_TTL_SECONDS,
      { download: 'deck.pptx' },
    )
    expect(result).toMatchObject({
      downloadUrl: 'https://storage.example/signed',
      filename: 'deck.pptx',
      sizeBytes: 4,
      expiresAt: '2026-08-20T12:10:00.000Z',
    })
  })

  it('reuses an existing identical hash object before signing it', async () => {
    const storage = makeClient({ uploadError: { message: 'The resource already exists', statusCode: 409 } })
    const result = await storeCanvaPptxExport({
      serviceClient: storage.client,
      workspaceId: 'workspace-1',
      contentOutputId: 'output-1',
      variantId: 'variant-1',
      filename: 'deck.pptx',
      pptx: Buffer.from('pptx'),
    })

    expect(result.downloadUrl).toBe('https://storage.example/signed')
    expect(storage.createSignedUrl).toHaveBeenCalled()
  })

  it('rejects a PPTX above 50 MiB before uploading', async () => {
    const storage = makeClient()
    await expect(storeCanvaPptxExport({
      serviceClient: storage.client,
      workspaceId: 'workspace-1',
      contentOutputId: 'output-1',
      variantId: 'variant-1',
      filename: 'deck.pptx',
      pptx: Buffer.alloc(50 * 1024 * 1024 + 1),
    })).rejects.toBeInstanceOf(CanvaExportTooLargeError)
    expect(storage.upload).not.toHaveBeenCalled()
  })

  it('classifies upload failures without attempting to sign the missing object', async () => {
    const storage = makeClient({ uploadError: { message: 'bucket unavailable', statusCode: 503 } })
    await expect(storeCanvaPptxExport({
      serviceClient: storage.client,
      workspaceId: 'workspace-1',
      contentOutputId: 'output-1',
      variantId: 'variant-1',
      filename: 'deck.pptx',
      pptx: Buffer.from('pptx'),
    })).rejects.toMatchObject({ category: 'upload_failed' } satisfies Partial<CanvaExportStorageError>)
    expect(storage.createSignedUrl).not.toHaveBeenCalled()
  })

  it('classifies signing failures after a successful upload', async () => {
    const storage = makeClient({ signedUrl: null, signError: { message: 'signing unavailable' } })
    await expect(storeCanvaPptxExport({
      serviceClient: storage.client,
      workspaceId: 'workspace-1',
      contentOutputId: 'output-1',
      variantId: 'variant-1',
      filename: 'deck.pptx',
      pptx: Buffer.from('pptx'),
    })).rejects.toMatchObject({ category: 'sign_failed' } satisfies Partial<CanvaExportStorageError>)
  })
})
