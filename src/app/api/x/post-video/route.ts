import { createClient, createServiceClient } from "@/lib/supabase/server"
import { parseSupabaseVideoUrl } from "@/lib/storage/parseSupabaseVideoUrl"
import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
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

  const refreshData = await refreshRes.json()
  if (!refreshRes.ok) throw new Error(refreshData?.error_description ?? "Failed to refresh token")

  // Save updated token back to Supabase
  const updated_token_data = {
    ...token_data,
    access_token: refreshData.access_token,
    refresh_token: refreshData.refresh_token ?? token_data.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + (refreshData.expires_in ?? 7200),
  }

  await serviceClient.storage
    .from("videos")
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
      .select("video_url, run_id")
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

    const video_url = output.video_url
    if (!video_url) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 })
    }

    after(postToX(user.id, content_output_id, tweet_text ?? "", video_url))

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
  videoUrl: string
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

  try {
    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from("videos")
      .download(`${userId}/x/token.json`)

    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)
    const token_data = JSON.parse(await tokenData.text())
    const access_token = await refreshTokenIfNeeded(token_data, userId, serviceClient)

    const { bucket, path: objectPath } = parseSupabaseVideoUrl(videoUrl)
    const { data: videoData, error: videoError } = await serviceClient.storage
      .from(bucket)
      .download(objectPath)

    if (videoError) throw new Error(`Video download failed: ${videoError.message}`)

    const videoBuffer = Buffer.from(await videoData.arrayBuffer())
    const file_size = videoBuffer.length

    const initRes = await fetch("https://upload.twitter.com/1.1/media/upload.json", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${access_token}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        command: "INIT",
        total_bytes: String(file_size),
        media_type: "video/mp4",
        media_category: "tweet_video",
      }).toString(),
    })

    const initData = await initRes.json()
    if (!initRes.ok) throw new Error(initData?.error ?? "Failed to initialize media upload")

    const media_id: string = initData.media_id_string

    const appendFormData = new FormData()
    appendFormData.append("command", "APPEND")
    appendFormData.append("media_id", media_id)
    appendFormData.append("segment_index", "0")
    appendFormData.append(
      "media",
      new Blob([videoBuffer], { type: "video/mp4" }),
      "video.mp4"
    )

    const appendRes = await fetch("https://upload.twitter.com/1.1/media/upload.json", {
      method: "POST",
      headers: { Authorization: `Bearer ${access_token}` },
      body: appendFormData,
    })

    if (!appendRes.ok) {
      const appendData = await appendRes.json()
      throw new Error(appendData?.error ?? "Failed to upload video chunk")
    }

    const finalizeRes = await fetch("https://upload.twitter.com/1.1/media/upload.json", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${access_token}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        command: "FINALIZE",
        media_id,
      }).toString(),
    })

    const finalizeData = await finalizeRes.json()
    if (!finalizeRes.ok) throw new Error(finalizeData?.error ?? "Failed to finalize media upload")

    if (finalizeData.processing_info) {
      let processingInfo = finalizeData.processing_info
      while (processingInfo.state === "pending" || processingInfo.state === "in_progress") {
        const waitSeconds = processingInfo.check_after_secs ?? 5
        await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000))

        const statusRes = await fetch(
          `https://upload.twitter.com/1.1/media/upload.json?command=STATUS&media_id=${media_id}`,
          { headers: { Authorization: `Bearer ${access_token}` } }
        )
        const statusData = await statusRes.json()
        processingInfo = statusData.processing_info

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

    const tweetData = await tweetRes.json()
    if (!tweetRes.ok) throw new Error(tweetData?.detail ?? "Failed to post tweet")

    const tweetId = tweetData.data?.id
    const tweetUrl = tweetId ? `https://x.com/i/status/${tweetId}` : null

    await serviceClient
      .from("content_output_posts")
      .update({
        status: "completed",
        external_id: tweetId,
        url: tweetUrl,
        error_message: null,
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
