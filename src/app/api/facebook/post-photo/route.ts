import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { verifyContentOutputOwnership } from "@/lib/social/verify-ownership"
import { getSignedImageUrl } from "@/lib/social/image-utils"

const GRAPH_API = "https://graph.facebook.com/v22.0"

export const maxDuration = 120

type TargetType = "personal" | "page"

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

async function getAccessToken(
  token_data: Record<string, unknown>,
  target_type: TargetType,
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

async function postSinglePhotoToFacebook(
  userId: string,
  contentOutputId: string,
  caption: string,
  targetType: TargetType,
  pageId: string | undefined,
  imageUrl: string
): Promise<void> {
  const serviceClient = await createServiceClient()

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
        post_type: "single_photo",
        payload: pageId
          ? { target_type: targetType, page_id: pageId, caption, image_url: imageUrl }
          : { target_type: targetType, caption, image_url: imageUrl },
      },
      { onConflict: "content_output_id,platform" }
    )

  try {
    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .download(`${userId}/facebook/token.json`)

    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)

    const token_data = JSON.parse(await tokenData.text())
    const { access_token, target_id } = await getAccessToken(token_data, targetType, pageId)

    const signedUrl = await getSignedImageUrl(imageUrl)

    const params = new URLSearchParams()
    params.append("url", signedUrl)
    if (caption) params.append("caption", caption)
    params.append("access_token", access_token)

    const res = await fetch(`${GRAPH_API}/${target_id}/photos`, {
      method: "POST",
      body: params,
    })

    const json = await res.json()
    if (!res.ok) {
      throw new Error(json?.error?.message ?? "Failed to post photo to Facebook")
    }

    const photoId: string | undefined = json.id
    let permalink: string | null = null
    if (photoId) {
      try {
        const permaRes = await fetch(
          `${GRAPH_API}/${photoId}?fields=permalink_url&access_token=${access_token}`
        )
        const permaData = await permaRes.json()
        if (permaRes.ok && permaData?.permalink_url) {
          permalink = permaData.permalink_url
        }
      } catch {
        // best-effort
      }
    }

    await serviceClient
      .from("content_output_posts")
      .update({
        status: "completed",
        external_id: photoId ?? null,
        url: permalink,
        error_message: null,
        post_type: "single_photo",
      })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "facebook")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Facebook photo posted",
      message: "Your photo has been posted to Facebook.",
      preview_data: { facebook_photo_id: photoId, facebook_url: permalink },
      is_read: false,
    })
  } catch (err) {
    const errorMessage = getErrorMessage(err)
    console.error("[Facebook Photo] Failed:", errorMessage)

    await serviceClient
      .from("content_output_posts")
      .update({ status: "failed", error_message: "Photo upload failed. Please try again." })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "facebook")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Facebook photo failed",
      message: `Photo failed to upload to Facebook. ${errorMessage}`,
      is_read: false,
    })

    const msg = errorMessage.toLowerCase()
    if (
      msg.includes("oauthexception") ||
      msg.includes("token has expired") ||
      msg.includes("session has expired") ||
      msg.includes("invalid oauth")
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
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { content_output_id, caption, target_type, page_id, image_source } = await req.json()

    if (!content_output_id || !target_type) {
      return NextResponse.json(
        { error: "content_output_id and target_type are required" },
        { status: 400 }
      )
    }

    if (target_type === "page" && !page_id) {
      return NextResponse.json(
        { error: "page_id is required when target_type is 'page'" },
        { status: 400 }
      )
    }

    const serviceClient = await createServiceClient()
    const owned = await verifyContentOutputOwnership(
      serviceClient,
      String(content_output_id),
      user.id
    )

    if (!owned) {
      return NextResponse.json({ error: "Content output not found" }, { status: 404 })
    }

    const urls: string[] = []
    if (owned.infographic_image?.image_url) {
      urls.push(owned.infographic_image.image_url)
    }
    if (Array.isArray(owned.generated_image_urls)) {
      for (const url of owned.generated_image_urls) {
        if (typeof url === "string") urls.push(url)
      }
    }

    const uniqueUrls = Array.from(new Set(urls))
    if (!uniqueUrls.length) {
      return NextResponse.json(
        { error: "No images found on this content output" },
        { status: 400 }
      )
    }

    let chosenImage = uniqueUrls[0]
    if (typeof image_source === "string" && uniqueUrls.includes(image_source)) {
      chosenImage = image_source
    }

    after(
      postSinglePhotoToFacebook(
        user.id,
        String(content_output_id),
        typeof caption === "string" ? caption : "",
        target_type === "page" ? "page" : "personal",
        target_type === "page" ? String(page_id) : undefined,
        chosenImage
      )
    )

    return NextResponse.json({
      message: "Facebook photo upload started!",
    })
  } catch (err) {
    console.error("[Facebook Post Photo] Error:", getErrorMessage(err))
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}

