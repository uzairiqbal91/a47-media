import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { downloadTokenData } from "@/lib/social/oauth-tokens-storage"
import { blockedByCancelledPlanItem } from "@/lib/editorial/sweep/approve-from-plan"
import { APPROVAL_REQUIRED_MESSAGE, blockedByApprovalGate, verifyContentOutputOwnership } from "@/lib/social/verify-ownership"
import { isRegulatedWorkspace } from "@/lib/compliance/regulated"
import { assertPublishAllowed, publishBlockedToHttp } from "@/lib/compliance/publish-guard"
import { beginPublishing } from "@/lib/compliance/publish-state"
import { applyCaptionSources } from "@/lib/content/publish-sources"
import { recordPublishRefusal } from "@/lib/content/publish-refusals"
import { downloadImageBuffer } from "@/lib/social/image-utils"
import {
  getErrorMessage,
  tryClaimPostUpload,
  markPostCompleted,
  notifyPublisher,
  handlePostFailure,
} from "@/lib/social/post-helpers"
import { truncateCommentaryForLinkedIn } from "@/lib/social/linkedin-commentary-limit"
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { isInstagramOnlyVideoContent } from "@/lib/content/agent-media-kinds"
import { piecePictureDenial } from "@/lib/social/piece-picture-denial"

export const maxDuration = 300

type Visibility = "PUBLIC" | "CONNECTIONS"

function guessImageMime(url: string): string {
  const lower = url.toLowerCase()
  if (lower.endsWith(".png")) return "image/png"
  if (lower.endsWith(".webp")) return "image/webp"
  if (lower.endsWith(".gif")) return "image/gif"
  return "image/jpeg"
}

async function uploadSingleImageToLinkedIn(
  accessToken: string,
  memberUrn: string,
  imageUrl: string
): Promise<string> {
  const initRes = await fetch("https://api.linkedin.com/rest/images?action=initializeUpload", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      "Linkedin-Version": "202602",
      "X-Restli-Protocol-Version": "2.0.0",
    },
    body: JSON.stringify({
      initializeUploadRequest: {
        owner: memberUrn,
      },
    }),
  })

  const initText = await initRes.text()
  if (!initRes.ok) {
    throw new Error(initText || "LinkedIn image initializeUpload failed")
  }

  let uploadUrl: string | undefined
  let imageUrn: string | undefined
  try {
    const json = initText ? JSON.parse(initText) : null
    uploadUrl = json?.value?.uploadUrl
    imageUrn = json?.value?.image
  } catch {
    // fall through
  }

  if (!uploadUrl || !imageUrn) {
    throw new Error("LinkedIn image initializeUpload response missing uploadUrl or image URN")
  }

  const buffer = await downloadImageBuffer(imageUrl)
  const mime = guessImageMime(imageUrl)

  const uploadRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": mime,
    },
    body: new Uint8Array(buffer),
  })

  if (!uploadRes.ok) {
    const body = await uploadRes.text()
    throw new Error(body || "LinkedIn image upload failed")
  }

  return imageUrn
}

async function postSingleImageToLinkedIn(
  userId: string,
  contentOutputId: string,
  text: string,
  visibility: Visibility,
  imageUrl: string
) {
  const serviceClient = await createServiceClient()
  // The uploading slot was already claimed atomically by the synchronous
  // handler via tryClaimPostUpload before this background task was scheduled.

  try {
    const token_data = await downloadTokenData(serviceClient, userId, "linkedin")
    const access_token = token_data.access_token as string | undefined
    const member_urn = token_data.member_urn as string | undefined
    const expires_at = token_data.expires_at as number | undefined

    if (!access_token || !member_urn) throw new Error("LinkedIn connection is missing or invalid. Please reconnect.")
    const now = Math.floor(Date.now() / 1000)
    if (expires_at && expires_at <= now + 60) {
      throw new Error("LinkedIn connection expired. Please reconnect in Settings.")
    }

    const imageUrn = await uploadSingleImageToLinkedIn(access_token, member_urn, imageUrl)

    const body = {
      author: member_urn,
      commentary: truncateCommentaryForLinkedIn(text),
      visibility,
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      content: {
        media: {
          id: imageUrn,
        },
      },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    }

    const res = await fetch("https://api.linkedin.com/rest/posts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${access_token}`,
        "Content-Type": "application/json",
        "Linkedin-Version": "202602",
        "X-Restli-Protocol-Version": "2.0.0",
      },
      body: JSON.stringify(body),
    })

    const textBody = await res.text()
    let externalId: string | null = null
    try {
      const json = textBody ? JSON.parse(textBody) : null
      externalId = json?.id ?? null
    } catch {
      // Non-JSON body; keep externalId as null.
    }

    if (!res.ok) {
      throw new Error(textBody || "LinkedIn image post failed")
    }

    const postUrl = externalId ? `https://www.linkedin.com/feed/update/${externalId}` : null

    await markPostCompleted(serviceClient, {
      contentOutputId,
      platform: "linkedin",
      externalId,
      url: postUrl,
      postType: "single_image_li",
    })

    await notifyPublisher(serviceClient, {
      publisherId: userId,
      title: "Posted image to LinkedIn",
      message: "Your image post has been published to LinkedIn.",
      previewData: externalId ? { linkedin_post_id: externalId } : null,
    })
  } catch (err) {
    await handlePostFailure(serviceClient, {
      userId,
      contentOutputId,
      platform: "linkedin",
      error: err,
      notificationTitle: "LinkedIn image post failed",
      notificationMessage: "Failed to post image to LinkedIn.",
    })
  }
}

/** The one image this posts, from owned data (hero_image for text formats, or the first generated). */
function imageToPost(owned: { hero_image?: unknown; generated_image_urls?: unknown }): string | undefined {
  const urls: string[] = []
  const hero = owned.hero_image as { status?: unknown; image_url?: unknown } | null | undefined
  if (hero?.status === "completed" && typeof hero.image_url === "string") urls.push(hero.image_url)
  if (Array.isArray(owned.generated_image_urls)) {
    for (const url of owned.generated_image_urls) {
      if (typeof url === "string") urls.push(url)
    }
  }
  return urls[0]
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const externalDenial = await forbidExternalUser(user.id)
    if (externalDenial) return externalDenial

    const { content_output_id, text, visibility } = await req.json()
    if (!content_output_id) {
      return NextResponse.json({ error: "content_output_id is required" }, { status: 400 })
    }

    const serviceClient = await createServiceClient()
    const owned = await verifyContentOutputOwnership(serviceClient, String(content_output_id), user.id)
    if (!owned) return NextResponse.json({ error: "Content output not found" }, { status: 404 })
    // ENG-1179 — a video carousel posts only as an Instagram carousel (video first); here it would
    // lose the video or the slides.
    if (isInstagramOnlyVideoContent(owned.content)) {
      return NextResponse.json({ error: "This video posts to Instagram only." }, { status: 422 })
    }

    // Research-source provenance gate (#provenance / AE9): client-supplied caption, so the sources
    // (a compact block sized to LinkedIn's limit for an image output) are appended here. Runs BEFORE
    // the compliance chokepoint (matching the /api/social/post reference) so a derived piece with no
    // attachable sources 422s here and never transitions the compliance piece to 'publishing' — and so
    // the compliance caption pre-screen below sees the exact sourced caption that will ship. No
    // hasSourcesBlock short-circuit — applyCaptionSources checks sources.length first.
    const sourced = applyCaptionSources(owned, typeof text === "string" ? text : "", "linkedin")
    if (sourced.blocked) {
      // ENG-298 R8 — one row per refusal, at the refusal site. Best-effort: never changes this response.
      await recordPublishRefusal(serviceClient, {
        surface: 'linkedin_post_image',
        gate: 'sources',
        reason: sourced.reason,
        contentOutputId: owned.id,
        workspaceId: owned.client_workspace_id,
        contentClass: owned.content_class,
      })
      return NextResponse.json(
        { error: `Cannot publish: ${sourced.reason}.`, code: "sources_required" },
        { status: 422 }
      )
    }
    // Truncate HERE, before the chokepoint — not inside the poster. LinkedIn's 3000-char cut takes
    // the TAIL, which is exactly where ENG-185 appends a graphic's mandated disclaimer, so a guard
    // that judged the untruncated string would clear a post whose disclaimer LinkedIn then removed.
    // The guard must see the byte-identical string that ships; `truncateCommentaryForLinkedIn` is
    // idempotent, so the poster's own call is now a no-op.
    const captionToPublish = truncateCommentaryForLinkedIn(sourced.caption)

    // Compliance chokepoint (U6/KTD7): no regulated publish without a valid approval. No-op otherwise.
    // Pre-screens the sourced caption that will actually ship.
    // Editorial approval gate (shared with /api/social/post). This legacy route
    // reaches the SAME content_output, so without it an operator blocked on the
    // unified route could publish an unapproved client piece here instead.
    //
    // Placed AFTER the source-provenance 422 (so it never shadows it) but BEFORE
    // the compliance chokepoint: assertPublishAllowed's `beginPublishing` moves a
    // regulated piece to 'publishing', and refusing after that would strand it
    // in flight with no channels to settle it.

    // ─── Workspace authorization + O6 onboarding lock (ENG-247) ───
    //
    // Keyed on the SERVER-owned `owned.client_workspace_id`, never a request field. NULL means
    // self-serve personal content, which has no workspace to authorize against and must not be
    // gated — gating it unconditionally would brick the personal library.
    //
    // Why this route needed it despite being personal-account-only. Its credentials come from
    // `downloadTokenData(serviceClient, userId, ...)`, keyed by user id, so it cannot reach a
    // client's channel — that part of the six-surface audit (#525) holds. What it CAN do is take an
    // APPROVED client piece and publish it to the operator's own account, and
    // `verifyContentOutputOwnership` tests `runs.publisher_id = user.id`, which is a historical
    // fact. `resolveWorkspaceActor` is the one place `created_by = actor OR is_staff(actor)` is
    // re-read per side-effecting call, so without it a revoked staff member keeps that ability
    // indefinitely, and an archived client stays publishable here when WordPress and content-feed
    // already refuse it.
    //
    // Placed AFTER the source-provenance 422 (so it never shadows it) and BEFORE the compliance
    // chokepoint, matching the /api/social/post and WordPress reference order: refusing after
    // `beginPublishing` would strand a regulated piece in flight with no channel to settle it.
    const gatedWorkspaceId = (owned as { client_workspace_id?: string | null }).client_workspace_id
    if (gatedWorkspaceId) {
      const actor = await resolveWorkspaceActor(gatedWorkspaceId, user.id, serviceClient, {
        requireOnboarded: true,
      })
      if (!actor.ok) return workspaceActorErrorResponse(actor)
    }

    const approval = await blockedByApprovalGate(owned, (wsId) =>
      isRegulatedWorkspace(serviceClient, wsId),
    )
    if (approval.blocked) return NextResponse.json({ error: approval.blocked }, { status: 400 })
    const cancelled = await blockedByCancelledPlanItem(serviceClient, String(content_output_id))
    if (cancelled) return NextResponse.json({ error: cancelled }, { status: 400 })
    // ENG-2375: the picture is read with the service key, and the row is its maker's to edit.
    const picture = imageToPost(owned)
    const pictureDenial = picture ? await piecePictureDenial(serviceClient, owned, user.id, [picture]) : null
    if (pictureDenial) return pictureDenial

    let clearanceRegulated = false
    try {
      const clearance = await assertPublishAllowed(serviceClient, String(content_output_id), user.id, captionToPublish)
      clearanceRegulated = clearance.regulated
      if (clearance.regulated) await beginPublishing(serviceClient, String(content_output_id), user.id)
    } catch (e) {
      const mapped = publishBlockedToHttp(e)
      if (mapped) return NextResponse.json(mapped.body, { status: mapped.status })
      throw e
    }

    // Fail closed when the approval gate exempted this piece as regulated but the
    // compliance guard does not treat it as regulated -- the two resolve the
    // workspace from different columns, so a divergence would pass a piece that
    // neither gate approved.
    if (approval.exemptedAsRegulated && !clearanceRegulated) {
      console.error('[publish] Approval gate exempted a piece the compliance guard does not treat as regulated', {
        contentOutputId: String(content_output_id),
        workspaceId: owned.client_workspace_id,
      })
      return NextResponse.json({ error: APPROVAL_REQUIRED_MESSAGE }, { status: 400 })
    }

    const chosenImage = imageToPost(owned)
    if (!chosenImage) {
      return NextResponse.json({ error: "No images found on this content output" }, { status: 400 })
    }

    const claimed = await tryClaimPostUpload(serviceClient, {
      publisherId: user.id,
      contentOutputId: String(content_output_id),
      platform: "linkedin",
      postType: "single_image_li",
      payload: {
        text: captionToPublish,
        visibility: visibility === "CONNECTIONS" ? "CONNECTIONS" : "PUBLIC",
        kind: "single_image",
      },
    })
    if (!claimed) {
      return NextResponse.json(
        { error: "A LinkedIn post is already in progress for this content." },
        { status: 409 }
      )
    }

    after(
      postSingleImageToLinkedIn(
        user.id,
        String(content_output_id),
        captionToPublish,
        visibility === "CONNECTIONS" ? "CONNECTIONS" : "PUBLIC",
        chosenImage
      )
    )

    return NextResponse.json({ message: "LinkedIn single-image post started." })
  } catch (err) {
    console.error("[LinkedIn Post Image] Error:", err)
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}
