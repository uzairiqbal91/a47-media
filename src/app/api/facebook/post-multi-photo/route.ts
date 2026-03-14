import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { verifyContentOutputOwnership } from "@/lib/social/verify-ownership"
import { getSignedImageUrl } from "@/lib/social/image-utils"
import {
  getErrorMessage,
  isPostAlreadyInProgress,
  markPostUploading,
  markPostCompleted,
  notifyPublisher,
  handlePostFailure,
  boundedParallel,
} from "@/lib/social/post-helpers"

const GRAPH_API = "https://graph.facebook.com/v22.0"

export const maxDuration = 300

type TargetType = "personal" | "page"

function getAccessToken(
  token_data: Record<string, unknown>,
  target_type: TargetType,
  page_id?: string
): { access_token: string; target_id: string } {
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

async function postMultiPhotoToFacebook(
  userId: string,
  contentOutputId: string,
  message: string,
  targetType: TargetType,
  pageId: string | undefined,
  imageUrls: string[]
): Promise<void> {
  const serviceClient = await createServiceClient()

  await markPostUploading(serviceClient, {
    publisherId: userId,
    contentOutputId,
    platform: "facebook",
    postType: "multi_photo",
    payload: pageId
      ? { target_type: targetType, page_id: pageId, message, image_urls: imageUrls }
      : { target_type: targetType, message, image_urls: imageUrls },
  })

  try {
    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .download(`${userId}/facebook/token.json`)
    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)
    const token_data = JSON.parse(await tokenData.text())
    const { access_token, target_id } = getAccessToken(token_data, targetType, pageId)

    // Upload photos in parallel (bounded at 3 concurrent)
    const uploadPhoto = async (rawUrl: string): Promise<string> => {
      const signedUrl = await getSignedImageUrl(rawUrl)
      const params = new URLSearchParams()
      params.append("url", signedUrl)
      params.append("published", "false")
      params.append("access_token", access_token)

      const res = await fetch(`${GRAPH_API}/${target_id}/photos`, {
        method: "POST",
        body: params,
      })
      const json = await res.json()
      if (!res.ok) {
        throw new Error(json?.error?.message ?? "Failed to upload photo for multi-photo post")
      }
      if (!json.id) {
        throw new Error("Facebook photo upload response missing id")
      }
      return json.id as string
    }

    const mediaFbIds = await boundedParallel(imageUrls, uploadPhoto, 3)

    const feedParams = new URLSearchParams()
    if (message) feedParams.append("message", message)
    feedParams.append("access_token", access_token)

    mediaFbIds.forEach((id, index) => {
      feedParams.append(`attached_media[${index}]`, JSON.stringify({ media_fbid: id }))
    })

    const feedRes = await fetch(`${GRAPH_API}/${target_id}/feed`, {
      method: "POST",
      body: feedParams,
    })

    const feedJson = await feedRes.json()
    if (!feedRes.ok) {
      throw new Error(feedJson?.error?.message ?? "Failed to create multi-photo feed post")
    }

    const postId: string | undefined = feedJson.id
    let permalink: string | null = null
    if (postId) {
      try {
        const permaRes = await fetch(
          `${GRAPH_API}/${postId}?fields=permalink_url`,
          { headers: { Authorization: `Bearer ${access_token}` } }
        )
        const permaData = await permaRes.json()
        if (permaRes.ok && permaData?.permalink_url) {
          permalink = permaData.permalink_url
        }
      } catch {
        // best-effort
      }
    }

    await markPostCompleted(serviceClient, {
      contentOutputId,
      platform: "facebook",
      externalId: postId ?? null,
      url: permalink,
      postType: "multi_photo",
    })

    await notifyPublisher(serviceClient, {
      publisherId: userId,
      title: "Facebook multi-photo posted",
      message: "Your photos have been posted to Facebook.",
      previewData: { facebook_post_id: postId, facebook_url: permalink },
    })
  } catch (err) {
    await handlePostFailure(serviceClient, {
      userId,
      contentOutputId,
      platform: "facebook",
      error: err,
      notificationTitle: "Facebook multi-photo failed",
      notificationMessage: "Multi-photo upload failed.",
    })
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

    const { content_output_id, message, target_type, page_id } = await req.json()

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
    if (Array.isArray(owned.generated_image_urls)) {
      for (const url of owned.generated_image_urls) {
        if (typeof url === "string") urls.push(url)
      }
    }

    const uniqueUrls = Array.from(new Set(urls))
    if (uniqueUrls.length < 2) {
      return NextResponse.json(
        { error: "Multi-photo posts require at least 2 images" },
        { status: 400 }
      )
    }

    const limitedUrls = uniqueUrls.slice(0, 10)

    if (await isPostAlreadyInProgress(serviceClient, String(content_output_id), "facebook")) {
      return NextResponse.json({ error: "A Facebook post is already in progress for this content." }, { status: 409 })
    }

    after(
      postMultiPhotoToFacebook(
        user.id,
        String(content_output_id),
        typeof message === "string" ? message : "",
        target_type === "page" ? "page" : "personal",
        target_type === "page" ? String(page_id) : undefined,
        limitedUrls
      )
    )

    return NextResponse.json({
      message: "Facebook multi-photo upload started!",
    })
  } catch (err) {
    console.error("[Facebook Post Multi-Photo] Error:", getErrorMessage(err))
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}
