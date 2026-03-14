import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { verifyContentOutputOwnership } from "@/lib/social/verify-ownership"
import { downloadImageBuffer } from "@/lib/social/image-utils"

export const maxDuration = 300

type Visibility = "PUBLIC" | "CONNECTIONS"

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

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
      owner: memberUrn,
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
    body: buffer,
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
  visibility: Visibility
) {
  const serviceClient = await createServiceClient()

  await serviceClient
    .from("content_output_posts")
    .upsert(
      {
        publisher_id: userId,
        content_output_id: contentOutputId,
        platform: "linkedin",
        method: "api",
        status: "uploading",
        error_message: null,
        post_type: "single_image_li",
        payload: { text, visibility, kind: "single_image" },
      },
      { onConflict: "content_output_id,platform" }
    )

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

    // Fetch the latest owned content_output to determine which image to post
    const { data: outputRow, error: outputError } = await serviceClient
      .from("content_outputs")
      .select("infographic_image, generated_image_urls")
      .eq("id", contentOutputId)
      .single()

    if (outputError || !outputRow) {
      throw new Error("Content output not found for image selection")
    }

    const infographicUrl: string | undefined = outputRow.infographic_image?.image_url ?? undefined
    const generated: string[] = Array.isArray(outputRow.generated_image_urls)
      ? outputRow.generated_image_urls.filter((u: unknown): u is string => typeof u === "string")
      : []

    const imageUrl = infographicUrl || generated[0]
    if (!imageUrl) {
      throw new Error("No image available for LinkedIn image post")
    }

    const imageUrn = await uploadSingleImageToLinkedIn(access_token, member_urn, imageUrl)

    const body = {
      author: member_urn,
      commentary: text,
      visibility,
      distribution: { feedDistribution: "MAIN_FEED" },
      content: {
        media: {
          id: imageUrn,
        },
      },
      lifecycleState: "PUBLISHED",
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

    await serviceClient
      .from("content_output_posts")
      .update({
        status: "completed",
        external_id: externalId,
        url: null,
        error_message: null,
        post_type: "single_image_li",
      })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "linkedin")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Posted image to LinkedIn",
      message: `Your image post has been published to LinkedIn.`,
      preview_data: externalId ? { linkedin_post_id: externalId } : null,
      is_read: false,
    })
  } catch (err) {
    const message = getErrorMessage(err)
    await serviceClient
      .from("content_output_posts")
      .update({ status: "failed", error_message: message })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "linkedin")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "LinkedIn image post failed",
      message: `Failed to post image to LinkedIn. ${message}`,
      is_read: false,
    })

    if (message.toLowerCase().includes("expired") || message.toLowerCase().includes("reconnect")) {
      await serviceClient
        .from("social_connections")
        .update({ connected: false, connected_at: null })
        .eq("publisher_id", userId)
        .eq("platform", "linkedin")
    }
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const { content_output_id, text, visibility } = await req.json()
    if (!content_output_id) {
      return NextResponse.json({ error: "content_output_id is required" }, { status: 400 })
    }

    const serviceClient = (await createServiceClient()) as SupabaseClient
    const owned = await verifyContentOutputOwnership(serviceClient, String(content_output_id), user.id)
    if (!owned) return NextResponse.json({ error: "Content output not found" }, { status: 404 })

    after(
      postSingleImageToLinkedIn(
        user.id,
        String(content_output_id),
        typeof text === "string" ? text : "",
        visibility === "CONNECTIONS" ? "CONNECTIONS" : "PUBLIC"
      )
    )

    return NextResponse.json({ message: "LinkedIn single-image post started." })
  } catch (err) {
    console.error("[LinkedIn Post Image] Error:", err)
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}

