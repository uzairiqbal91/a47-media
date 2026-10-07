/**
 * ENG-569 — a clip the browser uploaded straight to the video bucket (`chat-video/upload` → PUT →
 * `chat-video/finalize`). Shared by the footage route and the morning card's swap.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { sniffVideo } from '@/lib/agent/chat-attachments'
import { HEAD_BYTES, parseUploadObjectPath } from '@/lib/agent/chat-video-upload'
import { TRANSIENT_VIDEO_BUCKET } from '@/lib/workspace/workspace-references'


/**
 * ENG-569 — a clip the browser uploaded straight to the video bucket. The path is a caller-supplied
 * string, so it is accepted only as THIS workspace's object (`parseUploadObjectPath` checks the
 * folder), only if it exists, and only if its first bytes sniff as a video — the same checks
 * `chat-video/finalize` makes, repeated because nothing ties this request to that one.
 */
export async function verifyUploadedClip(
  client: SupabaseClient,
  workspaceId: string,
  raw: string,
): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  const prefix = `${TRANSIENT_VIDEO_BUCKET}/`
  const objectPath = raw.startsWith(prefix) ? parseUploadObjectPath(raw.slice(prefix.length), workspaceId) : null
  if (!objectPath) return { ok: false, error: 'That upload could not be matched to this workspace.' }

  const { data: signed, error } = await client.storage.from(TRANSIENT_VIDEO_BUCKET).createSignedUrl(objectPath, 300)
  if (error || !signed?.signedUrl) return { ok: false, error: 'That upload did not finish — try adding the clip again.' }
  try {
    const res = await fetch(signed.signedUrl, {
      headers: { range: `bytes=0-${HEAD_BYTES - 1}` },
      signal: AbortSignal.timeout(20_000),
    })
    if (!res.ok && res.status !== 206) return { ok: false, error: 'That upload could not be read back — try again.' }
    if (!sniffVideo(Buffer.from(await res.arrayBuffer()))) {
      return { ok: false, error: 'That file is not a video we can read — use an MP4, MOV or WebM.' }
    }
  } catch {
    return { ok: false, error: 'That upload could not be read back — try again.' }
  }
  return { ok: true, path: `${TRANSIENT_VIDEO_BUCKET}/${objectPath}` }
}

