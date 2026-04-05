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

    const clientId = process.env.FACEBOOK_APP_ID?.trim()
    const redirectUri = process.env.FACEBOOK_REDIRECT_URI?.trim()
    if (!clientId || !redirectUri) {
      return NextResponse.json({ error: "Facebook OAuth credentials not configured" }, { status: 500 })
    }
    if (!/^\d+$/.test(clientId)) {
      return NextResponse.json({ error: "Facebook App ID is invalid (check for whitespace/newlines)" }, { status: 500 })
    }

    const rawState = randomBytes(32).toString("hex")
    // Encode platform into state so SettingsForm knows which API to call on return
    const state = `facebook:${rawState}`

    const cookieStore = await cookies()
    cookieStore.set("facebook_oauth_state", rawState, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    })

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      scope: ["pages_show_list", "pages_read_engagement", "pages_manage_posts"].join(","),
      response_type: "code",
    })

    const auth_url = `https://www.facebook.com/v22.0/dialog/oauth?${params.toString()}`
    return NextResponse.json({ auth_url })
  } catch (err) {
    console.error("[Facebook OAuth] Error:", err)
    return NextResponse.json({ error: (err as Error).message }, { status: 500 })
  }
}