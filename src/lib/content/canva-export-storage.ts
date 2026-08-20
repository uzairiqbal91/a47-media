import { createHash } from 'node:crypto'

export const CANVA_EXPORT_BUCKET = 'content-exports'
export const CANVA_EXPORT_MAX_BYTES = 50 * 1024 * 1024
export const CANVA_EXPORT_SIGNED_URL_TTL_SECONDS = 10 * 60
export const CANVA_EXPORT_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

type StorageClient = {
  storage: {
    from: (bucket: string) => {
      upload: (
        path: string,
        body: Buffer,
        options: { contentType: string; upsert: boolean },
      ) => Promise<{ error: { message?: string; statusCode?: string | number } | null }>
      createSignedUrl: (
        path: string,
        expiresIn: number,
        options?: { download?: string },
      ) => Promise<{ data: { signedUrl?: string } | null; error: { message?: string } | null }>
    }
  }
}

export class CanvaExportTooLargeError extends Error {
  constructor(public readonly sizeBytes: number) {
    super('Canva export is too large to store')
    this.name = 'CanvaExportTooLargeError'
  }
}

export class CanvaExportStorageError extends Error {
  constructor(message: string, public readonly category: 'upload_failed' | 'sign_failed') {
    super(message)
    this.name = 'CanvaExportStorageError'
  }
}

export interface StoreCanvaPptxExportParams {
  serviceClient: StorageClient
  workspaceId: string
  contentOutputId: string
  variantId: string
  filename: string
  pptx: Buffer | Uint8Array
  now?: Date
}

export interface StoredCanvaPptxExport {
  downloadUrl: string
  filename: string
  sizeBytes: number
  expiresAt: string
  storagePath: string
  uploadDurationMs: number
  signDurationMs: number
}

function isAlreadyExists(error: { message?: string; statusCode?: string | number }): boolean {
  return String(error.statusCode ?? '') === '409' || /already exists|duplicate/i.test(error.message ?? '')
}

export async function storeCanvaPptxExport(params: StoreCanvaPptxExportParams): Promise<StoredCanvaPptxExport> {
  const pptx = Buffer.isBuffer(params.pptx) ? params.pptx : Buffer.from(params.pptx)
  if (pptx.length > CANVA_EXPORT_MAX_BYTES) throw new CanvaExportTooLargeError(pptx.length)

  const hash = createHash('sha256').update(pptx).digest('hex')
  const storagePath = [
    params.workspaceId,
    'content-outputs',
    params.contentOutputId,
    'render-variants',
    params.variantId,
    `${hash}.pptx`,
  ].join('/')

  const bucket = params.serviceClient.storage.from(CANVA_EXPORT_BUCKET)
  const uploadStartedAt = Date.now()
  const { error: uploadError } = await bucket.upload(storagePath, pptx, {
    contentType: CANVA_EXPORT_MIME_TYPE,
    upsert: false,
  })
  const uploadDurationMs = Date.now() - uploadStartedAt
  if (uploadError && !isAlreadyExists(uploadError)) {
    throw new CanvaExportStorageError(uploadError.message ?? 'Canva export upload failed', 'upload_failed')
  }

  const signStartedAt = Date.now()
  const { data: signed, error: signError } = await bucket.createSignedUrl(
    storagePath,
    CANVA_EXPORT_SIGNED_URL_TTL_SECONDS,
    { download: params.filename },
  )
  const signDurationMs = Date.now() - signStartedAt
  if (signError || !signed?.signedUrl) {
    throw new CanvaExportStorageError(signError?.message ?? 'Canva export signing failed', 'sign_failed')
  }

  const now = params.now ?? new Date()
  return {
    downloadUrl: signed.signedUrl,
    filename: params.filename,
    sizeBytes: pptx.length,
    expiresAt: new Date(now.getTime() + CANVA_EXPORT_SIGNED_URL_TTL_SECONDS * 1000).toISOString(),
    storagePath,
    uploadDurationMs,
    signDurationMs,
  }
}
