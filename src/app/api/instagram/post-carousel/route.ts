import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { verifyContentOutputOwnership } from "@/lib/social/verify-ownership"
import { getSignedImageUrl } from "@/lib/social/image-utils"

export const maxDuration = 300

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

async function pollUntilReady(
  container_id: string,
  access_token: string,
  maxRetries = 20,
  intervalMs = 5000
): Promise<void> {
  for (let i = 0; i < maxRetries; i++) {
    const res = await fetch(
      `https://graph.facebook.com/v19.0/${container_id}?fields=status_code&access_token=${access_token}`
    )
    const data = await res.json()

    if (data.status_code === "FINISHED") return
    if (data.status_code === "ERROR") throw new Error("Instagram container processing failed")

    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  throw new Error("Instagram container processing timed out")
}

async function uploadInstagramCarousel(
  userId: string,
  contentOutputId: string,
  caption: string,
  instagramAccountId: string,
  imageUrls: string[]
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
        post_type: "carousel",
        payload: {
          caption,
          instagram_account_id: instagramAccountId,
          image_urls: imageUrls,
        },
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

    const childContainerIds: string[] = []

    for (const rawUrl of imageUrls) {
      const signedUrl = await getSignedImageUrl(rawUrl)

      const childRes = await fetch(
        `https://graph.facebook.com/v19.0/${instagramAccountId}/media`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            image_url: signedUrl,
            is_carousel_item: true,
            access_token,
          }),
        }
      )

      const childData = await childRes.json()
      if (!childRes.ok) {
        throw new Error(childData?.error?.message ?? "Failed to create carousel media item")
      }

      childContainerIds.push(childData.id)
    }

    const carouselRes = await fetch(
      `https://graph.facebook.com/v19.0/${instagramAccountId}/media`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caption: caption ?? "",
          children: childContainerIds.join(","),
          media_type: "CAROUSEL",
          access_token,
        }),
      }
    )

    const carouselData = await carouselRes.json()
    if (!carouselRes.ok) {
      throw new Error(carouselData?.error?.message ?? "Failed to create carousel container")
    }

    const carouselContainerId: string = carouselData.id
    await pollUntilReady(carouselContainerId, access_token)

    const publishRes = await fetch(
      `https://graph.facebook.com/v19.0/${instagramAccountId}/media_publish`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          creation_id: carouselContainerId,
          access_token,
        }),
      }
    )

    const publishData = await publishRes.json()
    if (!publishRes.ok) {
      throw new Error(publishData?.error?.message ?? "Failed to publish carousel")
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
        post_type: "carousel",
      })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "instagram")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Instagram carousel published",
      message: `Your carousel has been published to Instagram.`,
      preview_data: { instagram_media_id: mediaId, instagram_url: permalink },
      is_read: false,
    })
  } catch (err) {
    const errorMessage = getErrorMessage(err)
    console.error("[Instagram Carousel Upload] Error:", errorMessage)

    await serviceClient
      .from("content_output_posts")
      .update({ status: "failed", error_message: errorMessage })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "instagram")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Instagram upload failed",
      message: `Carousel failed to publish. ${errorMessage}`,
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

    const { content_output_id, caption, instagram_account_id } = await req.json()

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
    if (Array.isArray(owned.generated_image_urls)) {
      for (const url of owned.generated_image_urls) {
        if (typeof url === "string") urls.push(url)
      }
    }

    const uniqueUrls = Array.from(new Set(urls))
    if (uniqueUrls.length < 2 || uniqueUrls.length > 10) {
      return NextResponse.json(
        { error: "Carousel requires between 2 and 10 images" },
        { status: 400 }
      )
    }

    after(
      uploadInstagramCarousel(
        user.id,
        String(content_output_id),
        String(caption ?? ""),
        String(instagram_account_id),
        uniqueUrls
      )
    )

    return NextResponse.json({
      message: "Instagram carousel publish started!",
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
          message: `Carousel failed to publish. Please try again.`,
          is_read: false,
        })
      }
    } catch {
      // best-effort
    }

    console.error("[Instagram Post Carousel] Error:", getErrorMessage(err))
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}

