import { google } from "googleapis"
import { Readable } from "stream"
import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { createOAuthClient } from "../route"

export const maxDuration = 300 // 5 minutes — requires Vercel Pro

function extractSupabasePath(publicUrl: string): string {
  const marker = "/object/public/videos/"
  const idx = publicUrl.indexOf(marker)
  return idx === -1 ? publicUrl : publicUrl.slice(idx + marker.length)
}

async function uploadToYoutube(
  userId: string,
  contentOutputId: string,
  title: string,
  description: string,
  privacy: string,
  tags: string[],
  videoUrl: string
): Promise<void> {
  const serviceClient = await createServiceClient()

  // Update status to uploading
  await serviceClient
    .from("content_outputs")
    .update({ youtube_upload_status: "uploading" })
    .eq("id", contentOutputId)

  try {
    console.log("[YouTube Upload] Step 1: Downloading OAuth token...")
    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from("videos")
      .download(`${userId}/youtube/token.json`)

    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)

    const tokens = JSON.parse(await tokenData.text())
    console.log("[YouTube Upload] Step 2: Token loaded, setting credentials...")

    const oauth2Client = createOAuthClient()
    oauth2Client.setCredentials(tokens)

    // Handle token refresh — persist merged tokens
    oauth2Client.on("tokens", async (newTokens) => {
      const merged = { ...tokens, ...newTokens }
      await serviceClient.storage
        .from("videos")
        .upload(`${userId}/youtube/token.json`, Buffer.from(JSON.stringify(merged), "utf8"), {
          contentType: "application/json",
          upsert: true,
        })
    })

    console.log("[YouTube Upload] Step 3: Downloading video from Supabase...")
    const { data: videoData, error: videoError } = await serviceClient.storage
      .from("videos")
      .download(extractSupabasePath(videoUrl))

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
      .from("content_outputs")
      .update({
        youtube_upload_status: "completed",
        youtube_video_id: youtubeVideoId,
        youtube_url: youtubeUrl,
      })
      .eq("id", contentOutputId)

    console.log("[YouTube Upload] Complete. Video ID:", youtubeVideoId)
  } catch (err) {
    console.error("[YouTube Upload] Failed:", (err as Error).message)

    // Update content_outputs with failure status
    await serviceClient
      .from("content_outputs")
      .update({ youtube_upload_status: "failed" })
      .eq("id", contentOutputId)

    // If auth error, mark connection as disconnected
    const errorMsg = (err as Error).message.toLowerCase()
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

    const { content_output_id, title, description, privacy, tags, video_url } = await req.json()

    if (!content_output_id || !title) {
      return NextResponse.json(
        { error: "content_output_id and title are required" },
        { status: 400 }
      )
    }

    const serviceClient = await createServiceClient()

    // Use passed video_url, or fall back to DB lookup
    let resolvedVideoUrl = video_url
    if (!resolvedVideoUrl) {
      const { data: output } = await serviceClient
        .from("content_outputs")
        .select("video_url")
        .eq("id", content_output_id)
        .single()
      resolvedVideoUrl = output?.video_url
    }

    if (!resolvedVideoUrl) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 })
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
        resolvedVideoUrl
      )
    )

    return NextResponse.json({
      message: "Video upload started! It may take a few minutes to appear on your channel.",
    })
  } catch (err) {
    console.error("[YouTube Post] Error:", err)
    return NextResponse.json({ error: (err as Error).message }, { status: 500 })
  }
}