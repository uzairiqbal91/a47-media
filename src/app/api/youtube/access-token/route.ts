import { google } from "googleapis";
import { createClient } from "@supabase/supabase-js";
import * as fs from "fs";
import * as path from "path";
import { NextRequest, NextResponse } from "next/server";

const CREDENTIALS_PATH = path.join(process.cwd(), "credentials", "youtube_secret.json");
const SCOPES = ["https://www.googleapis.com/auth/youtube.upload"];

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

function createOAuthClient() {
  const credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, "utf8"));
  const { client_id, client_secret } = credentials.web ?? credentials.installed;
  return new google.auth.OAuth2(client_id, client_secret, process.env.YOUTUBE_REDIRECT_URI!);
}

export async function POST(req: NextRequest) {
  const { code, user_id } = await req.json();

  if (!code || !user_id) {
    return NextResponse.json({ error: "code and user_id are required" }, { status: 400 });
  }

  try {
    const oauth2Client = createOAuthClient();
    const { tokens } = await oauth2Client.getToken(code);

    const tokenBuffer = Buffer.from(JSON.stringify(tokens), "utf8");

    const { error: uploadError } = await supabase.storage
      .from("videos")
      .upload(`${user_id}/youtube/token.json`, tokenBuffer, {
        contentType: "application/json",
        upsert: true,
      });

    if (uploadError) throw new Error(`Supabase upload failed: ${uploadError.message}`);

    return NextResponse.json({ message: "Authentication successful! Token saved." });
  } catch (err) {
    return NextResponse.json({ error: `Auth failed: ${(err as Error).message}` }, { status: 400 });
  }
}