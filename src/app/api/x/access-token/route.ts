import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { SOCIAL_CONNECTION_CONFLICT } from "@/lib/social/connection-scope"

export async function POST(req: NextRequest) {
  try {
    // 1. Authenticate user from session
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    // 2. Validate CSRF state and PKCE verifier
    const cookieStore = await cookies()
    const savedState = cookieStore.get("x_oauth_state")?.value
    const codeVerifier = cookieStore.get("x_code_verifier")?.value
    const { code, state } = await req.json()

    if (!savedState || savedState !== state) {
      return NextResponse.json({ error: "Invalid state parameter" }, { status: 403 })
    }

    if (!codeVerifier) {
      return NextResponse.json({ error: "Missing code verifier" }, { status: 403 })
    }

    if (!code) {
      return NextResponse.json({ error: "code is required" }, { status: 400 })
    }

    // 3. Exchange code for tokens
    const credentials = Buffer.from(
      `${process.env.X_CLIENT_ID!}:${process.env.X_CLIENT_SECRET!}`
    ).toString("base64")

    const tokenRes = await fetch("https://api.twitter.com/2/oauth2/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${credentials}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: process.env.X_REDIRECT_URI!,
        code_verifier: codeVerifier,
      }).toString(),
    })

    const tokenData = await tokenRes.json()
    if (!tokenRes.ok) {
      throw new Error(tokenData?.error_description ?? "Failed to get access token")
    }

    // 4. Get user profile
    const profileRes = await fetch("https://api.twitter.com/2/users/me", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    })
    const profileData = await profileRes.json()

    const token_data = {
      access_token: tokenData.access_token,
      refresh_token: tokenData.refresh_token,
      expires_at: Math.floor(Date.now() / 1000) + (tokenData.expires_in ?? 7200),
      user_id: profileData.data?.id,
      username: profileData.data?.username,
    }

    // 5. Save token to Supabase Storage
    const serviceClient = await createServiceClient()
    const tokenBuffer = Buffer.from(JSON.stringify(token_data, null, 2), "utf8")

    const { error: uploadError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .upload(`${user.id}/x/token.json`, tokenBuffer, {
        contentType: "application/json",
        upsert: true,
      })

    if (uploadError) throw new Error(`Supabase upload failed: ${uploadError.message}`)

    // Upsert social_connections
    await serviceClient
      .from("social_connections")
      .upsert(
        {
          publisher_id: user.id,
          platform: "x",
          connected: true,
          platform_user_id: token_data.user_id ?? null,
          platform_username: token_data.username ?? null,
          connected_at: new Date().toISOString(),
          expires_at: token_data.expires_at ? new Date(token_data.expires_at * 1000).toISOString() : null,
        },
        { onConflict: SOCIAL_CONNECTION_CONFLICT }
      )

    // 6. Clear cookies
    cookieStore.set("x_oauth_state", "", { maxAge: 0, path: "/" })
    cookieStore.set("x_code_verifier", "", { maxAge: 0, path: "/" })

    return NextResponse.json({ message: "Authentication successful! Token saved." })
  } catch (err) {
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}
