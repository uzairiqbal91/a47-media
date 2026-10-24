/**
 * ENG-1525 — a browser upload of one shelf file (PDF, Word or PowerPoint) straight to storage.
 * Browser-only: it uses the browser Supabase client. The chat's three steps (`upload-chat-video.ts`):
 * the route mints a signed upload URL, the bytes go browser → Supabase, and `knowledge/finalize`
 * reads the file back and puts it on the shelf.
 */
import { withUploadType } from '@/lib/storage/typed-file'
import { createClient as createSupabaseBrowserClient } from '@/lib/supabase/client'
import { directUploadFailureMessage } from '@/lib/agent/chat-attachments'

import { shelfContentType, shelfFileKind, SHELF_MAX_FILE_BYTES, type KnowledgeItemSummary } from './knowledge-shelf'

export async function uploadShelfFile(
  workspaceId: string,
  file: File,
): Promise<{ ok: true; item: KnowledgeItemSummary } | { ok: false; error: string }> {
  const failed = async (res: Response, fallback: string) => {
    const data = (await res.json().catch(() => null)) as { error?: string } | null
    return { ok: false as const, error: data?.error || fallback }
  }

  const kind = shelfFileKind(file.type, file.name)
  if (!kind) return { ok: false, error: `"${file.name}" is not a PDF, Word (.docx) or PowerPoint (.pptx) file.` }
  if (file.size > SHELF_MAX_FILE_BYTES) {
    return { ok: false, error: `"${file.name}" is ${Math.round(file.size / 1024 / 1024)} MB — the limit is ${SHELF_MAX_FILE_BYTES / 1024 / 1024} MB.` }
  }
  // A file from a cloud drive often arrives untyped: the extension names it, and storage is told the same.
  const contentType = shelfContentType(kind)

  const base = `/api/w/${workspaceId}/knowledge`
  const signRes = await fetch(`${base}/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileSize: file.size, contentType, name: file.name }),
  })
  if (!signRes.ok) return failed(signRes, `Could not start uploading "${file.name}".`)
  const signed = (await signRes.json()) as { token: string; bucket: string; objectPath: string }

  const { error: uploadError } = await createSupabaseBrowserClient()
    .storage.from(signed.bucket)
    .uploadToSignedUrl(signed.objectPath, signed.token, withUploadType(file, contentType))
  if (uploadError) {
    return { ok: false, error: `Could not upload "${file.name}" — ${directUploadFailureMessage(uploadError.message)}` }
  }

  const finalizeRes = await fetch(`${base}/finalize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ objectPath: signed.objectPath, name: file.name }),
  })
  if (!finalizeRes.ok) return failed(finalizeRes, `"${file.name}" could not be read.`)
  return { ok: true, item: ((await finalizeRes.json()) as { item: KnowledgeItemSummary }).item }
}
