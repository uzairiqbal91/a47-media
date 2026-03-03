import { NextResponse } from "next/server";
import * as crypto from "crypto";

export async function GET() {
  try {
    const client_id = process.env.INSTAGRAM_APP_ID!;
    const redirect_uri = process.env.INSTAGRAM_REDIRECT_URI!;
    const state = crypto.randomBytes(16).toString("base64url");

    const params = new URLSearchParams({
      client_id,
      redirect_uri,
      state,
      scope: [
        "instagram_basic",
        "instagram_content_publish",
        "instagram_manage_insights",
        "pages_show_list",
        "pages_read_engagement",
      ].join(","),
      response_type: "code",
    });

    const auth_url = `https://www.facebook.com/v19.0/dialog/oauth?${params.toString()}`;

    return NextResponse.json({ auth_url });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}