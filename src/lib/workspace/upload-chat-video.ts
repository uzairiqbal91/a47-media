/**
 * A browser upload of a video (or a report) straight to storage — shared by the chat composer and,
 * since ENG-569, the morning card's "use a different video" box. Browser-only: it uses the browser
 * Supabase client.
 */
import { chatDocumentContentType, chatVideoContentType, directUploadFailureMessage } from '@/lib/agent/chat-attachments'
import { withUploadType } from '@/lib/storage/typed-file'
import { createClient as createSupabaseBrowserClient } from '@/lib/supabase/client'

/**
 * ENG-566 — attach a video by uploading it straight to storage.
 *
 * Three steps, and the middle one never touches our compute: the route mints a signed upload URL,
 * `uploadToSignedUrl` (the same call `TemplateUploadForm` uses) sends the bytes browser → Supabase,
 * and `finalize` reads the first bytes back to prove it is really a video before it becomes an
 * attachment. Images keep the Server Action, which can sniff inline because the bytes pass through
 * it; a 200 MB video cannot, which is the whole reason this path exists.
 */
export async function uploadChatVideo(
  workspaceId: string,
  file: File,
  /** ENG-978 — a PDF or Word report takes the same three steps through its own routes. */
  kind: 'video' | 'document' = 'video',
): Promise<{ ok: true; path: string; name: string; signedUrl: string } | { ok: false; error: string }> {
  const failed = async (res: Response, fallback: string) => {
    const data = (await res.json().catch(() => null)) as { error?: string } | null
    return { ok: false as const, error: data?.error || fallback }
  }

  // Windows often leaves a `.mov`'s type blank: the extension names it, and storage is told the same.
  const contentType = (kind === 'document'
    ? chatDocumentContentType(file.name, file.type)
    : chatVideoContentType(file.name, file.type)) ?? file.type
  const route = kind === 'document' ? 'chat-document' : 'chat-video'
  const signRes = await fetch(`/api/w/${workspaceId}/${route}/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileSize: file.size, contentType }),
  })
  if (!signRes.ok) return failed(signRes, 'Could not start the upload.')
  const signed = (await signRes.json()) as { token: string; bucket: string; objectPath: string }

  const supabase = createSupabaseBrowserClient()
  // The File itself carries the type: storage reads the part's own type, not an option (ENG-840).
  const { error: uploadError } = await supabase.storage
    .from(signed.bucket)
    .uploadToSignedUrl(signed.objectPath, signed.token, withUploadType(file, contentType))
  if (uploadError) {
    return { ok: false, error: `Could not upload "${file.name}" — ${directUploadFailureMessage(uploadError.message)}` }
  }

  const finalizeRes = await fetch(`/api/w/${workspaceId}/${route}/finalize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ objectPath: signed.objectPath, name: file.name }),
  })
  if (!finalizeRes.ok) return failed(finalizeRes, 'That upload could not be checked.')
  const done = (await finalizeRes.json()) as { path: string; name: string; signedUrl?: string }
  return { ok: true, path: done.path, name: done.name, signedUrl: done.signedUrl ?? '' }
}

