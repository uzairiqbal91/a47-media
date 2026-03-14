import { createClient, createServiceClient } from "@/lib/supabase/server";
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";

export async function POST(req: NextRequest) {
  try {
    // 1. Authenticate user from session
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // 2. Validate CSRF state
    const cookieStore = await cookies();
    const savedState = cookieStore.get("instagram_oauth_state")?.value;
    const { code, state } = await req.json();

    if (!savedState || savedState !== state) {
      return NextResponse.json({ error: "Invalid state parameter" }, { status: 403 });
    }

    if (!code) {
      return NextResponse.json({ error: "code is required" }, { status: 400 });
    }

    // 3. Exchange code for short-lived user access token
    const tokenParams = new URLSearchParams({
      client_id: process.env.INSTAGRAM_APP_ID!,
      client_secret: process.env.INSTAGRAM_APP_SECRET!,
      redirect_uri: process.env.INSTAGRAM_REDIRECT_URI!,
      code,
      grant_type: "authorization_code",
    });

    const tokenRes = await fetch(
      `https://graph.facebook.com/v22.0/oauth/access_token?${tokenParams.toString()}`
    );
    const tokenData = await tokenRes.json();

    if (!tokenRes.ok) {
      throw new Error(tokenData?.error?.message ?? "Failed to get access token");
    }

    // 4. Exchange for long-lived token
    const longLivedParams = new URLSearchParams({
      grant_type: "fb_exchange_token",
      client_id: process.env.INSTAGRAM_APP_ID!,
      client_secret: process.env.INSTAGRAM_APP_SECRET!,
      fb_exchange_token: tokenData.access_token,
    });

    const longLivedRes = await fetch(
      `https://graph.facebook.com/v22.0/oauth/access_token?${longLivedParams.toString()}`
    );
    const longLivedData = await longLivedRes.json();

    if (!longLivedRes.ok) {
      throw new Error(longLivedData?.error?.message ?? "Failed to get long-lived token");
    }

    const long_lived_token: string = longLivedData.access_token;

    // 5. Get Facebook pages
    const pagesRes = await fetch(
      `https://graph.facebook.com/v22.0/me/accounts?access_token=${long_lived_token}`
    );
    const pagesData = await pagesRes.json();

    if (!pagesRes.ok) {
      throw new Error(pagesData?.error?.message ?? "Failed to get pages");
    }

    // 6. Get Instagram business account linked to each page
    const pages = await Promise.all(
      (pagesData.data ?? []).map(async (page: any) => {
        const igRes = await fetch(
          `https://graph.facebook.com/v22.0/${page.id}?fields=instagram_business_account&access_token=${page.access_token}`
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
      pages: pages.filter((p) => p.instagram_account_id !== null),
    };

    // 7. Save token to Supabase Storage
    const serviceClient = await createServiceClient();
    const tokenBuffer = Buffer.from(JSON.stringify(token_data, null, 2), "utf8");

    const { error: uploadError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .upload(`${user.id}/instagram/token.json`, tokenBuffer, {
        contentType: "application/json",
        upsert: true,
      });

    if (uploadError) throw new Error(`Supabase upload failed: ${uploadError.message}`);

    // Upsert social connection
    await serviceClient
      .from("social_connections")
      .upsert(
        {
          publisher_id: user.id,
          platform: "instagram",
          connected: true,
          connected_at: new Date().toISOString(),
          expires_at: token_data.expires_at ? new Date(token_data.expires_at * 1000).toISOString() : null,
        },
        { onConflict: "publisher_id,platform" }
      )

    // 8. Clear the state cookie
    cookieStore.set("instagram_oauth_state", "", { maxAge: 0, path: "/" });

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
