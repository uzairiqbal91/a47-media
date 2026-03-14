import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { parseSupabaseVideoUrl } from "@/lib/storage/parseSupabaseVideoUrl"

const GRAPH_API = "https://graph.facebook.com/v22.0"

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

async function getAccessToken(
  token_data: Record<string, unknown>,
  target_type: "personal" | "page",
  page_id?: string
): Promise<{ access_token: string; target_id: string }> {
  if (target_type === "page") {
    const pages = token_data.pages as Array<Record<string, string>> | undefined
    const page = pages?.find((p) => p.page_id === page_id)
    if (!page) throw new Error(`Page ${page_id} not found in token data`)
    return { access_token: page.page_access_token, target_id: page.page_id }
  }
  return {
    access_token: token_data.user_access_token as string,
    target_id: token_data.user_id as string,
  }
}

async function uploadToFacebook(
  userId: string,
  contentOutputId: string,
  title: string,
  description: string,
  targetType: "personal" | "page",
  pageId: string | undefined,
  videoUrl: string
): Promise<void> {
  const serviceClient = await createServiceClient()

  // Update status to uploading
  await serviceClient
    .from("content_output_posts")
    .upsert(
      {
        publisher_id: userId,
        content_output_id: contentOutputId,
        platform: "facebook",
        method: "api",
        status: "uploading",
        error_message: null,
        payload: pageId ? { target_type: targetType, page_id: pageId } : { target_type: targetType },
      },
      { onConflict: "content_output_id,platform" }
    )

  try {
    // Download stored OAuth tokens
    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .download(`${userId}/facebook/token.json`)

    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)

    const token_data = JSON.parse(await tokenData.text())
    console.log("[Facebook Upload] Token scopes:", token_data) // check what's in here
 
    const { access_token, target_id } = await getAccessToken(token_data, targetType, pageId)

    // Download video from Supabase Storage
    const { bucket, path: objectPath } = parseSupabaseVideoUrl(videoUrl)
    const { data: videoData, error: videoError } = await serviceClient.storage
      .from(bucket)
      .download(objectPath)

    if (videoError) throw new Error(`Video download failed: ${videoError.message}`)

    const videoBuffer = Buffer.from(await videoData.arrayBuffer())
    const file_size = videoBuffer.length

    // Phase 1: Initialize resumable upload
    const initRes = await fetch(`${GRAPH_API}/${target_id}/videos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        upload_phase: "start",
        file_size,
        access_token,
      }),
    })

    const initData = await initRes.json()
    if (!initRes.ok) throw new Error(initData?.error?.message ?? "Failed to initialize upload")

    const upload_session_id: string = initData.upload_session_id
    const video_id: string = initData.video_id

    // Phase 2: Upload video chunk
    const formData = new FormData()
    formData.append("upload_phase", "transfer")
    formData.append("upload_session_id", upload_session_id)
    formData.append("start_offset", "0")
    formData.append("access_token", access_token)
    formData.append(
      "video_file_chunk",
      new Blob([videoBuffer], { type: "video/mp4" }),
      "video.mp4"
    )

    const uploadRes = await fetch(`${GRAPH_API}/${target_id}/videos`, {
      method: "POST",
      body: formData,
    })

    const uploadData = await uploadRes.json()
    if (!uploadRes.ok) throw new Error(uploadData?.error?.message ?? "Failed to upload video")

    // Phase 3: Finish upload
    const finishRes = await fetch(`${GRAPH_API}/${target_id}/videos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        upload_phase: "finish",
        upload_session_id,
        access_token,
        title,
        description,
      }),
    })

    const finishData = await finishRes.json()
    if (!finishRes.ok) throw new Error(finishData?.error?.message ?? "Failed to finish upload")

    // Construct Facebook video URL (upload API doesn't return one)
    const facebookUrl = `https://www.facebook.com/${target_id}/videos/${video_id}/`

    // Update post row with success status
    await serviceClient
      .from("content_output_posts")
      .update({
        status: "completed",
        external_id: video_id,
        url: facebookUrl,
        error_message: null,
      })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "facebook")

    // Create success notification
    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Facebook upload complete",
      message: `"${title}" has been uploaded to Facebook.`,
      preview_data: { facebook_url: facebookUrl, facebook_video_id: video_id },
      is_read: false,
    })

    console.log("[Facebook Upload] Complete. Video ID:", video_id)
  } catch (err) {
    const errorMessage = getErrorMessage(err)
    console.error("[Facebook Upload] Failed:", errorMessage)

    // Update post row with failure status
    await serviceClient
      .from("content_output_posts")
      .update({ status: "failed", error_message: "Upload failed. Please try again." })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "facebook")

    // Create failure notification
    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Facebook upload failed",
      message: `"${title}" failed to upload to Facebook. Please try again.`,
      is_read: false,
    })

    // If auth error, mark connection as disconnected
    const errorMsg = errorMessage.toLowerCase()
    if (
      errorMsg.includes("oauthexception") ||
      errorMsg.includes("token has expired") ||
      errorMsg.includes("session has expired") ||
      errorMsg.includes("invalid oauth")
    ) {
      await serviceClient
        .from("social_connections")
        .update({ connected: false, connected_at: null })
        .eq("publisher_id", userId)
        .eq("platform", "facebook")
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

    const { content_output_id, title, description, target_type, page_id } = await req.json()

    if (!content_output_id || !title || !target_type) {
      return NextResponse.json(
        { error: "content_output_id, title, and target_type are required" },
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
      uploadToFacebook(
        user.id,
        content_output_id,
        title,
        description || "",
        target_type,
        page_id,
        output.video_url
      )
    )

    return NextResponse.json({
      message: "Video upload started! It may take a few minutes to appear on your Facebook.",
    })
  } catch (err) {
    console.error("[Facebook Post] Error:", err)
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}
