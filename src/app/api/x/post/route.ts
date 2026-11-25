import type { SupabaseClient } from "@supabase/supabase-js"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET, downloadTokenData } from "@/lib/social/oauth-tokens-storage"
import { parseSupabaseVideoUrl } from "@/lib/storage/parseSupabaseVideoUrl"
import { blockedByCancelledPlanItem } from "@/lib/editorial/sweep/approve-from-plan"
import { APPROVAL_REQUIRED_MESSAGE, blockedByApprovalGate, verifyContentOutputOwnership } from "@/lib/social/verify-ownership"
import { isRegulatedWorkspace } from "@/lib/compliance/regulated"
import { assertPublishAllowed, publishBlockedToHttp } from "@/lib/compliance/publish-guard"
import { splitIntoTweetSegments } from "@/lib/social/x-tweet-segments"
import { beginPublishing } from "@/lib/compliance/publish-state"
import { applyCaptionSources } from "@/lib/content/publish-sources"
import { recordPublishRefusal } from "@/lib/content/publish-refusals"
import { isTweetThreadOutput, TweetThreadOutput } from "@/types/text-content"
import { durableDisplayLinks } from "@/lib/storage/durable-display-links"
import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import {
  getErrorMessage,
  tryClaimPostUpload,
  markPostCompleted,
  notifyPublisher,
  handlePostFailure,
  boundedParallel,
} from "@/lib/social/post-helpers"
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { isInstagramOnlyVideoContent } from "@/lib/content/agent-media-kinds"
import { piecePicturePath } from "@/lib/storage/owned-media-url"
import { pieceVideoSource } from "@/lib/storage/sign-ai-video-urls"
import { piecePictureDenial } from "@/lib/social/piece-picture-denial"

export const maxDuration = 300

/**
 * Safely parse an X API JSON response. If the body is not valid JSON (or empty),
 * fall back to plain text and include status code + raw body in the error.
 */
async function parseXJsonResponse(res: Response, context: string): Promise<Record<string, unknown>> {
  const text = await res.text()

  let data: Record<string, unknown> | null = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      // Non-JSON body; leave data as null and use text below.
    }
  }

  if (!res.ok) {
    const detail =
      String(data?.error_description ?? "") ||
      String(data?.error ?? "") ||
      String(data?.detail ?? "") ||
      text ||
      `X API request failed (${context}) with status ${res.status}`
    throw new Error(detail)
  }

  return data ?? {}
}

async function refreshTokenIfNeeded(token_data: Record<string, unknown>, user_id: string, serviceClient: SupabaseClient) {
  const now = Math.floor(Date.now() / 1000)

  const expiresAt = Number(token_data.expires_at ?? 0)

  // Refresh if token expires in less than 5 minutes
  if (expiresAt - now > 300) {
    return String(token_data.access_token)
  }

  const credentials = Buffer.from(
    `${process.env.X_CLIENT_ID!}:${process.env.X_CLIENT_SECRET!}`
  ).toString("base64")

  const refreshRes = await fetch("https://api.twitter.com/2/oauth2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${credentials}`,
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: String(token_data.refresh_token),
    }).toString(),
  })

  const refreshData = await parseXJsonResponse(refreshRes, "refresh_token")

  // Save updated token back to Supabase
  const updated_token_data = {
    ...token_data,
    access_token: refreshData.access_token,
    refresh_token: refreshData.refresh_token ?? token_data.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + (Number(refreshData.expires_in) || 7200),
  }

  await serviceClient.storage
    .from(OAUTH_TOKENS_BUCKET)
    .upload(`${user_id}/x/token.json`, Buffer.from(JSON.stringify(updated_token_data, null, 2), "utf8"), {
      contentType: "application/json",
      upsert: true,
    })

  return String(refreshData.access_token)
}

/** Up to 4 generated images of the content output. */
function imagesToPost(owned: { generated_image_urls?: unknown }): string[] {
  const urls = Array.isArray(owned.generated_image_urls) ? owned.generated_image_urls : []
  return Array.from(new Set(urls.filter((url): url is string => typeof url === "string"))).slice(0, 4)
}

export async function POST(req: NextRequest) {
  try {
    // 1. Authenticate user from session
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const externalDenial = await forbidExternalUser(user.id)
    if (externalDenial) return externalDenial

    // ENG-588 — a signed picture link pasted into the tweet is neither posted nor saved.
    const { content_output_id, tweet_text } = durableDisplayLinks(await req.json())

    if (!content_output_id) {
      return NextResponse.json({ error: "content_output_id is required" }, { status: 400 })
    }

    const serviceClient = await createServiceClient()

    // 2. Ownership check via shared IDOR guard
    const owned = await verifyContentOutputOwnership(
      serviceClient,
      String(content_output_id),
      user.id
    )

    if (!owned) {
      return NextResponse.json({ error: "Content output not found" }, { status: 404 })
    }
    // ENG-1179 — a video carousel posts only as an Instagram carousel (video first); here it would
    // lose the video or the slides.
    if (isInstagramOnlyVideoContent(owned.content)) {
      return NextResponse.json({ error: "This video posts to Instagram only." }, { status: 422 })
    }

    // Research-source provenance gate (#provenance / AE9): a research-derived piece must ship its
    // sources. Runs BEFORE the compliance chokepoint (matching the /api/social/post reference) so a
    // derived piece with no attachable sources 422s here and never transitions the compliance piece
    // to 'publishing' — and so the compliance caption pre-screen below sees the exact sourced caption
    // that will ship. The X route takes CLIENT-SUPPLIED tweet text, so applyCaptionSources is the only
    // hook that makes the sources ride the thread: it refuses a derived piece with no attachable
    // sources, and otherwise appends a footnote/compact block. The appended tail is split into
    // 280-char segments alongside the tweet body (structured-thread path pushes it as trailing
    // segments). Do NOT add a hasSourcesBlock short-circuit here — a client caption containing the
    // literal "Sources:" would be a one-line bypass; applyCaptionSources checks sources.length BEFORE
    // its idempotency test.
    const baseTweet = String(tweet_text ?? "")
    const sourced = applyCaptionSources(owned, baseTweet, "x")
    if (sourced.blocked) {
      // ENG-298 R8 — one row per refusal, at the refusal site. Best-effort: never changes this response.
      await recordPublishRefusal(serviceClient, {
        surface: 'x_post',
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
    const sourcedTweet = sourced.caption
    // Structured thread publishing ignores `tweet_text`, so carry the gate's canonical verified
    // block explicitly. Inferring it from the appended string loses citations when the client text
    // already contains that exact block (the append is idempotent, making the old string tail empty).
    const sourcesTail = sourced.sourceBlock ?? sourcedTweet.slice(baseTweet.length)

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
    // ENG-2375: a picture is read with the service key, and the row is its maker's to edit. A video post sends none.
    const pictureDenial = owned.video_url ? null : await piecePictureDenial(serviceClient, owned, user.id, imagesToPost(owned))
    if (pictureDenial) return pictureDenial

    // ENG-185: judge the segment that CARRIES THE IMAGE, not the concatenation.
    //
    // X is a thread, not a single post. `splitIntoTweetSegments` breaks on blank lines FIRST — before
    // any length test — and `body.media` is attached only to the first segment. So a regulated
    // graphic shipped in a tweet carrying the editorial claim with the mandated disclaimer demoted to
    // a reply, while the guard, handed the whole string, saw the disclaimer and cleared it. Same
    // class as the LinkedIn truncation: a post-guard transformation the guard never sees.
    //
    // `composeDisclosedCaption` no longer contributes the blank line (it joins with a single `\n`),
    // but the split still happens two other ways — a blank line anywhere in the body, which is how
    // `resolveGraphicCaption` composes hook + body, and any caption over 280 characters. Both leave
    // the disclaimer in tweet 2, so this narrowing is not dead defence.
    //
    // Segment 1 is what the picture rides, so segment 1 is what has to carry the disclaimer. A
    // caption that cannot fit both is refused — the honest answer, not a silently split one; the
    // chokepoint's message names the two causes. Non-regulated posting is untouched: the guard is a
    // no-op there.
    const shippedFirstSegment = splitIntoTweetSegments(sourcedTweet)[0] ?? sourcedTweet

    let clearanceRegulated = false
    try {
      const clearance = await assertPublishAllowed(
        serviceClient,
        String(content_output_id),
        user.id,
        sourcedTweet, // whole thread — the prohibited-phrase pre-screen must still see all of it
        shippedFirstSegment, // …but the disclaimer has to be on the tweet the picture rides
      )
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

    const video_url = owned.video_url ?? null
    const video_status = owned.video_status ?? null

    // Reject incomplete/failed videos
    if (video_url && video_status !== "completed") {
      return NextResponse.json({ error: "Video is not ready for posting" }, { status: 400 })
    }

    const uniqueImageUrls = imagesToPost(owned)

    // Atomically claim the uploading slot.
    const claimed = await tryClaimPostUpload(serviceClient, {
      publisherId: user.id,
      contentOutputId: String(content_output_id),
      platform: "x",
      payload: { tweet_text: sourcedTweet },
    })
    if (!claimed) {
      return NextResponse.json(
        { error: "A post to X is already in progress for this content." },
        { status: 409 }
      )
    }

    after(postToX(user.id, content_output_id, sourcedTweet, video_url, uniqueImageUrls, sourcesTail))

    return NextResponse.json({ message: "X post started." })
  } catch (err) {
    // Best-effort failure notification
    try {
      const supabase = await createClient()
      const { data: { user: failUser } } = await supabase.auth.getUser()
      if (failUser) {
        const svc = await createServiceClient()
        await svc.from("notifications").insert({
          publisher_id: failUser.id,
          type: "system",
          title: "X post failed",
          message: `Video failed to post to X. Please try again.`,
          is_read: false,
        })
      }
    } catch { /* best-effort */ }

    console.error("[X Post] Error:", getErrorMessage(err))
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}

async function postToX(
  userId: string,
  contentOutputId: string,
  tweetText: string,
  videoUrl: string | null,
  imageUrls: string[],
  // Research-sources footnote/compact block already appended to `tweetText` (used by the video +
  // fallback-split paths). The structured-thread path ignores tweetText, so it appends this tail as
  // its own trailing thread segments — the sources ride the thread either way (#provenance / AE9).
  sourcesTail = ""
): Promise<void> {
  const serviceClient = await createServiceClient()
  // Note: the uploading slot was already claimed by the synchronous handler
  // via tryClaimPostUpload before this background task was scheduled.

  // Helper to upload a single image to X (returns media_id_string). Used for text-only tweets.
  const uploadImageToX = async (access_token: string, imageUrl: string): Promise<string> => {
    const named = parseSupabaseVideoUrl(imageUrl)
    const bucket = named.bucket
    const path = piecePicturePath(userId, bucket, named.path)
    if (!path) throw new Error("Image is not in this account's storage")
    const { data, error } = await serviceClient.storage.from(bucket).download(path)
    if (error) throw new Error(`Image download failed: ${error.message}`)

    const buffer = Buffer.from(await (data as Blob).arrayBuffer())
    const lowerPath = path.toLowerCase()
    let mime = "image/jpeg"
    if (lowerPath.endsWith(".png")) mime = "image/png"
    else if (lowerPath.endsWith(".webp")) mime = "image/webp"

    const formData = new FormData()
    formData.append("media", new Blob([buffer], { type: mime }), "image")
    formData.append("media_category", "tweet_image")

    const res = await fetch("https://api.x.com/2/media/upload", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${access_token}`,
      },
      body: formData,
    })

    const json = await parseXJsonResponse(res, "image_upload")
    const mediaId: string | undefined = (json.data as Record<string, unknown> | undefined)?.id as string | undefined
    if (!mediaId) throw new Error("Missing media id from X image upload response")
    return mediaId
  }

  try {
    const token_data = await downloadTokenData(serviceClient, userId, "x")
    const access_token = await refreshTokenIfNeeded(token_data, userId, serviceClient)

    // Prefer structured Tweet Thread content from the content_output row when available.
    let structuredSegments: string[] | null = null
    try {
      const { data: outputRow } = await serviceClient
        .from("content_outputs")
        .select("content")
        .eq("id", contentOutputId)
        .single()

      if (outputRow?.content && isTweetThreadOutput(outputRow.content)) {
        const thread = outputRow.content as TweetThreadOutput
        structuredSegments = Array.from(thread.content.tweets)
          .sort((a, b) => a.position - b.position)
          .map((t) => t.text?.trim() || "")
          .filter((t) => t.length > 0)
      }
    } catch (err) {
      console.warn("[X Post] Failed to load structured tweet thread content, falling back to text split:", getErrorMessage(err))
    }

    let firstTweetId: string | null = null
    let allTweetIds: string[] = []
    const imageMediaIds: string[] = []

    // Only attach images for text-only posts. X generally does not allow combining video + additional photos.
    if (!videoUrl && imageUrls.length > 0) {
      const results = await boundedParallel(
        imageUrls,
        async (url) => {
          try {
            return await uploadImageToX(access_token, url)
          } catch (err) {
            console.error("[X Post] Image upload failed, continuing without this image:", getErrorMessage(err))
            return null
          }
        },
        3
      )
      for (const id of results) {
        if (id) imageMediaIds.push(id)
      }
    }

    if (videoUrl) {
      // Existing behavior: upload video and post a single tweet with attached media.
      const source = await pieceVideoSource(serviceClient, { url: videoUrl, outputId: contentOutputId, makerId: userId })
      if (source?.kind !== "storage") throw new Error("Video is not in this account's storage")
      const { data: videoData, error: videoError } = await serviceClient.storage
        .from(source.bucket)
        .download(source.path)

      if (videoError) throw new Error(`Video download failed: ${videoError.message}`)

      const videoBlob = videoData as Blob
      const file_size = videoBlob.size

      // Guard against oversized videos exhausting serverless function memory
      const MAX_VIDEO_SIZE = 150 * 1024 * 1024 // 150 MB
      if (file_size > MAX_VIDEO_SIZE) {
        throw new Error("Video exceeds maximum upload size for X (150MB)")
      }

      const initRes = await fetch("https://api.x.com/2/media/upload/initialize", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          total_bytes: file_size,
          media_type: "video/mp4",
          media_category: "tweet_video",
        }),
      })

      const initData = await parseXJsonResponse(initRes, "video_init")

      const media_id: string = (initData.data as Record<string, unknown> | undefined)?.id as string
      if (!media_id) throw new Error("Missing media id from X video init response")

      // Upload in 1MB chunks to avoid 413 on the v2 append endpoint
      const CHUNK_SIZE = 1 * 1024 * 1024 // 1 MB
      const totalChunks = Math.ceil(file_size / CHUNK_SIZE)

      for (let i = 0; i < totalChunks; i++) {
        const start = i * CHUNK_SIZE
        const end = Math.min(start + CHUNK_SIZE, file_size)
        const chunk = Buffer.from(await videoBlob.slice(start, end).arrayBuffer())

        const appendFormData = new FormData()
        appendFormData.append("segment_index", String(i))
        appendFormData.append(
          "media",
          new Blob([chunk], { type: "video/mp4" }),
          "video.mp4"
        )

        const appendRes = await fetch(`https://api.x.com/2/media/upload/${media_id}/append`, {
          method: "POST",
          headers: { Authorization: `Bearer ${access_token}` },
          body: appendFormData,
        })

        if (!appendRes.ok) {
          await parseXJsonResponse(appendRes, "video_append")
        }
      }

      const finalizeRes = await fetch(`https://api.x.com/2/media/upload/${media_id}/finalize`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${access_token}`,
        },
      })

      const finalizeData = await parseXJsonResponse(finalizeRes, "video_finalize")

      if ((finalizeData.data as Record<string, unknown> | undefined)?.processing_info) {
        let processingInfo = (finalizeData.data as Record<string, unknown>).processing_info as Record<string, unknown>
        const MAX_POLL_ITERATIONS = 30
        const MAX_POLL_MS = 240_000 // 4 min — leave 1 min for tweet creation
        const pollStart = Date.now()
        let pollIterations = 0

        while (processingInfo.state === "pending" || processingInfo.state === "in_progress") {
          if (++pollIterations > MAX_POLL_ITERATIONS || Date.now() - pollStart > MAX_POLL_MS) {
            throw new Error("Video processing timed out on X after polling limit reached")
          }

          const waitSeconds = (processingInfo.check_after_secs as number) ?? 5
          await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000))

          const statusRes = await fetch(
            `https://api.x.com/2/media/upload?media_id=${media_id}`,
            { headers: { Authorization: `Bearer ${access_token}` } }
          )
          const statusData = await parseXJsonResponse(statusRes, "video_status")
          const next = (statusData.data as Record<string, unknown> | undefined)?.processing_info
          if (next) processingInfo = next as Record<string, unknown>

          if (processingInfo?.state === "failed") throw new Error("Video processing failed on X")
        }

        // Validate terminal state before proceeding
        if (processingInfo.state !== "succeeded") {
          throw new Error(`Video processing ended with unexpected state: ${processingInfo.state}`)
        }
      }

      const tweetRes = await fetch("https://api.twitter.com/2/tweets", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: tweetText,
          media: { media_ids: [media_id] },
        }),
      })

      const tweetData = await parseXJsonResponse(tweetRes, "tweet_with_video")

      const tweetId = (tweetData.data as Record<string, unknown> | undefined)?.id as string | undefined
      if (!tweetId) throw new Error("Missing tweet id from X response")
      firstTweetId = tweetId
      allTweetIds = [tweetId]
    } else {
      // New behavior: text-only post (thread support).
      // Prefer structured Tweet Thread segments when available; otherwise fall back to 280-char splitting.
      // Structured segments come straight from the DB and ignore `tweetText`, so the research-sources
      // tail (already baked into `tweetText` for the fallback path) is appended here as its own
      // segment(s), split to the 280-char budget — the sources ride the thread tail (#provenance).
      const segments = structuredSegments && structuredSegments.length > 0
        ? [...structuredSegments, ...(sourcesTail.trim() ? splitIntoTweetSegments(sourcesTail) : [])]
        : splitIntoTweetSegments(tweetText)
      if (!segments.length) throw new Error("Tweet text is empty")

      let previousId: string | null = null
      for (const segment of segments) {
        const body: { text: string; reply?: { in_reply_to_tweet_id: string }; media?: { media_ids: string[] } } = { text: segment }
        if (previousId) {
          body.reply = { in_reply_to_tweet_id: previousId }
        } else if (imageMediaIds.length > 0) {
          body.media = { media_ids: imageMediaIds }
        }

        const res = await fetch("https://api.twitter.com/2/tweets", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        })

        const data = await parseXJsonResponse(res, "tweet_thread_segment")
        const id = (data.data as Record<string, unknown> | undefined)?.id as string | undefined
        if (!id) throw new Error("Missing tweet id from X response")
        if (!firstTweetId) firstTweetId = id
        previousId = id
        allTweetIds.push(id)
      }
    }

    const tweetId = firstTweetId
    const tweetUrl = tweetId ? `https://x.com/i/status/${tweetId}` : null

    await markPostCompleted(serviceClient, {
      contentOutputId,
      platform: "x",
      externalId: tweetId,
      url: tweetUrl,
      payload: {
        tweet_text: tweetText,
        tweet_ids: allTweetIds,
        has_video: Boolean(videoUrl),
      },
    })

    const contentLabel = videoUrl ? "video" : imageMediaIds.length > 0 ? "image" : "post"
    await notifyPublisher(serviceClient, {
      publisherId: userId,
      title: "Posted to X",
      message: `Your ${contentLabel} has been posted to X.`,
      previewData: { tweet_id: tweetId, tweet_url: tweetUrl },
    })
  } catch (err) {
    await handlePostFailure(serviceClient, {
      userId,
      contentOutputId,
      platform: "x",
      error: err,
      notificationTitle: "X post failed",
      notificationMessage: "Failed to post to X.",
    })
  }
}
