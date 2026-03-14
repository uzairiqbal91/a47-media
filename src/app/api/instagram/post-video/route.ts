import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { parseSupabaseVideoUrl } from "@/lib/storage/parseSupabaseVideoUrl"
import { verifyContentOutputOwnership } from "@/lib/social/verify-ownership"
import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import {
  getErrorMessage,
  isPostAlreadyInProgress,
  markPostUploading,
  markPostCompleted,
  notifyPublisher,
  handlePostFailure,
} from "@/lib/social/post-helpers"

export const maxDuration = 300

async function pollUntilReady(
  container_id: string,
  access_token: string,
  maxRetries = 20,
  intervalMs = 5000
): Promise<void> {
  for (let i = 0; i < maxRetries; i++) {
    const res = await fetch(
      `https://graph.facebook.com/v22.0/${container_id}?fields=status_code`,
      { headers: { Authorization: `Bearer ${access_token}` } }
    );
    const data = await res.json();

    if (data.status_code === "FINISHED") return;
    if (data.status_code === "ERROR") throw new Error("Instagram container processing failed");

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error("Instagram container processing timed out");
}

async function uploadToInstagram(
  userId: string,
  contentOutputId: string,
  caption: string,
  instagramAccountId: string,
  videoUrl: string
): Promise<void> {
  const serviceClient = await createServiceClient()

  await markPostUploading(serviceClient, {
    publisherId: userId,
    contentOutputId,
    platform: "instagram",
    payload: { caption, instagram_account_id: instagramAccountId },
  })

  try {
    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .download(`${userId}/instagram/token.json`)
    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)
    const token_data = JSON.parse(await tokenData.text())

    const page = (token_data.pages as any[])?.find(
      (p: any) => p.instagram_account_id === instagramAccountId
    )
    if (!page) throw new Error(`Instagram account ${instagramAccountId} not found in token data`)
    const access_token: string = page.page_access_token

    const { bucket, path: videoStoragePath } = parseSupabaseVideoUrl(videoUrl)
    const { data: signedUrlData } = await serviceClient.storage
      .from(bucket)
      .createSignedUrl(videoStoragePath, 3600)

    if (!signedUrlData?.signedUrl) throw new Error("Failed to generate signed URL for video")

    const containerRes = await fetch(
      `https://graph.facebook.com/v22.0/${instagramAccountId}/media`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          media_type: "REELS",
          video_url: signedUrlData.signedUrl,
          caption: caption ?? "",
          share_to_feed: true,
          access_token,
        }),
      }
    )

    const containerData = await containerRes.json()
    if (!containerRes.ok) {
      throw new Error(containerData?.error?.message ?? "Failed to create media container")
    }

    const container_id: string = containerData.id
    await pollUntilReady(container_id, access_token)

    const publishRes = await fetch(
      `https://graph.facebook.com/v22.0/${instagramAccountId}/media_publish`,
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
      throw new Error(publishData?.error?.message ?? "Failed to publish reel")
    }

    const mediaId: string = publishData.id
    let permalink: string | null = null
    try {
      const permaRes = await fetch(
        `https://graph.facebook.com/v22.0/${mediaId}?fields=permalink`,
        { headers: { Authorization: `Bearer ${access_token}` } }
      )
      const permaData = await permaRes.json()
      if (permaRes.ok && permaData?.permalink) permalink = permaData.permalink
    } catch {
      // best-effort
    }

    await markPostCompleted(serviceClient, {
      contentOutputId,
      platform: "instagram",
      externalId: mediaId,
      url: permalink,
    })

    await notifyPublisher(serviceClient, {
      publisherId: userId,
      title: "Instagram Reel published",
      message: "Your Reel has been published to Instagram.",
      previewData: { instagram_media_id: mediaId, instagram_url: permalink },
    })
  } catch (err) {
    await handlePostFailure(serviceClient, {
      userId,
      contentOutputId,
      platform: "instagram",
      error: err,
      notificationTitle: "Instagram upload failed",
      notificationMessage: "Reel failed to publish.",
    })
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { content_output_id, caption, instagram_account_id } = await req.json();

    if (!content_output_id || !instagram_account_id) {
      return NextResponse.json(
        { error: "content_output_id and instagram_account_id are required" },
        { status: 400 }
      );
    }

    const serviceClient = await createServiceClient();
    const owned = await verifyContentOutputOwnership(
      serviceClient,
      String(content_output_id),
      user.id
    )

    if (!owned) {
      return NextResponse.json({ error: "Content output not found" }, { status: 404 })
    }

    const video_url = owned.video_url
    if (!video_url) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 });
    }

    if (await isPostAlreadyInProgress(serviceClient, String(content_output_id), "instagram")) {
      return NextResponse.json({ error: "An Instagram post is already in progress for this content." }, { status: 409 })
    }

    after(uploadToInstagram(user.id, content_output_id, caption ?? "", instagram_account_id, video_url))

    return NextResponse.json({
      message: "Instagram publish started!",
    })
  } catch (err) {
    try {
      const supabase = await createClient();
      const { data: { user: failUser } } = await supabase.auth.getUser();
      if (failUser) {
        const svc = await createServiceClient();
        await svc.from("notifications").insert({
          publisher_id: failUser.id,
          type: "system",
          title: "Instagram upload failed",
          message: `Reel failed to publish. Please try again.`,
          is_read: false,
        });
      }
    } catch { /* best-effort */ }

    console.error("[Instagram Post] Error:", getErrorMessage(err));
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 });
  }
}
