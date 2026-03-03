import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";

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
  const {
    user_id,
    video_url,
    caption,
    instagram_account_id, // from access-token response
  } = await req.json();

  if (!user_id || !video_url || !instagram_account_id) {
    return NextResponse.json(
      { error: "user_id, video_url, and instagram_account_id are required" },
      { status: 400 }
    );
  }

  const supabase = createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  try {
    // 1. Download token from Supabase
    const { data: tokenData, error: tokenError } = await supabase.storage
      .from("videos")
      .download(`${user_id}/instagram/token.json`);

    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`);

    const token_data = JSON.parse(await tokenData.text());

    // Find page access token for this instagram account
    const page = token_data.pages?.find(
      (p: any) => p.instagram_account_id === instagram_account_id
    );
    if (!page) throw new Error(`Instagram account ${instagram_account_id} not found in token data`);

    const access_token: string = page.page_access_token;

    // 2. Get public video URL from Supabase
    const videoStoragePath = extractSupabasePath(video_url);
    const { data: signedUrlData } = await supabase.storage
      .from("videos")
      .createSignedUrl(videoStoragePath, 3600); // 1 hour expiry

    if (!signedUrlData?.signedUrl) throw new Error("Failed to generate signed URL for video");

    const public_video_url = signedUrlData.signedUrl;

    // 3. Create Instagram Reels container
    const containerRes = await fetch(
      `https://graph.facebook.com/v19.0/${instagram_account_id}/media`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          media_type: "REELS",
          video_url: public_video_url,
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

    // 4. Poll until container is ready
    await pollUntilReady(container_id, access_token);

    // 5. Publish the reel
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

    return NextResponse.json({
      message: "Reel published successfully!",
      media_id: publishData.id,
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}