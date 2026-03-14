import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { verifyContentOutputOwnership } from "@/lib/social/verify-ownership"
import {
  getErrorMessage,
  isPostAlreadyInProgress,
  markPostUploading,
  markPostCompleted,
  notifyPublisher,
  handlePostFailure,
} from "@/lib/social/post-helpers"
import { truncateCommentaryForLinkedIn } from "@/lib/social/linkedin-commentary-limit"

export const maxDuration = 300

async function postToLinkedInPostsApi(
  userId: string,
  contentOutputId: string,
  text: string,
  visibility: "PUBLIC" | "CONNECTIONS" = "PUBLIC"
) {
  const serviceClient = await createServiceClient()

  await markPostUploading(serviceClient, {
    publisherId: userId,
    contentOutputId,
    platform: "linkedin",
    postType: "text",
    payload: { text, visibility },
  })

  try {
    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .download(`${userId}/linkedin/token.json`)
    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)
    const token_data = JSON.parse(await tokenData.text())
    const access_token: string | undefined = token_data.access_token
    const member_urn: string | undefined = token_data.member_urn
    const expires_at: number | undefined = token_data.expires_at

    if (!access_token || !member_urn) throw new Error("LinkedIn connection is missing or invalid. Please reconnect.")
    const now = Math.floor(Date.now() / 1000)
    if (expires_at && expires_at <= now + 60) {
      throw new Error("LinkedIn connection expired. Please reconnect in Settings.")
    }

    const body = {
      author: member_urn,
      commentary: truncateCommentaryForLinkedIn(text),
      visibility,
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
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
      throw new Error(textBody || "LinkedIn post failed")
    }

    await markPostCompleted(serviceClient, {
      contentOutputId,
      platform: "linkedin",
      externalId,
      url: null,
      postType: "text",
    })

    await notifyPublisher(serviceClient, {
      publisherId: userId,
      title: "Posted to LinkedIn",
      message: "Your post has been published to LinkedIn.",
      previewData: externalId ? { linkedin_post_id: externalId } : null,
    })
  } catch (err) {
    await handlePostFailure(serviceClient, {
      userId,
      contentOutputId,
      platform: "linkedin",
      error: err,
      notificationTitle: "LinkedIn post failed",
      notificationMessage: "Failed to post to LinkedIn.",
    })
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const { content_output_id, text, visibility } = await req.json()
    if (!content_output_id || !text) {
      return NextResponse.json({ error: "content_output_id and text are required" }, { status: 400 })
    }

    const serviceClient = await createServiceClient()
    const owned = await verifyContentOutputOwnership(serviceClient, String(content_output_id), user.id)
    if (!owned) return NextResponse.json({ error: "Content output not found" }, { status: 404 })

    if (await isPostAlreadyInProgress(serviceClient, String(content_output_id), "linkedin")) {
      return NextResponse.json({ error: "A LinkedIn post is already in progress for this content." }, { status: 409 })
    }

    after(
      postToLinkedInPostsApi(
        user.id,
        String(content_output_id),
        String(text),
        visibility === "CONNECTIONS" ? "CONNECTIONS" : "PUBLIC"
      )
    )
    return NextResponse.json({ message: "LinkedIn post started." })
  } catch (err) {
    console.error("[LinkedIn Post] Error:", err)
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}
