import { createClient, createServiceClient } from "@/lib/supabase/server";
import { NextRequest, NextResponse } from "next/server";

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

function extractSupabasePath(publicUrl: string): string {
  const marker = "/object/public/videos/";
  const idx = publicUrl.indexOf(marker);
  return idx === -1 ? publicUrl : publicUrl.slice(idx + marker.length);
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

export async function POST(req: NextRequest) {
  try {
    // 1. Authenticate user from session
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const {
      content_output_id,
      caption,
      instagram_account_id,
    } = await req.json();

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

    // 2. Download token from Supabase
    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from("videos")
      .download(`${user.id}/instagram/token.json`);

    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`);

    const token_data = JSON.parse(await tokenData.text());

    // 3. Find page access token for this instagram account
    const page = token_data.pages?.find(
      (p: any) => p.instagram_account_id === instagram_account_id
    );
    if (!page) throw new Error(`Instagram account ${instagram_account_id} not found in token data`);

    const access_token: string = page.page_access_token;

    // 4. Generate signed URL for the video (Instagram needs a public URL)
    const videoStoragePath = extractSupabasePath(video_url);
    const { data: signedUrlData } = await serviceClient.storage
      .from("videos")
      .createSignedUrl(videoStoragePath, 3600);

    if (!signedUrlData?.signedUrl) throw new Error("Failed to generate signed URL for video");

    // 5. Create Instagram Reels container
    const containerRes = await fetch(
      `https://graph.facebook.com/v19.0/${instagram_account_id}/media`,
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
    );

    const containerData = await containerRes.json();
    if (!containerRes.ok) {
      throw new Error(containerData?.error?.message ?? "Failed to create media container");
    }

    const container_id: string = containerData.id;

    // 6. Poll until container is ready
    await pollUntilReady(container_id, access_token);

    // 7. Publish the reel
    const publishRes = await fetch(
      `https://graph.facebook.com/v19.0/${instagram_account_id}/media_publish`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          creation_id: container_id,
          access_token,
        }),
      }
    );

    const publishData = await publishRes.json();
    if (!publishRes.ok) {
      throw new Error(publishData?.error?.message ?? "Failed to publish reel");
    }

    // Create success notification
    await serviceClient.from("notifications").insert({
      publisher_id: user.id,
      type: "system",
      title: "Instagram Reel published",
      message: `Your Reel has been published to Instagram.`,
      preview_data: { instagram_media_id: publishData.id },
      is_read: false,
    });

    return NextResponse.json({
      message: "Reel published successfully!",
      media_id: publishData.id,
    });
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