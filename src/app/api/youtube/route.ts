import { google } from "googleapis"
import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { cookies } from "next/headers"
import { randomBytes } from "crypto"

const SCOPES = ["https://www.googleapis.com/auth/youtube.upload"]

function createOAuthClient() {
  const clientId = process.env.YOUTUBE_CLIENT_ID
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new Error("YouTube OAuth credentials not configured")
  }
  return new google.auth.OAuth2(clientId, clientSecret, process.env.YOUTUBE_REDIRECT_URI!)
}

export { createOAuthClient }

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    // Generate CSRF state parameter
    const state = randomBytes(32).toString("hex")

    const oauth2Client = createOAuthClient()
    const authUrl = oauth2Client.generateAuthUrl({
      access_type: "offline",
      scope: SCOPES,
      include_granted_scopes: true,
      prompt: "consent",
      state,
    })

    // Store state in HTTP-only cookie for validation on callback
    const cookieStore = await cookies()
    cookieStore.set("youtube_oauth_state", state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 600, // 10 minutes
      path: "/",
    })

    return NextResponse.json({ auth_url: authUrl })
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 })
  }
}
