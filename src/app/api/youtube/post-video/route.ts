import { google } from "googleapis"
import { Readable } from "stream"
import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { parseSupabaseVideoUrl } from "@/lib/storage/parseSupabaseVideoUrl"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { createOAuthClient } from "../route"

export const maxDuration = 300 // 5 minutes — requires Vercel Pro

const VALID_PRIVACY = ["private", "unlisted", "public"] as const
const MAX_TITLE_LENGTH = 100
const MAX_DESCRIPTION_LENGTH = 5000

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

/** Shared helper: download OAuth token + create authenticated YouTube client */
async function getAuthenticatedYoutubeClient(
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>,
  userId: string
) {
  const { data: tokenData, error: tokenError } = await serviceClient.storage
    .from(OAUTH_TOKENS_BUCKET)
    .download(`${userId}/youtube/token.json`)

  if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)

  const tokens = JSON.parse(await tokenData.text())
  const oauth2Client = createOAuthClient()
  oauth2Client.setCredentials(tokens)

  // Handle token refresh — persist merged tokens
  oauth2Client.on("tokens", async (newTokens) => {
    const merged = { ...tokens, ...newTokens }
    await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .upload(`${userId}/youtube/token.json`, Buffer.from(JSON.stringify(merged), "utf8"), {
        contentType: "application/json",
        upsert: true,
      })
  })

  return { oauth2Client, tokens }
}

async function uploadToYoutube(
  userId: string,
  contentOutputId: string,
  title: string,
  description: string,
  privacy: string,
  tags: string[],
  videoUrl: string,
  preCheckedOAuthClient: InstanceType<typeof google.auth.OAuth2>
): Promise<void> {
  const serviceClient = await createServiceClient()

  // Update status to uploading
  await serviceClient
    .from("content_output_posts")
    .upsert(
      {
        publisher_id: userId,
        content_output_id: contentOutputId,
        platform: "youtube",
        method: "api",
        status: "uploading",
        error_message: null,
      },
      { onConflict: "content_output_id,platform" }
    )

  try {
    console.log("[YouTube Upload] Step 1: Using pre-checked OAuth client...")
    const oauth2Client = preCheckedOAuthClient
    console.log("[YouTube Upload] Step 2: Token loaded, setting credentials...")

    console.log("[YouTube Upload] Step 3: Downloading video from Supabase...")
    const { bucket, path: objectPath } = parseSupabaseVideoUrl(videoUrl)
    const { data: videoData, error: videoError } = await serviceClient.storage
      .from(bucket)
      .download(objectPath)

    if (videoError) throw new Error(`Video download failed: ${videoError.message}`)
    console.log("[YouTube Upload] Step 4: Video downloaded, starting YouTube upload...")

    // Buffer approach — most compatible with googleapis
    const videoBuffer = Buffer.from(await videoData.arrayBuffer())
    const videoStream = Readable.from(videoBuffer)

    const youtube = google.youtube({ version: "v3", auth: oauth2Client })

    const response = await youtube.videos.insert({
      part: ["snippet", "status"],
      requestBody: {
        snippet: { title, description, tags: tags ?? [], categoryId: "22" },
        status: { privacyStatus: privacy ?? "unlisted" },
      },
      media: { body: videoStream },
    })

    console.log("[YouTube Upload] Step 5: Upload complete, saving to DB...")
    const youtubeVideoId = response.data.id
    const youtubeUrl = `https://www.youtube.com/watch?v=${youtubeVideoId}`

    await serviceClient
      .from("content_output_posts")
      .update({
        status: "completed",
        external_id: youtubeVideoId,
        url: youtubeUrl,
        error_message: null,
      })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "youtube")

    // Create success notification
    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "YouTube upload complete",
      message: `"${title.slice(0, MAX_TITLE_LENGTH)}" has been uploaded to YouTube.`,
      preview_data: { youtube_url: youtubeUrl, youtube_video_id: youtubeVideoId },
      is_read: false,
    })

    console.log("[YouTube Upload] Complete. Video ID:", youtubeVideoId)
  } catch (err) {
    const errorMessage = getErrorMessage(err)
    console.error("[YouTube Upload] Failed:", errorMessage)

    // Map known errors to user-friendly messages; keep raw error in logs only
    const userFacingError = errorMessage.toLowerCase().includes("quota")
      ? "YouTube upload quota exceeded. Please try again later."
      : errorMessage.toLowerCase().includes("too large") || errorMessage.toLowerCase().includes("file size")
        ? "Video file is too large for YouTube."
        : errorMessage.toLowerCase().includes("invalid_grant") || errorMessage.toLowerCase().includes("token has been expired")
          ? "YouTube connection expired. Please reconnect in Settings."
          : "Upload failed. Please try again."

    await serviceClient
      .from("content_output_posts")
      .update({ status: "failed", error_message: userFacingError })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "youtube")

    // Create failure notification
    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "YouTube upload failed",
      message: `"${title.slice(0, MAX_TITLE_LENGTH)}" failed to upload. ${userFacingError}`,
      is_read: false,
    })

    // If auth error, mark connection as disconnected
    const errorMsg = errorMessage.toLowerCase()
    if (errorMsg.includes("invalid_grant") || errorMsg.includes("token has been expired or revoked")) {
      await serviceClient
        .from("social_connections")
        .update({ connected: false, connected_at: null })
        .eq("publisher_id", userId)
        .eq("platform", "youtube")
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

    const { content_output_id, title, description, privacy, tags } = await req.json()

    if (!content_output_id || !title) {
      return NextResponse.json(
        { error: "content_output_id and title are required" },
        { status: 400 }
      )
    }

    // Input validation
    if (title.length > MAX_TITLE_LENGTH) {
      return NextResponse.json({ error: `Title must be ${MAX_TITLE_LENGTH} characters or fewer` }, { status: 400 })
    }
    if (description && description.length > MAX_DESCRIPTION_LENGTH) {
      return NextResponse.json({ error: `Description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer` }, { status: 400 })
    }
    if (privacy && !VALID_PRIVACY.includes(privacy)) {
      return NextResponse.json({ error: "Invalid privacy setting. Must be private, unlisted, or public." }, { status: 400 })
    }

    const serviceClient = await createServiceClient()

    // Ownership check: verify content_output belongs to this user via runs join
    const { data: output } = await serviceClient
      .from("content_outputs")
      .select("video_url, run_id, runs!inner(publisher_id)")
      .eq("id", content_output_id)
      .eq("runs.publisher_id", user.id)
      .single()

    if (!output) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 })
    }

    const resolvedVideoUrl = output.video_url
    if (!resolvedVideoUrl) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 })
    }

    // Pre-check: verify the user has a YouTube channel before starting upload
    let preCheckedOAuthClient: InstanceType<typeof google.auth.OAuth2>
    try {
      const { oauth2Client } = await getAuthenticatedYoutubeClient(serviceClient, user.id)
      preCheckedOAuthClient = oauth2Client

      const yt = google.youtube({ version: "v3", auth: oauth2Client })
      const channelRes = await yt.channels.list({ part: ["id"], mine: true })
      const channels = channelRes.data.items ?? []

      if (channels.length === 0) {
        return NextResponse.json(
          { error: "Your Google account doesn't have a YouTube channel. Create one at youtube.com before posting." },
          { status: 400 }
        )
      }
    } catch (preCheckErr) {
      const msg = getErrorMessage(preCheckErr).toLowerCase()
      if (msg.includes("invalid_grant") || msg.includes("token has been expired or revoked")) {
        await serviceClient
          .from("social_connections")
          .update({ connected: false, connected_at: null })
          .eq("publisher_id", user.id)
          .eq("platform", "youtube")
        return NextResponse.json(
          { error: "YouTube connection expired. Please reconnect in Settings." },
          { status: 401 }
        )
      }
      console.error("[YouTube Pre-check] Failed:", getErrorMessage(preCheckErr))
      return NextResponse.json(
        { error: "YouTube pre-check failed. Please try again or reconnect your account." },
        { status: 500 }
      )
    }

    // Use after() to extend function lifetime past response
    after(
      uploadToYoutube(
        user.id,
        content_output_id,
        title,
        description || "",
        privacy || "unlisted",
        tags || [],
        resolvedVideoUrl,
        preCheckedOAuthClient
      )
    )

    return NextResponse.json({
      message: "Video upload started! It may take a few minutes to appear on your channel.",
    })
  } catch (err) {
    console.error("[YouTube Post] Error:", err)
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}
