import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const cookieStore = await cookies()
    const savedState = cookieStore.get("linkedin_oauth_state")?.value
    const codeVerifier = cookieStore.get("linkedin_code_verifier")?.value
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

    const clientId = process.env.LINKEDIN_CLIENT_ID?.trim()
    const clientSecret = process.env.LINKEDIN_CLIENT_SECRET?.trim()
    const redirectUri = process.env.LINKEDIN_REDIRECT_URI?.trim()
    if (!clientId || !clientSecret || !redirectUri) {
      return NextResponse.json({ error: "LinkedIn OAuth is not configured" }, { status: 500 })
    }

    // Token exchange with both client_secret and PKCE code_verifier (defense-in-depth).
    // https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow
    const tokenRes = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      }).toString(),
    })

    const tokenData = await tokenRes.json()
    if (!tokenRes.ok) {
      throw new Error(tokenData?.error_description ?? tokenData?.error ?? "Failed to get access token")
    }

    const access_token: string = tokenData.access_token
    const expires_in: number = tokenData.expires_in ?? 3600
    const expires_at = Math.floor(Date.now() / 1000) + expires_in

    // OpenID Connect: use /v2/userinfo for member id and name (Sign In with LinkedIn v2).
    // https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2
    const userinfoRes = await fetch("https://api.linkedin.com/v2/userinfo", {
      headers: { Authorization: `Bearer ${access_token}` },
    })
    const userinfo = await userinfoRes.json()
    if (!userinfoRes.ok) {
      throw new Error(userinfo?.message ?? "Failed to fetch LinkedIn profile")
    }

    const memberId: string | undefined = userinfo.sub
    const memberUrn = memberId ? `urn:li:person:${memberId}` : null
    const displayName =
      (userinfo.name ?? [userinfo.given_name, userinfo.family_name].filter(Boolean).join(" ").trim()) || null

    const token_data = {
      access_token,
      expires_at,
      member_id: memberId ?? null,
      member_urn: memberUrn,
      display_name: displayName || null,
    }

    const serviceClient = await createServiceClient()
    const { error: uploadError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .upload(`${user.id}/linkedin/token.json`, Buffer.from(JSON.stringify(token_data, null, 2), "utf8"), {
        contentType: "application/json",
        upsert: true,
      })
    if (uploadError) throw new Error(`Token storage failed: ${uploadError.message}`)

    await serviceClient
      .from("social_connections")
      .upsert(
        {
          publisher_id: user.id,
          platform: "linkedin",
          connected: true,
          platform_user_id: memberId ?? null,
          platform_username: displayName || null,
          connected_at: new Date().toISOString(),
          expires_at: new Date(expires_at * 1000).toISOString(),
        },
        { onConflict: "publisher_id,platform" }
      )

    cookieStore.set("linkedin_oauth_state", "", { maxAge: 0, path: "/" })
    cookieStore.set("linkedin_code_verifier", "", { maxAge: 0, path: "/" })

    return NextResponse.json({ message: "LinkedIn connected successfully!" })
  } catch (err) {
    console.error("[LinkedIn OAuth] Error:", err)
    return NextResponse.json({ error: "Authentication failed. Please try again." }, { status: 400 })
  }
}

