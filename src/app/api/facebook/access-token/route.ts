import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  const { code, user_id } = await req.json();

  if (!code || !user_id) {
    return NextResponse.json({ error: "code and user_id are required" }, { status: 400 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  try {
    // 1. Exchange code for user access token
    const params = new URLSearchParams({
      client_id: process.env.FACEBOOK_APP_ID!,
      client_secret: process.env.FACEBOOK_APP_SECRET!,
      redirect_uri: process.env.FACEBOOK_REDIRECT_URI!,
      code,
    });

    const tokenRes = await fetch(
      `https://graph.facebook.com/v19.0/oauth/access_token?${params.toString()}`
    );
    const tokenData = await tokenRes.json();

    if (!tokenRes.ok) {
      throw new Error(tokenData?.error?.message ?? "Failed to get access token");
    }

    const user_access_token: string = tokenData.access_token;

    // 2. Get long-lived user access token
    const longLivedParams = new URLSearchParams({
      grant_type: "fb_exchange_token",
      client_id: process.env.FACEBOOK_APP_ID!,
      client_secret: process.env.FACEBOOK_APP_SECRET!,
      fb_exchange_token: user_access_token,
    });

    const longLivedRes = await fetch(
      `https://graph.facebook.com/v19.0/oauth/access_token?${longLivedParams.toString()}`
    );
    const longLivedData = await longLivedRes.json();

    if (!longLivedRes.ok) {
      throw new Error(longLivedData?.error?.message ?? "Failed to get long-lived token");
    }

    const long_lived_token: string = longLivedData.access_token;

    // 3. Get user profile
    const profileRes = await fetch(
      `https://graph.facebook.com/v19.0/me?access_token=${long_lived_token}`
    );
    const profileData = await profileRes.json();

    // 4. Get pages the user manages
    const pagesRes = await fetch(
      `https://graph.facebook.com/v19.0/me/accounts?access_token=${long_lived_token}`
    );
    const pagesData = await pagesRes.json();

    const token_data = {
      user_access_token: long_lived_token,
      user_id: profileData.id,
      user_name: profileData.name,
      expires_at: Math.floor(Date.now() / 1000) + (longLivedData.expires_in ?? 5183944),
      pages: (pagesData.data ?? []).map((page: any) => ({
        page_id: page.id,
        page_name: page.name,
        page_access_token: page.access_token, // never expires
        category: page.category,
      })),
    };

    const tokenBuffer = Buffer.from(JSON.stringify(token_data, null, 2), "utf8");

    const { error: uploadError } = await supabase.storage
      .from("videos")
      .upload(`${user_id}/facebook/token.json`, tokenBuffer, {
        contentType: "application/json",
        upsert: true,
      });

    if (uploadError) throw new Error(`Supabase upload failed: ${uploadError.message}`);

    return NextResponse.json({
      message: "Authentication successful! Token saved.",
      pages: token_data.pages.map((p: any) => ({ page_id: p.page_id, page_name: p.page_name })),
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}