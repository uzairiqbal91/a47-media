import { NextRequest, NextResponse } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { cookies } from "next/headers"

const GRAPH_API = "https://graph.facebook.com/v22.0"

export async function POST(req: NextRequest) {
  try {
    // Auth check — derive user_id from session
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { code, state } = await req.json()

    if (!code) {
      return NextResponse.json({ error: "Authorization code is required" }, { status: 400 })
    }

    // Validate CSRF state parameter
    const cookieStore = await cookies()
    const savedState = cookieStore.get("facebook_oauth_state")?.value
    if (!state || !savedState || state !== savedState) {
      return NextResponse.json({ error: "Invalid OAuth state parameter" }, { status: 403 })
    }

    // Clear the state cookie
    cookieStore.delete("facebook_oauth_state")

    // 1. Exchange code for short-lived user access token
    const tokenParams = new URLSearchParams({
      client_id: process.env.FACEBOOK_APP_ID!,
      client_secret: process.env.FACEBOOK_APP_SECRET!,
      redirect_uri: process.env.FACEBOOK_REDIRECT_URI!,
      code,
    })

    const tokenRes = await fetch(`${GRAPH_API}/oauth/access_token?${tokenParams.toString()}`)
    const tokenData = await tokenRes.json()

    if (!tokenRes.ok) {
      throw new Error(tokenData?.error?.message ?? "Failed to get access token")
    }

    const shortLivedToken: string = tokenData.access_token

    // 2. Exchange for long-lived user access token (~60 days)
    const longLivedParams = new URLSearchParams({
      grant_type: "fb_exchange_token",
      client_id: process.env.FACEBOOK_APP_ID!,
      client_secret: process.env.FACEBOOK_APP_SECRET!,
      fb_exchange_token: shortLivedToken,
    })

    const longLivedRes = await fetch(`${GRAPH_API}/oauth/access_token?${longLivedParams.toString()}`)
    const longLivedData = await longLivedRes.json()

    if (!longLivedRes.ok) {
      throw new Error(longLivedData?.error?.message ?? "Failed to get long-lived token")
    }

    const longLivedToken: string = longLivedData.access_token

    // 3. Verify publish_video scope was granted
    const debugRes = await fetch(`${GRAPH_API}/debug_token?input_token=${longLivedToken}&access_token=${process.env.FACEBOOK_APP_ID}|${process.env.FACEBOOK_APP_SECRET}`)
    const debugData = await debugRes.json()
    const grantedScopes: string[] = debugData?.data?.scopes ?? []
    if (!grantedScopes.includes("publish_video")) {
      return NextResponse.json(
        { error: "Required permission 'publish_video' was not granted. Please try again and accept all permissions." },
        { status: 400 }
      )
    }

    // 4. Get user profile
    const profileRes = await fetch(`${GRAPH_API}/me?access_token=${longLivedToken}`)
    const profileData = await profileRes.json()

    // 5. Get pages the user manages
    const pagesRes = await fetch(`${GRAPH_API}/me/accounts?access_token=${longLivedToken}`)
    const pagesData = await pagesRes.json()

    const token_data = {
      user_access_token: longLivedToken,
      user_id: profileData.id,
      user_name: profileData.name,
      expires_at: Math.floor(Date.now() / 1000) + (longLivedData.expires_in ?? 5183944),
      pages: (pagesData.data ?? []).map((page: Record<string, unknown>) => ({
        page_id: page.id,
        page_name: page.name,
        page_access_token: page.access_token, // never expires
        category: page.category,
      })),
    }

    // Store token in Supabase Storage (service client bypasses RLS)
    const serviceClient = await createServiceClient()
    const tokenBuffer = Buffer.from(JSON.stringify(token_data, null, 2), "utf8")

    const { error: uploadError } = await serviceClient.storage
      .from("videos")
      .upload(`${user.id}/facebook/token.json`, tokenBuffer, {
        contentType: "application/json",
        upsert: true,
      })

    if (uploadError) throw new Error(`Token storage failed: ${uploadError.message}`)

    // Upsert social_connections to mark Facebook as connected
    const { error: upsertError } = await serviceClient
      .from("social_connections")
      .upsert(
        {
          publisher_id: user.id,
          platform: "facebook",
          connected: true,
          connected_at: new Date().toISOString(),
        },
        { onConflict: "publisher_id,platform" }
      )

    if (upsertError) {
      console.error("[Facebook OAuth] social_connections upsert error:", upsertError.message)
    }

    return NextResponse.json({
      message: "Facebook connected successfully!",
      pages: token_data.pages.map((p: Record<string, string>) => ({ page_id: p.page_id, page_name: p.page_name })),
    })
  } catch (err) {
    console.error("[Facebook OAuth] Token exchange error:", err)
    return NextResponse.json({ error: `Authentication failed: ${(err as Error).message}` }, { status: 400 })
  }
}
