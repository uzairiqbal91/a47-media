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

    const clientId = process.env.LINKEDIN_CLIENT_ID?.trim()
    const redirectUri = process.env.LINKEDIN_REDIRECT_URI?.trim()
    if (!clientId || !redirectUri) {
      return NextResponse.json({ error: "LinkedIn OAuth is not configured" }, { status: 500 })
    }

    const state = randomBytes(32).toString("hex")

    const cookieStore = await cookies()
    cookieStore.set("linkedin_oauth_state", state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    })

    // Confidential-client authorization code flow (client_secret, no PKCE).
    // LinkedIn rejects client_secret + code_verifier together at the token step
    // with a misleading "Client authentication failed" — keep this secret-only.
    // openid + profile + email: Sign In with LinkedIn OpenID Connect (member id via /v2/userinfo).
    // w_member_social: posting permission.
    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      scope: "openid profile email w_member_social",
    })

    const auth_url = `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`
    return NextResponse.json({ auth_url })
  } catch (err) {
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}

