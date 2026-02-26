import { NextResponse } from "next/server";
import * as crypto from "crypto";

export async function GET() {
  try {
    const client_key = process.env.TIKTOK_CLIENT_KEY!;
    const redirect_uri = process.env.TIKTOK_REDIRECT_URI!;
    const state = crypto.randomBytes(16).toString("base64url");

    const params = new URLSearchParams({
      client_key,
      scope: "user.info.basic,video.upload,video.publish",
      response_type: "code",
      redirect_uri,
      state,
    });

    const auth_url = `https://www.tiktok.com/v2/auth/authorize/?${params.toString()}`;

    return NextResponse.json({ auth_url });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}