import { google } from "googleapis"
import * as fs from "fs"
import * as path from "path"
import { v4 as uuidv4 } from "uuid"
import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { createOAuthClient } from "../route"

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
    // Download stored OAuth tokens
    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from("videos")
      .download(`${userId}/youtube/token.json`)

    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)

    const tokens = JSON.parse(await tokenData.text())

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

    // Download video from Supabase Storage
    const { data: videoData, error: videoError } = await serviceClient.storage
      .from("videos")
      .download(extractSupabasePath(videoUrl))

    if (videoError) throw new Error(`Video download failed: ${videoError.message}`)

    // Write to /tmp (Vercel-compatible)
    const tempDir = "/tmp"
    const tempVideoPath = path.join(tempDir, `video_${uuidv4()}.mp4`)
    fs.writeFileSync(tempVideoPath, Buffer.from(await videoData.arrayBuffer()))

    const youtube = google.youtube({ version: "v3", auth: oauth2Client })

    try {
      const response = await youtube.videos.insert({
        part: ["snippet", "status"],
        requestBody: {
          snippet: { title, description, tags: tags ?? [], categoryId: "22" },
          status: { privacyStatus: privacy ?? "unlisted" },
        },
        media: { body: fs.createReadStream(tempVideoPath) },
      })

      const youtubeVideoId = response.data.id
      const youtubeUrl = `https://www.youtube.com/watch?v=${youtubeVideoId}`

      // Update content_outputs with success status
      await serviceClient
        .from("content_outputs")
        .update({
          youtube_upload_status: "completed",
          youtube_video_id: youtubeVideoId,
          youtube_url: youtubeUrl,
        })
        .eq("id", contentOutputId)

      console.log("[YouTube Upload] Complete. Video ID:", youtubeVideoId)
    } finally {
      fs.unlink(tempVideoPath, () => {})
    }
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

    const { content_output_id, title, description, privacy, tags } = await req.json()

    if (!content_output_id || !title) {
      return NextResponse.json(
        { error: "content_output_id and title are required" },
        { status: 400 }
      )
    }

    // Look up video URL server-side from content_outputs
    const serviceClient = await createServiceClient()
    const { data: output, error: outputError } = await serviceClient
      .from("content_outputs")
      .select("video_url")
      .eq("id", content_output_id)
      .single()

    if (outputError || !output?.video_url) {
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
        output.video_url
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
