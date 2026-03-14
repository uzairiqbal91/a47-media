import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { verifyContentOutputOwnership } from "@/lib/social/verify-ownership"
import { downloadImageBuffer } from "@/lib/social/image-utils"
import {
  getErrorMessage,
  isPostAlreadyInProgress,
  markPostUploading,
  markPostCompleted,
  notifyPublisher,
  handlePostFailure,
  boundedParallel,
} from "@/lib/social/post-helpers"
import { truncateCommentaryForLinkedIn } from "@/lib/social/linkedin-commentary-limit"

export const maxDuration = 300

type Visibility = "PUBLIC" | "CONNECTIONS"

function guessImageMime(url: string): string {
  const lower = url.toLowerCase()
  if (lower.endsWith(".png")) return "image/png"
  if (lower.endsWith(".webp")) return "image/webp"
  if (lower.endsWith(".gif")) return "image/gif"
  return "image/jpeg"
}

async function uploadImageToLinkedIn(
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
      initializeUploadRequest: {
        owner: memberUrn,
      },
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
    body: new Uint8Array(buffer),
  })

  if (!uploadRes.ok) {
    const body = await uploadRes.text()
    throw new Error(body || "LinkedIn image upload failed")
  }

  return imageUrn
}

async function postMultiImageToLinkedIn(
  userId: string,
  contentOutputId: string,
  text: string,
  visibility: Visibility,
  imageUrls: string[]
) {
  const serviceClient = await createServiceClient()

  await markPostUploading(serviceClient, {
    publisherId: userId,
    contentOutputId,
    platform: "linkedin",
    postType: "multi_image_li",
    payload: { text, visibility, kind: "multi_image" },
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

    // Upload images in parallel (bounded at 3 concurrent)
    const imageUrns = await boundedParallel(
      imageUrls,
      (url) => uploadImageToLinkedIn(access_token, member_urn, url),
      3
    )

    const body = {
      author: member_urn,
      commentary: truncateCommentaryForLinkedIn(text),
      visibility,
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      content: {
        multiImage: {
          images: imageUrns.map((id) => ({ id })),
        },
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
      throw new Error(textBody || "LinkedIn multi-image post failed")
    }

    await markPostCompleted(serviceClient, {
      contentOutputId,
      platform: "linkedin",
      externalId,
      url: null,
      postType: "multi_image_li",
    })

    await notifyPublisher(serviceClient, {
      publisherId: userId,
      title: "Posted multi-image to LinkedIn",
      message: "Your multi-image post has been published to LinkedIn.",
      previewData: externalId ? { linkedin_post_id: externalId } : null,
    })
  } catch (err) {
    await handlePostFailure(serviceClient, {
      userId,
      contentOutputId,
      platform: "linkedin",
      error: err,
      notificationTitle: "LinkedIn multi-image post failed",
      notificationMessage: "Failed to post multi-image to LinkedIn.",
    })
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

    const serviceClient = await createServiceClient()
    const owned = await verifyContentOutputOwnership(serviceClient, String(content_output_id), user.id)
    if (!owned) return NextResponse.json({ error: "Content output not found" }, { status: 404 })

    // Extract image URLs from owned data (no re-query needed in background function)
    const urls: string[] = []
    if (Array.isArray(owned.generated_image_urls)) {
      for (const url of owned.generated_image_urls) {
        if (typeof url === "string") urls.push(url)
      }
    }
    const uniqueUrls = Array.from(new Set(urls))
    if (uniqueUrls.length < 2) {
      return NextResponse.json({ error: "Multi-image posts require at least 2 images" }, { status: 400 })
    }
    const limitedUrls = uniqueUrls.slice(0, 20)

    if (await isPostAlreadyInProgress(serviceClient, String(content_output_id), "linkedin")) {
      return NextResponse.json({ error: "A LinkedIn post is already in progress for this content." }, { status: 409 })
    }

    after(
      postMultiImageToLinkedIn(
        user.id,
        String(content_output_id),
        typeof text === "string" ? text : "",
        visibility === "CONNECTIONS" ? "CONNECTIONS" : "PUBLIC",
        limitedUrls
      )
    )

    return NextResponse.json({ message: "LinkedIn multi-image post started." })
  } catch (err) {
    console.error("[LinkedIn Post Multi-Image] Error:", err)
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}
