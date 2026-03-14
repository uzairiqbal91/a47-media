import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { parseSupabaseVideoUrl } from "@/lib/storage/parseSupabaseVideoUrl"
import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"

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
        payload: { caption, instagram_account_id: instagramAccountId },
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

    const { bucket, path: videoStoragePath } = parseSupabaseVideoUrl(videoUrl)
    const { data: signedUrlData } = await serviceClient.storage
      .from(bucket)
      .createSignedUrl(videoStoragePath, 3600)

    if (!signedUrlData?.signedUrl) throw new Error("Failed to generate signed URL for video")

    const containerRes = await fetch(
      `https://graph.facebook.com/v19.0/${instagramAccountId}/media`,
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
      throw new Error(publishData?.error?.message ?? "Failed to publish reel")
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
      })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "instagram")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Instagram Reel published",
      message: `Your Reel has been published to Instagram.`,
      preview_data: { instagram_media_id: mediaId, instagram_url: permalink },
      is_read: false,
    })
  } catch (err) {
    const errorMessage = getErrorMessage(err)
    console.error("[Instagram Upload] Error:", errorMessage)

    await serviceClient
      .from("content_output_posts")
      .update({ status: "failed", error_message: errorMessage })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "instagram")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Instagram upload failed",
      message: `Reel failed to publish. ${errorMessage}`,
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
    // 1. Authenticate user from session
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

    // Ownership check: verify content_output belongs to this user via runs table
    const { data: output } = await serviceClient
      .from("content_outputs")
      .select("video_url, run_id")
      .eq("id", content_output_id)
      .single();

    if (!output?.run_id) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 });
    }

    const { data: run } = await serviceClient
      .from("runs")
      .select("publisher_id")
      .eq("id", output.run_id)
      .single();

    if (!run || run.publisher_id !== user.id) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 });
    }

    const video_url = output.video_url;
    if (!video_url) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 });
    }

    after(uploadToInstagram(user.id, content_output_id, caption ?? "", instagram_account_id, video_url))

    return NextResponse.json({
      message: "Instagram publish started!",
    })
  } catch (err) {
    // Best-effort failure notification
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
