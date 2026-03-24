import { NextRequest, NextResponse } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { cookies } from "next/headers"

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { code, state } = await req.json()

    if (!code) {
      return NextResponse.json({ error: "Authorization code is required" }, { status: 400 })
    }

    // Strip the "tiktok:" prefix to get the raw CSRF token
    const rawState = state?.startsWith("tiktok:") ? state.slice("tiktok:".length) : state

    const cookieStore = await cookies()
    const savedState = cookieStore.get("tiktok_oauth_state")?.value
    if (!rawState || !savedState || rawState !== savedState) {
      return NextResponse.json({ error: "Invalid OAuth state parameter" }, { status: 403 })
    }
    cookieStore.delete("tiktok_oauth_state")

    const clientKey = process.env.TIKTOK_CLIENT_KEY!
    const clientSecret = process.env.TIKTOK_CLIENT_SECRET!
    const redirectUri = process.env.TIKTOK_REDIRECT_URI!

    const tokenRes = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: clientKey,
        client_secret: clientSecret,
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      }),
    })

    const tokenData = await tokenRes.json()

    if (tokenData.error) {
      throw new Error(tokenData.error_description || tokenData.error)
    }

    const grantedScopes: string = tokenData.scope || ""
    if (!grantedScopes.includes("video.publish")) {
      return NextResponse.json(
        { error: "TikTok connection requires video publishing permission. Please try again and approve the 'Publish videos' permission." },
        { status: 400 }
      )
    }

    const expiresAt = Math.floor(Date.now() / 1000) + (tokenData.expires_in || 86400)
    const tokensToStore = {
      access_token: tokenData.access_token,
      refresh_token: tokenData.refresh_token,
      expires_in: tokenData.expires_in,
      expires_at: expiresAt,
      open_id: tokenData.open_id,
      scope: tokenData.scope,
      token_type: tokenData.token_type,
    }

    const serviceClient = await createServiceClient()
    const tokenBuffer = Buffer.from(JSON.stringify(tokensToStore), "utf8")

    const { error: uploadError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .upload(`${user.id}/tiktok/token.json`, tokenBuffer, {
        contentType: "application/json",
        upsert: true,
      })

    if (uploadError) throw new Error(`Token storage failed: ${uploadError.message}`)

    const { error: upsertError } = await serviceClient
      .from("social_connections")
      .upsert(
        {
          publisher_id: user.id,
          platform: "tiktok",
          connected: true,
          connected_at: new Date().toISOString(),
        },
        { onConflict: "publisher_id,platform" }
      )

    if (upsertError) {
      console.error("[TikTok OAuth] social_connections upsert error:", upsertError.message)
    }

    return NextResponse.json({ message: "TikTok connected successfully!" })
  } catch (err) {
    console.error("[TikTok OAuth] Token exchange error:", err)
    return NextResponse.json({ error: "Authentication failed. Please try again." }, { status: 400 })
  }
}