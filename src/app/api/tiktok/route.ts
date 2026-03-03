import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { cookies } from "next/headers"
import { randomBytes } from "crypto"

const TIKTOK_SCOPES = "user.info.basic,video.publish"

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const clientKey = process.env.TIKTOK_CLIENT_KEY
    const redirectUri = process.env.TIKTOK_REDIRECT_URI
    if (!clientKey || !redirectUri) {
      throw new Error("TikTok OAuth credentials not configured")
    }

    // Generate CSRF state parameter
    const state = randomBytes(32).toString("hex")

    // Build TikTok OAuth authorization URL
    const authUrl = new URL("https://www.tiktok.com/v2/auth/authorize/")
    authUrl.searchParams.set("client_key", clientKey)
    authUrl.searchParams.set("response_type", "code")
    authUrl.searchParams.set("scope", TIKTOK_SCOPES)
    authUrl.searchParams.set("redirect_uri", redirectUri)
    authUrl.searchParams.set("state", state)

    // Store state in HTTP-only cookie for validation on callback
    const cookieStore = await cookies()
    cookieStore.set("tiktok_oauth_state", state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 600, // 10 minutes
      path: "/",
    })

    return NextResponse.json({ auth_url: authUrl.toString() })
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 })
  }
}
