import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { cookies } from "next/headers"
import { createHash, randomBytes } from "crypto"

function base64url(input: Buffer) {
  return input
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "")
}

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
    const codeVerifier = base64url(randomBytes(32))
    const codeChallenge = base64url(createHash("sha256").update(codeVerifier).digest())

    const cookieStore = await cookies()
    cookieStore.set("linkedin_oauth_state", state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    })
    cookieStore.set("linkedin_code_verifier", codeVerifier, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    })

    // Authorization code flow with PKCE (defense-in-depth alongside client_secret).
    // openid + profile + email: Sign In with LinkedIn OpenID Connect (member id via /v2/userinfo).
    // w_member_social: posting permission.
    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      scope: "openid profile email w_member_social",
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    })

    const auth_url = `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`
    return NextResponse.json({ auth_url })
  } catch (err) {
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}

