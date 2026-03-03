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
    // 1. Exchange code for short-lived user access token
    const tokenParams = new URLSearchParams({
      client_id: process.env.INSTAGRAM_APP_ID!,
      client_secret: process.env.INSTAGRAM_APP_SECRET!,
      redirect_uri: process.env.INSTAGRAM_REDIRECT_URI!,
      code,
      grant_type: "authorization_code",
    });

    const tokenRes = await fetch(
      `https://graph.facebook.com/v19.0/oauth/access_token?${tokenParams.toString()}`
    );
    const tokenData = await tokenRes.json();

    if (!tokenRes.ok) {
      throw new Error(tokenData?.error?.message ?? "Failed to get access token");
    }

    const short_lived_token: string = tokenData.access_token;

    // 2. Exchange for long-lived token
    const longLivedParams = new URLSearchParams({
      grant_type: "fb_exchange_token",
      client_id: process.env.INSTAGRAM_APP_ID!,
      client_secret: process.env.INSTAGRAM_APP_SECRET!,
      fb_exchange_token: short_lived_token,
    });

    const longLivedRes = await fetch(
      `https://graph.facebook.com/v19.0/oauth/access_token?${longLivedParams.toString()}`
    );
    const longLivedData = await longLivedRes.json();

    if (!longLivedRes.ok) {
      throw new Error(longLivedData?.error?.message ?? "Failed to get long-lived token");
    }

    const long_lived_token: string = longLivedData.access_token;

    // 3. Get Facebook pages
    const pagesRes = await fetch(
      `https://graph.facebook.com/v19.0/me/accounts?access_token=${long_lived_token}`
    );
    const pagesData = await pagesRes.json();

    if (!pagesRes.ok) {
      throw new Error(pagesData?.error?.message ?? "Failed to get pages");
    }

    // 4. Get Instagram business account linked to each page
    const pages = await Promise.all(
      (pagesData.data ?? []).map(async (page: any) => {
        const igRes = await fetch(
          `https://graph.facebook.com/v19.0/${page.id}?fields=instagram_business_account&access_token=${page.access_token}`
        );
        const igData = await igRes.json();

        return {
          page_id: page.id,
          page_name: page.name,
          page_access_token: page.access_token,
          instagram_account_id: igData?.instagram_business_account?.id ?? null,
        };
      })
    );

    const token_data = {
      user_access_token: long_lived_token,
      expires_at: Math.floor(Date.now() / 1000) + (longLivedData.expires_in ?? 5183944),
      pages: pages.filter((p) => p.instagram_account_id !== null), // only pages with IG linked
    };

    const tokenBuffer = Buffer.from(JSON.stringify(token_data, null, 2), "utf8");

    const { error: uploadError } = await supabase.storage
      .from("videos")
      .upload(`${user_id}/instagram/token.json`, tokenBuffer, {
        contentType: "application/json",
        upsert: true,
      });

    if (uploadError) throw new Error(`Supabase upload failed: ${uploadError.message}`);

    return NextResponse.json({
      message: "Authentication successful! Token saved.",
      accounts: token_data.pages.map((p) => ({
        page_name: p.page_name,
        instagram_account_id: p.instagram_account_id,
      })),
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}