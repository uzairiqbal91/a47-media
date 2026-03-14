import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { verifyContentOutputOwnership } from "@/lib/social/verify-ownership"
import { getSignedImageUrl } from "@/lib/social/image-utils"

export const maxDuration = 120

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

async function uploadInstagramImage(
  userId: string,
  contentOutputId: string,
  caption: string,
  instagramAccountId: string,
  imageUrl: string
): Promise<void> {
  const serviceClient = await createServiceClient()

  await serviceClient
    .from("content_output_posts")
    .upsert(
      {
        publisher_id: userId,
        content_output_id: contentOutputId,
        platform: "instagram",
        method: "api",
        status: "uploading",
        error_message: null,
        post_type: "single_image",
        payload: { caption, instagram_account_id: instagramAccountId, image_url: imageUrl },
      },
      { onConflict: "content_output_id,platform" }
    )

  try {
    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .download(`${userId}/instagram/token.json`)

    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)
    const token_data = JSON.parse(await tokenData.text())

    const page = token_data.pages?.find(
      (p: any) => p.instagram_account_id === instagramAccountId
    )
    if (!page) throw new Error(`Instagram account ${instagramAccountId} not found in token data`)
    const access_token: string = page.page_access_token

    const signedImageUrl = await getSignedImageUrl(imageUrl)

    const containerRes = await fetch(
      `https://graph.facebook.com/v19.0/${instagramAccountId}/media`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image_url: signedImageUrl,
          caption: caption ?? "",
          access_token,
        }),
      }
    )

    const containerData = await containerRes.json()
    if (!containerRes.ok) {
      throw new Error(containerData?.error?.message ?? "Failed to create image media container")
    }

    const container_id: string = containerData.id

    const publishRes = await fetch(
      `https://graph.facebook.com/v19.0/${instagramAccountId}/media_publish`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          creation_id: container_id,
          access_token,
        }),
      }
    )

    const publishData = await publishRes.json()
    if (!publishRes.ok) {
      throw new Error(publishData?.error?.message ?? "Failed to publish image")
    }

    const mediaId: string = publishData.id
    let permalink: string | null = null
    try {
      const permaRes = await fetch(
        `https://graph.facebook.com/v19.0/${mediaId}?fields=permalink&access_token=${access_token}`
      )
      const permaData = await permaRes.json()
      if (permaRes.ok && permaData?.permalink) permalink = permaData.permalink
    } catch {
      // best-effort
    }

    await serviceClient
      .from("content_output_posts")
      .update({
        status: "completed",
        external_id: mediaId,
        url: permalink,
        error_message: null,
        post_type: "single_image",
      })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "instagram")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Instagram image published",
      message: `Your image has been published to Instagram.`,
      preview_data: { instagram_media_id: mediaId, instagram_url: permalink },
      is_read: false,
    })
  } catch (err) {
    const errorMessage = getErrorMessage(err)
    console.error("[Instagram Image Upload] Error:", errorMessage)

    await serviceClient
      .from("content_output_posts")
      .update({ status: "failed", error_message: errorMessage })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "instagram")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Instagram upload failed",
      message: `Image failed to publish. ${errorMessage}`,
      is_read: false,
    })

    const msg = errorMessage.toLowerCase()
    if (msg.includes("token") || msg.includes("oauth") || msg.includes("expired")) {
      await serviceClient
        .from("social_connections")
        .update({ connected: false, connected_at: null })
        .eq("publisher_id", userId)
        .eq("platform", "instagram")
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

    const { content_output_id, caption, instagram_account_id, image_source } = await req.json()

    if (!content_output_id || !instagram_account_id) {
      return NextResponse.json(
        { error: "content_output_id and instagram_account_id are required" },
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
      uploadInstagramImage(
        user.id,
        String(content_output_id),
        String(caption ?? ""),
        String(instagram_account_id),
        chosenImage
      )
    )

    return NextResponse.json({
      message: "Instagram image publish started!",
    })
  } catch (err) {
    try {
      const supabase = await createClient()
      const {
        data: { user: failUser },
      } = await supabase.auth.getUser()
      if (failUser) {
        const svc = await createServiceClient()
        await svc.from("notifications").insert({
          publisher_id: failUser.id,
          type: "system",
          title: "Instagram upload failed",
          message: `Image failed to publish. Please try again.`,
          is_read: false,
        })
      }
    } catch {
      // best-effort
    }

    console.error("[Instagram Post Image] Error:", getErrorMessage(err))
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}

