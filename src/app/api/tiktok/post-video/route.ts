import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";

function extractSupabasePath(publicUrl: string): string {
  const marker = "/object/public/videos/";
  const idx = publicUrl.indexOf(marker);
  return idx === -1 ? publicUrl : publicUrl.slice(idx + marker.length);
}

export async function POST(req: NextRequest) {
  const {
    user_id,
    video_file_url,
    title,
    description,
    privacy_level,
    disable_duet,
    disable_comment,
    disable_stitch,
  } = await req.json();

  if (!user_id || !video_file_url || !title) {
    return NextResponse.json(
      { error: "user_id, video_file_url, and title are required" },
      { status: 400 }
    );
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  try {
    // 1. Download token from Supabase
    const { data: tokenData, error: tokenError } = await supabase.storage
      .from("videos")
      .download(`${user_id}/tiktok/token.json`);

    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`);

    const token_data = JSON.parse(await tokenData.text());
    const access_token: string = token_data.access_token;

    // 2. Download video from Supabase
    const videoStoragePath = extractSupabasePath(video_file_url);

    const { data: videoData, error: videoError } = await supabase.storage
      .from("videos")
      .download(videoStoragePath);

    if (videoError) throw new Error(`Video download failed: ${videoError.message}`);

    const videoBuffer = Buffer.from(await videoData.arrayBuffer());
    const file_size = videoBuffer.length;

    // 3. Initialize TikTok upload
    const initResponse = await fetch(
      "https://open.tiktokapis.com/v2/post/publish/video/init/",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          post_info: {
            title,
            description,
            privacy_level,
            disable_duet,
            disable_comment,
            disable_stitch,
            video_cover_timestamp_ms: 1000,
          },
          source_info: {
            source: "FILE_UPLOAD",
            video_size: file_size,
            chunk_size: file_size,
            total_chunk_count: 1,
          },
        }),
      }
    );

    const initData = await initResponse.json();

    if (!initResponse.ok) {
      throw new Error(initData?.error?.message ?? "Invalid access token!");
    }

    const { publish_id, upload_url } = initData.data;

    if (!upload_url) {
      throw new Error("Failed to get upload URL from TikTok");
    }

    // 4. Upload video bytes to TikTok
    const last_byte = file_size - 1;

    const uploadResponse = await fetch(upload_url, {
      method: "PUT",
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(file_size),
        "Content-Range": `bytes 0-${last_byte}/${file_size}`,
      },
      body: videoBuffer,
    });

    if (!uploadResponse.ok && uploadResponse.status !== 201) {
      throw new Error(`Video upload failed: ${await uploadResponse.text()}`);
    }

    return NextResponse.json({
      message: "Video uploaded successfully!",
      publish_id,
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}