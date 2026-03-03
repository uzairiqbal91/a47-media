import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { cookies } from "next/headers"
import { randomBytes } from "crypto"

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const clientId = process.env.FACEBOOK_APP_ID
    const redirectUri = process.env.FACEBOOK_REDIRECT_URI
    if (!clientId || !redirectUri) {
      return NextResponse.json({ error: "Facebook OAuth credentials not configured" }, { status: 500 })
    }

    // Generate CSRF state parameter
    const state = randomBytes(32).toString("hex")

    // Store state in HTTP-only cookie for validation on callback
    const cookieStore = await cookies()
    cookieStore.set("facebook_oauth_state", state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 600, // 10 minutes
      path: "/",
    })

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      scope: [
        "pages_show_list",
        "pages_read_engagement",
        "pages_manage_posts",
        "publish_video",
      ].join(","),
      response_type: "code",
    })

    const auth_url = `https://www.facebook.com/v22.0/dialog/oauth?${params.toString()}`

    return NextResponse.json({ auth_url })
  } catch (err) {
    console.error("[Facebook OAuth] Error:", err)
    return NextResponse.json({ error: (err as Error).message }, { status: 500 })
  }
}
