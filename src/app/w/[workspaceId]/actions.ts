'use server'

/**
 * Workspace Server Actions — currently just the agent-chat image upload (plan 2026-07-22-004,
 * U4/R14). A Server Action, not an API route, because API routes cap at 4.5MB on Vercel while
 * `serverActions.bodySizeLimit` is 100mb — a phone photo must not need client-side compression
 * to be attachable.
 *
 * The upload lands in the TRANSIENT `agent-chat-attachments` bucket under the acting
 * workspace's prefix, so it passes the workspace reference guard (KTD3) and can be carried to a
 * generation as an ad-hoc reference. It expires via the `chat-attachments-cleanup` cron.
 */

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { ACCESS_CHECK_UNAVAILABLE_MESSAGE, EXTERNAL_REVIEW_ONLY_MESSAGE, forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import {
  TRANSIENT_ATTACHMENT_BUCKET,
  transientAttachmentPath,
} from '@/lib/workspace/workspace-references'
import {
  MAX_CHAT_ATTACHMENT_BYTES,
  sniffRasterImage,
  uploadFailureMessage,
} from '@/lib/agent/chat-attachments'
import { WORKSPACE_LOCKED_REFUSAL } from '@/lib/clients/onboarding-copy'

export type UploadChatAttachmentResult =
  | { ok: true; path: string; signedUrl: string; name: string; size: number }
  | { ok: false; error: string }

const SIGNED_PREVIEW_TTL_SECONDS = 3600

export async function uploadChatAttachment(
  workspaceId: string,
  formData: FormData,
): Promise<UploadChatAttachmentResult> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { ok: false, error: 'Unauthorized' }

    {
      const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
      if (capabilityDenial) {
        return {
          ok: false,
          error: capabilityDenial.status === 503 ? ACCESS_CHECK_UNAVAILABLE_MESSAGE : EXTERNAL_REVIEW_ONLY_MESSAGE,
        }
      }
    }

    // Same gate as the chat route (O6 folded): a still-onboarding workspace is not driven, and
    // its storage is not a free CDN. Runs BEFORE any write, as every workspace surface does.
    const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
      requireOnboarded: true,
    })
    if (!actor.ok) {
      return {
        ok: false,
        error:
          actor.reason === 'not_onboarded'
            ? WORKSPACE_LOCKED_REFUSAL
            : 'Workspace not found or access denied',
      }
    }

    const file = formData.get('file')
    if (!(file instanceof File)) return { ok: false, error: 'No file provided' }
    if (file.size === 0) return { ok: false, error: 'That file is empty' }
    if (file.size > MAX_CHAT_ATTACHMENT_BYTES) {
      return { ok: false, error: 'Images must be under 10MB' }
    }

    // The SNIFFED bytes decide (raster-only, no SVG) — the declared Content-Type is
    // attacker-controlled. The extension + stored mime come from the sniff, not the claim.
    const buffer = Buffer.from(await file.arrayBuffer())
    const sniffed = sniffRasterImage(buffer)
    if (!sniffed) {
      return {
        ok: false,
        error: `"${file.name || 'The file'}" isn't a supported image — use PNG, JPEG, WebP, or GIF (SVG isn't allowed).`,
      }
    }

    const objectPath = transientAttachmentPath(workspaceId, sniffed.ext)
    const { error: uploadError } = await actor.client.storage
      .from(TRANSIENT_ATTACHMENT_BUCKET)
      .upload(objectPath, buffer, { contentType: sniffed.mime, upsert: false })
    if (uploadError) {
      console.error('[chat-attachments] upload failed:', uploadError.message)
      return { ok: false, error: uploadFailureMessage(uploadError.message) }
    }

    // A short-lived signed URL for the preview chip — the bucket is private with zero storage
    // policies, so the browser cannot read the path directly.
    const { data: signed } = await actor.client.storage
      .from(TRANSIENT_ATTACHMENT_BUCKET)
      .createSignedUrl(objectPath, SIGNED_PREVIEW_TTL_SECONDS)

    return {
      ok: true,
      // What travels to the chat route + the tool call: the normalized `{bucket}/{path}`.
      path: `${TRANSIENT_ATTACHMENT_BUCKET}/${objectPath}`,
      signedUrl: signed?.signedUrl ?? '',
      name: file.name || 'image',
      size: file.size,
    }
  } catch (e) {
    // A throw rather than a returned error — a network drop, or storage itself unreachable. Same
    // triage: the message says whether another attempt is worth making.
    console.error('[chat-attachments] action failed:', (e as Error).message)
    return { ok: false, error: uploadFailureMessage((e as Error).message) }
  }
}
