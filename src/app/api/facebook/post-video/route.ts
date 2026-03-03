import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";

function extractSupabasePath(publicUrl: string): string {
  const marker = "/object/public/videos/";
  const idx = publicUrl.indexOf(marker);
  return idx === -1 ? publicUrl : publicUrl.slice(idx + marker.length);
}

async function getAccessToken(
  token_data: any,
  target_type: "personal" | "page",
  page_id?: string
): Promise<{ access_token: string; target_id: string }> {
  if (target_type === "page") {
    const page = token_data.pages?.find((p: any) => p.page_id === page_id);
    if (!page) throw new Error(`Page ${page_id} not found in token data`);
    return { access_token: page.page_access_token, target_id: page.page_id };
  }
  return { access_token: token_data.user_access_token, target_id: token_data.user_id };
}

export async function POST(req: NextRequest) {
  const {
    user_id,
    video_url,
    title,
    description,
    target_type, // "personal" | "page"
    page_id,     // required if target_type is "page"
  } = await req.json();

  if (!user_id || !video_url || !title || !target_type) {
    return NextResponse.json(
      { error: "user_id, video_url, title, and target_type are required" },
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
      .download(`${user_id}/facebook/token.json`);

    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`);

    const token_data = JSON.parse(await tokenData.text());
    const { access_token, target_id } = await getAccessToken(token_data, target_type, page_id);

    // 2. Download video from Supabase
    const { data: videoData, error: videoError } = await supabase.storage
      .from("videos")
      .download(extractSupabasePath(video_url));

    if (videoError) throw new Error(`Video download failed: ${videoError.message}`);

    const videoBuffer = Buffer.from(await videoData.arrayBuffer());
    const file_size = videoBuffer.length;

    // 3. Initialize resumable upload
    const initRes = await fetch(
      `https://graph.facebook.com/v19.0/${target_id}/videos`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          upload_phase: "start",
          file_size,
          access_token,
        }),
      }
    );

    const initData = await initRes.json();
    if (!initRes.ok) throw new Error(initData?.error?.message ?? "Failed to initialize upload");

    const upload_session_id: string = initData.upload_session_id;
    const video_id: string = initData.video_id;

    // 4. Upload video chunk
    const formData = new FormData();
    formData.append("upload_phase", "transfer");
    formData.append("upload_session_id", upload_session_id);
    formData.append("start_offset", "0");
    formData.append("access_token", access_token);
    formData.append(
      "video_file_chunk",
      new Blob([videoBuffer], { type: "video/mp4" }),
      "video.mp4"
    );

    const uploadRes = await fetch(
      `https://graph.facebook.com/v19.0/${target_id}/videos`,
      { method: "POST", body: formData }
    );

    const uploadData = await uploadRes.json();
    if (!uploadRes.ok) throw new Error(uploadData?.error?.message ?? "Failed to upload video");

    // 5. Finish upload
    const finishRes = await fetch(
      `https://graph.facebook.com/v19.0/${target_id}/videos`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          upload_phase: "finish",
          upload_session_id,
          access_token,
          title,
          description,
        }),
      }
    );

    const finishData = await finishRes.json();
    if (!finishRes.ok) throw new Error(finishData?.error?.message ?? "Failed to finish upload");

    return NextResponse.json({
      message: "Video uploaded successfully!",
      video_id,
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}