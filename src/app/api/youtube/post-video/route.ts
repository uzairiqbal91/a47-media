import { google } from "googleapis";
import { createClient } from "@supabase/supabase-js";
import * as fs from "fs";
import * as path from "path";
import { v4 as uuidv4 } from "uuid";
import { NextRequest, NextResponse } from "next/server";

const CREDENTIALS_PATH = path.join(process.cwd(), "credentials", "youtube_secret.json");

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

function createOAuthClient() {
  const credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, "utf8"));
  const { client_id, client_secret } = credentials.web ?? credentials.installed;
  return new google.auth.OAuth2(client_id, client_secret, process.env.YOUTUBE_REDIRECT_URI!);
}

function extractSupabasePath(publicUrl: string): string {
  const marker = "/object/public/videos/";
  const idx = publicUrl.indexOf(marker);
  return idx === -1 ? publicUrl : publicUrl.slice(idx + marker.length);
}

async function uploadToYoutube(
  user_id: string,
  title: string,
  description: string,
  privacy: string,
  tags: string[],
  video_s3_url: string
): Promise<void> {
  const { data: tokenData, error: tokenError } = await supabase.storage
    .from("videos")
    .download(`${user_id}/youtube/token.json`);

  if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`);

  const tokens = JSON.parse(await tokenData.text());

  const oauth2Client = createOAuthClient();
  oauth2Client.setCredentials(tokens);

  oauth2Client.on("tokens", async (newTokens) => {
    const merged = { ...tokens, ...newTokens };
    await supabase.storage
      .from("videos")
      .upload(`${user_id}/youtube/token.json`, Buffer.from(JSON.stringify(merged), "utf8"), {
        contentType: "application/json",
        upsert: true,
      });
  });

  const { data: videoData, error: videoError } = await supabase.storage
    .from("videos")
    .download(extractSupabasePath(video_s3_url));

  if (videoError) throw new Error(`Video download failed: ${videoError.message}`);

  const tempDir = path.join(process.cwd(), "temp");
  if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

  const tempVideoPath = path.join(tempDir, `video_${uuidv4()}.mp4`);
  fs.writeFileSync(tempVideoPath, Buffer.from(await videoData.arrayBuffer()));

  const youtube = google.youtube({ version: "v3", auth: oauth2Client });

  try {
    const response = await youtube.videos.insert({
      part: ["snippet", "status"],
      requestBody: {
        snippet: { title, description, tags: tags ?? [], categoryId: "22" },
        status: { privacyStatus: privacy ?? "private" },
      },
      media: { body: fs.createReadStream(tempVideoPath) },
    });
    console.log("YouTube upload complete. Video ID:", response.data.id);
  } finally {
    fs.unlink(tempVideoPath, () => {});
  }
}

export async function POST(req: NextRequest) {
  const { user_id, title, description, privacy, tags, video_s3_url } = await req.json();

  if (!user_id || !title || !video_s3_url) {
    return NextResponse.json({ error: "user_id, title, and video_s3_url are required" }, { status: 400 });
  }

  // Fire and forget
  uploadToYoutube(user_id, title, description, privacy, tags, video_s3_url).catch(
    (err: Error) => console.error("Background YouTube upload failed:", err.message)
  );

  return NextResponse.json({
    message: "Video upload started! It may take a few minutes to appear on your channel.",
  });
}