import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { parseSupabaseVideoUrl } from "@/lib/storage/parseSupabaseVideoUrl"
import { isTweetThreadOutput, TweetThreadOutput } from "@/types/text-content"
import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

/**
 * Safely parse an X API JSON response. If the body is not valid JSON (or empty),
 * fall back to plain text and include status code + raw body in the error.
 */
async function parseXJsonResponse(res: Response, context: string): Promise<any> {
  const text = await res.text()

  let data: any = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      // Non-JSON body; leave data as null and use text below.
    }
  }

  if (!res.ok) {
    const detail =
      data?.error_description ||
      data?.error ||
      data?.detail ||
      text ||
      `X API request failed (${context}) with status ${res.status}`
    throw new Error(detail)
  }

  return data ?? {}
}

async function refreshTokenIfNeeded(token_data: any, user_id: string, serviceClient: any) {
  const now = Math.floor(Date.now() / 1000)

  // Refresh if token expires in less than 5 minutes
  if (token_data.expires_at - now > 300) {
    return token_data.access_token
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
      refresh_token: token_data.refresh_token,
    }).toString(),
  })

  const refreshData = await parseXJsonResponse(refreshRes, "refresh_token")

  // Save updated token back to Supabase
  const updated_token_data = {
    ...token_data,
    access_token: refreshData.access_token,
    refresh_token: refreshData.refresh_token ?? token_data.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + (refreshData.expires_in ?? 7200),
  }

  await serviceClient.storage
    .from(OAUTH_TOKENS_BUCKET)
    .upload(`${user_id}/x/token.json`, Buffer.from(JSON.stringify(updated_token_data, null, 2), "utf8"), {
      contentType: "application/json",
      upsert: true,
    })

  return refreshData.access_token
}

export async function POST(req: NextRequest) {
  try {
    // 1. Authenticate user from session
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { content_output_id, tweet_text } = await req.json()

    if (!content_output_id) {
      return NextResponse.json({ error: "content_output_id is required" }, { status: 400 })
    }

    const serviceClient = await createServiceClient()

    // 2. Ownership check: verify content_output belongs to this user via runs table
    const { data: output } = await serviceClient
      .from("content_outputs")
      .select("video_url, run_id, infographic_image, generated_image_urls")
      .eq("id", content_output_id)
      .single()

    if (!output?.run_id) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 })
    }

    const { data: run } = await serviceClient
      .from("runs")
      .select("publisher_id")
      .eq("id", output.run_id)
      .single()

    if (!run || run.publisher_id !== user.id) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 })
    }

    const video_url = output.video_url ?? null

    // Collect up to 4 image URLs from the content output (infographic + generated images).
    const imageUrls: string[] = []
    const infographicUrl = (output as any)?.infographic_image?.image_url as string | undefined
    if (infographicUrl) imageUrls.push(infographicUrl)
    const generated = (output as any)?.generated_image_urls as string[] | null | undefined
    if (Array.isArray(generated)) {
      for (const url of generated) {
        if (typeof url === "string") imageUrls.push(url)
      }
    }

    const uniqueImageUrls = Array.from(new Set(imageUrls)).slice(0, 4)

    after(postToX(user.id, content_output_id, tweet_text ?? "", video_url, uniqueImageUrls))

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
  imageUrls: string[]
): Promise<void> {
  const serviceClient = await createServiceClient()

  await serviceClient
    .from("content_output_posts")
    .upsert(
      {
        publisher_id: userId,
        content_output_id: contentOutputId,
        platform: "x",
        method: "api",
        status: "uploading",
        error_message: null,
        payload: { tweet_text: tweetText },
      },
      { onConflict: "content_output_id,platform" }
    )

  // Helper to split long text into 280-char segments (roughly per tweet), preferring to break on whitespace.
  const splitIntoTweetSegments = (text: string, maxLen = 280): string[] => {
    const cleaned = text.trim()
    if (!cleaned) return []

    // If the user already separated tweets with blank lines, respect that first.
    const paragraphs = cleaned.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
    const segments: string[] = []

    const pushChunked = (chunk: string) => {
      let remaining = chunk
      while (remaining.length > maxLen) {
        let sliceEnd = maxLen
        const lastSpace = remaining.lastIndexOf(" ", maxLen)
        if (lastSpace > maxLen * 0.6) {
          sliceEnd = lastSpace
        }
        segments.push(remaining.slice(0, sliceEnd).trim())
        remaining = remaining.slice(sliceEnd).trim()
      }
      if (remaining.length) segments.push(remaining)
    }

    if (paragraphs.length > 1) {
      for (const p of paragraphs) pushChunked(p)
    } else {
      pushChunked(cleaned)
    }

    return segments
  }

  // Helper to upload a single image to X (returns media_id_string). Used for text-only tweets.
  const uploadImageToX = async (access_token: string, imageUrl: string): Promise<string> => {
    const { bucket, path } = parseSupabaseVideoUrl(imageUrl)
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
    const mediaId: string | undefined = json.data?.id
    if (!mediaId) throw new Error("Missing media id from X image upload response")
    return mediaId
  }

  try {
    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .download(`${userId}/x/token.json`)

    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)
    const token_data = JSON.parse(await tokenData.text())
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
      for (const url of imageUrls) {
        try {
          const mediaId = await uploadImageToX(access_token, url)
          imageMediaIds.push(mediaId)
        } catch (err) {
          console.error("[X Post] Image upload failed, continuing without this image:", getErrorMessage(err))
        }
      }
    }

    if (videoUrl) {
      // Existing behavior: upload video and post a single tweet with attached media.
      const { bucket, path: objectPath } = parseSupabaseVideoUrl(videoUrl)
      const { data: videoData, error: videoError } = await serviceClient.storage
        .from(bucket)
        .download(objectPath)

      if (videoError) throw new Error(`Video download failed: ${videoError.message}`)

      const videoBuffer = Buffer.from(await videoData.arrayBuffer())
      const file_size = videoBuffer.length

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

      const media_id: string = initData.data?.id
      if (!media_id) throw new Error("Missing media id from X video init response")

      // Upload in 1MB chunks to avoid 413 on the v2 append endpoint
      const CHUNK_SIZE = 1 * 1024 * 1024 // 1 MB
      const totalChunks = Math.ceil(file_size / CHUNK_SIZE)

      for (let i = 0; i < totalChunks; i++) {
        const start = i * CHUNK_SIZE
        const end = Math.min(start + CHUNK_SIZE, file_size)
        const chunk = videoBuffer.subarray(start, end)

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

      if (finalizeData.data?.processing_info) {
        let processingInfo = finalizeData.data.processing_info
        while (processingInfo.state === "pending" || processingInfo.state === "in_progress") {
          const waitSeconds = processingInfo.check_after_secs ?? 5
          await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000))

          const statusRes = await fetch(
            `https://api.x.com/2/media/upload?media_id=${media_id}`,
            { headers: { Authorization: `Bearer ${access_token}` } }
          )
          const statusData = await parseXJsonResponse(statusRes, "video_status")
          processingInfo = statusData.data?.processing_info

          if (processingInfo?.state === "failed") throw new Error("Video processing failed on X")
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

      const tweetId = tweetData.data?.id
      if (!tweetId) throw new Error("Missing tweet id from X response")
      firstTweetId = tweetId
      allTweetIds = [tweetId]
    } else {
      // New behavior: text-only post (thread support).
      // Prefer structured Tweet Thread segments when available; otherwise fall back to 280-char splitting.
      const segments = structuredSegments && structuredSegments.length > 0
        ? structuredSegments
        : splitIntoTweetSegments(tweetText)
      if (!segments.length) throw new Error("Tweet text is empty")

      let previousId: string | null = null
      for (const segment of segments) {
        const body: Record<string, any> = { text: segment }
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
        const id = data.data?.id
        if (!id) throw new Error("Missing tweet id from X response")
        if (!firstTweetId) firstTweetId = id
        previousId = id
        allTweetIds.push(id)
      }
    }

    const tweetId = firstTweetId
    const tweetUrl = tweetId ? `https://x.com/i/status/${tweetId}` : null

    await serviceClient
      .from("content_output_posts")
      .update({
        status: "completed",
        external_id: tweetId,
        url: tweetUrl,
        error_message: null,
        payload: {
          tweet_text: tweetText,
          tweet_ids: allTweetIds,
          has_video: Boolean(videoUrl),
        },
      })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "x")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Posted to X",
      message: `Your video has been posted to X.`,
      preview_data: { tweet_id: tweetId, tweet_url: tweetUrl },
      is_read: false,
    })
  } catch (err) {
    const errorMessage = getErrorMessage(err)
    await serviceClient
      .from("content_output_posts")
      .update({ status: "failed", error_message: errorMessage })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "x")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "X post failed",
      message: `Video failed to post to X. ${errorMessage}`,
      is_read: false,
    })

    const msg = errorMessage.toLowerCase()
    if (msg.includes("unauthorized") || msg.includes("expired") || msg.includes("invalid") || msg.includes("token")) {
      await serviceClient
        .from("social_connections")
        .update({ connected: false, connected_at: null })
        .eq("publisher_id", userId)
        .eq("platform", "x")
    }
  }
}
