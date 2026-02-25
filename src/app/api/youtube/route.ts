import { google } from "googleapis";
import * as fs from "fs";
import * as path from "path";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const SCOPES = ["https://www.googleapis.com/auth/youtube.upload"];
const CREDENTIALS_PATH = path.join(process.cwd(), "credentials", "youtube_secret.json");

function createOAuthClient() {
  const credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, "utf8"));
  const { client_id, client_secret } = credentials.web ?? credentials.installed;
  return new google.auth.OAuth2(client_id, client_secret, process.env.YOUTUBE_REDIRECT_URI!);
}

export async function GET() {
  try {
    // Auth check
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const oauth2Client = createOAuthClient();
    const authUrl = oauth2Client.generateAuthUrl({
      access_type: "offline",
      scope: SCOPES,
      include_granted_scopes: true,
      prompt: "consent",
    });
    return NextResponse.json({ auth_url: authUrl });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}