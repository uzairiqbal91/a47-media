import * as fs from "fs"
import * as path from "path"
import { v4 as uuidv4 } from "uuid"
import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { parseSupabaseVideoUrl } from "@/lib/storage/parseSupabaseVideoUrl"

const TIKTOK_API_BASE = "https://open.tiktokapis.com/v2"

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

/**
 * Get a valid TikTok access token, refreshing if expired.
 * Returns the access_token string.
 */
async function getValidAccessToken(
  userId: string,
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>
): Promise<string> {
  const { data: tokenData, error: tokenError } = await serviceClient.storage
    .from(OAUTH_TOKENS_BUCKET)
    .download(`${userId}/tiktok/token.json`)

  if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)

  const tokens = JSON.parse(await tokenData.text())

  // Check if access_token is expired (with 5 min buffer)
  const bufferMs = 5 * 60 * 1000
  if (tokens.expires_at && Date.now() > tokens.expires_at - bufferMs) {
    // Refresh the token
    const refreshRes = await fetch(`${TIKTOK_API_BASE}/oauth/token/`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: process.env.TIKTOK_CLIENT_KEY!,
        client_secret: process.env.TIKTOK_CLIENT_SECRET!,
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
      }),
    })

    const refreshData = await refreshRes.json()

    if (refreshData.error) {
      throw new Error(`Token refresh failed: ${refreshData.error_description || refreshData.error}`)
    }

    // Persist new tokens (refresh_token may change)
    const updatedTokens = {
      access_token: refreshData.access_token,
      refresh_token: refreshData.refresh_token,
      expires_in: refreshData.expires_in,
      expires_at: Date.now() + (refreshData.expires_in || 86400) * 1000,
      open_id: refreshData.open_id || tokens.open_id,
      scope: refreshData.scope || tokens.scope,
      token_type: refreshData.token_type || "Bearer",
    }

    await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .upload(`${userId}/tiktok/token.json`, Buffer.from(JSON.stringify(updatedTokens), "utf8"), {
        contentType: "application/json",
        upsert: true,
      })

    return updatedTokens.access_token
  }

  return tokens.access_token
}

async function uploadToTikTok(
  userId: string,
  videoId: string,
  caption: string,
  privacyLevel: string,
  videoUrl: string
): Promise<void> {
  const serviceClient = await createServiceClient()

  let tempVideoPath: string | null = null

  try {
    // Update status to uploading
    await serviceClient
      .from("content_output_posts")
      .upsert(
        {
          publisher_id: userId,
          content_output_id: videoId,
          platform: "tiktok",
          method: "api",
          status: "uploading",
          error_message: null,
          payload: { caption, privacy_level: privacyLevel },
        },
        { onConflict: "content_output_id,platform" }
      )

    // Get valid access token (refreshes if expired)
    const accessToken = await getValidAccessToken(userId, serviceClient)

    // Download video from Supabase Storage
    const { bucket, path: objectPath } = parseSupabaseVideoUrl(videoUrl)
    const { data: videoData, error: videoError } = await serviceClient.storage
      .from(bucket)
      .download(objectPath)

    if (videoError) throw new Error(`Video download failed: ${videoError.message}`)

    // Write to /tmp (Vercel-compatible)
    const videoBuffer = Buffer.from(await videoData.arrayBuffer())
    tempVideoPath = path.join("/tmp", `tiktok_${uuidv4()}.mp4`)
    fs.writeFileSync(tempVideoPath, videoBuffer)

    const videoSize = videoBuffer.length

    // Use single chunk for videos under 64MB (covers virtually all A47 videos)
    const CHUNK_SIZE = Math.min(videoSize, 64_000_000)
    const totalChunkCount = Math.ceil(videoSize / CHUNK_SIZE)

    // Step 1: Initialize Direct Post upload
    const initRes = await fetch(`${TIKTOK_API_BASE}/post/publish/video/init/`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        post_info: {
          privacy_level: privacyLevel,
          title: caption,
          disable_duet: false,
          disable_stitch: false,
          disable_comment: false,
          is_aigc: true,
          brand_content_toggle: false,
          brand_organic_toggle: false,
        },
        source_info: {
          source: "FILE_UPLOAD",
          video_size: videoSize,
          chunk_size: CHUNK_SIZE,
          total_chunk_count: totalChunkCount,
        },
      }),
    })

    const initData = await initRes.json()

    if (initData.error?.code && initData.error.code !== "ok") {
      throw new Error(`TikTok init failed: ${initData.error.code} — ${initData.error.message}`)
    }

    const { publish_id, upload_url } = initData.data

    // Step 2: Upload video chunks sequentially
    for (let i = 0; i < totalChunkCount; i++) {
      const start = i * CHUNK_SIZE
      const end = Math.min(start + CHUNK_SIZE, videoSize) - 1
      const chunk = videoBuffer.subarray(start, end + 1)

      const uploadRes = await fetch(upload_url, {
        method: "PUT",
        headers: {
          "Content-Type": "video/mp4",
          "Content-Length": String(chunk.length),
          "Content-Range": `bytes ${start}-${end}/${videoSize}`,
        },
        body: chunk,
      })

      // 206 = partial (more chunks), 201 = final chunk accepted
      if (uploadRes.status !== 206 && uploadRes.status !== 201) {
        throw new Error(`TikTok chunk upload failed: HTTP ${uploadRes.status}`)
      }
    }

    // Create success notification
    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "TikTok upload complete",
      message: `Your video has been uploaded to TikTok. It may take a few minutes to appear while TikTok processes it.`,
      preview_data: { tiktok_publish_id: publish_id },
      is_read: false,
    })

    await serviceClient
      .from("content_output_posts")
      .update({
        status: "completed",
        external_id: publish_id,
        url: null,
        error_message: null,
        payload: { caption, privacy_level: privacyLevel, publish_id },
      })
      .eq("content_output_id", videoId)
      .eq("platform", "tiktok")

    console.log("[TikTok Upload] Complete. Video ID:", videoId, "Publish ID:", publish_id)
  } catch (err) {
    const errorMessage = getErrorMessage(err)
    console.error("[TikTok Upload] Failed:", errorMessage)

    await serviceClient
      .from("content_output_posts")
      .update({ status: "failed", error_message: "Upload failed. Please try again." })
      .eq("content_output_id", videoId)
      .eq("platform", "tiktok")

    // Create failure notification
    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "TikTok upload failed",
      message: `Video failed to upload to TikTok. Please try again.`,
      is_read: false,
    })

    // If auth error, mark connection as disconnected
    const errorMsg = errorMessage.toLowerCase()
    if (
      errorMsg.includes("access_token_invalid") ||
      errorMsg.includes("token refresh failed") ||
      errorMsg.includes("scope_not_authorized")
    ) {
      await serviceClient
        .from("social_connections")
        .update({ connected: false, connected_at: null })
        .eq("publisher_id", userId)
        .eq("platform", "tiktok")
    }
  } finally {
    // Clean up temp file
    if (tempVideoPath) {
      fs.unlink(tempVideoPath, () => {})
    }
  }
}

export async function POST(req: NextRequest) {
  try {
    // Auth check — derive user_id from session
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { content_output_id, caption, privacy_level } = await req.json()

    if (!content_output_id || !caption) {
      return NextResponse.json(
        { error: "content_output_id and caption are required" },
        { status: 400 }
      )
    }

    const serviceClient = await createServiceClient()

    // Ownership check: verify content_output belongs to this user via runs table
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

    if (!output.video_url) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 })
    }

    // Use after() to extend function lifetime past response
    after(
      uploadToTikTok(
        user.id,
        content_output_id,
        caption,
        privacy_level || "SELF_ONLY",
        output.video_url
      )
    )

    return NextResponse.json({
      message: "Video upload started! It may take a few minutes to appear on your TikTok.",
    })
  } catch (err) {
    console.error("[TikTok Post] Error:", err)
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}
