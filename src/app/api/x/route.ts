import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { cookies } from "next/headers"
import { createHash, randomBytes } from "crypto"

/**
 * GET /api/x — build X's OAuth 2.0 + PKCE authorize URL.
 *
 * ═══ Why this route logs what it sends ═══
 *
 * X's authorize screen fails with a maddeningly generic message:
 *
 *     "Something went wrong — You weren't able to give access to the App."
 *
 * It never says why. And because the failure happens on X's own page, the user never comes back
 * to us: there is no callback, no error parameter, no request to read. From our side an X failure
 * and a user who simply closed the tab look **identical**.
 *
 * The one thing we can do is record what we sent. The overwhelmingly common causes are:
 *
 *   1. **The callback URL does not EXACTLY match the X Developer Portal.** Character for
 *      character, including the scheme and any trailing slash. X will not tell you this.
 *   2. **The App is not attached to a Project**, or its permissions are not "Read and write".
 *   3. **A requested scope is not entitled** — `media.write` is the usual offender. It is required
 *      by `/api/x/post` (which uses X's v2 media upload), so it cannot simply be dropped; the App
 *      has to be entitled to it.
 *
 * All three are invisible without knowing the exact `redirect_uri` and scope string we sent. So we
 * log them. Neither is a secret — the redirect URI is a public URL and the scopes are a public
 * capability list. `client_id` is public too, but there is no diagnostic value in it, so it stays
 * out.
 *
 * ═══ The non-null assertions were a trap ═══
 *
 * This used to read `process.env.X_REDIRECT_URI!`. If that variable were unset, TypeScript would
 * be silent and `URLSearchParams` would cheerfully send X the literal string `"undefined"` — which
 * X rejects with exactly the generic error above, never mentioning the URI. An unset variable and
 * a mistyped one produced the same undiagnosable dead end.
 */

/**
 * `media.write` is REQUIRED: `/api/x/post` uploads via X's v2 media endpoint
 * (`api.x.com/2/media/upload`). Dropping it would connect the account and then fail at post time
 * on any image or video — trading a loud failure for a quiet one. If X refuses this scope, the
 * App needs the entitlement; the code is not what is wrong.
 */
const X_SCOPES = "tweet.read tweet.write users.read offline.access media.write"

function base64url(input: Buffer) {
  return input
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "")
}

export async function GET() {
  try {
    const clientId = process.env.X_CLIENT_ID
    const redirectUri = process.env.X_REDIRECT_URI

    if (!clientId || !redirectUri) {
      console.error(
        "[x-oauth] cannot build the authorize URL — missing:",
        [!clientId && "X_CLIENT_ID", !redirectUri && "X_REDIRECT_URI"].filter(Boolean).join(", "),
      )
      return NextResponse.json({ error: "X is not configured on this server." }, { status: 500 })
    }

    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const state = randomBytes(32).toString("hex")
    const codeVerifier = base64url(randomBytes(32))
    const codeChallenge = base64url(createHash("sha256").update(codeVerifier).digest())

    // Store state and PKCE verifier in cookies
    const cookieStore = await cookies()
    cookieStore.set("x_oauth_state", state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    })
    cookieStore.set("x_code_verifier", codeVerifier, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    })

    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: X_SCOPES,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    })

    const auth_url = `https://twitter.com/i/oauth2/authorize?${params.toString()}`

    // THE diagnostic. If X shows "Something went wrong" after this, the user never returns and
    // this line is the only evidence that will exist. Compare `redirect_uri` against the Callback
    // URI in the X Developer Portal, character for character.
    console.log(
      `[x-oauth] authorize URL built for publisher ${user.id} — ` +
        `redirect_uri: ${redirectUri} | scopes: ${X_SCOPES}`,
    )

    return NextResponse.json({ auth_url })
  } catch (err) {
    console.error("[x-oauth] failed to build the authorize URL:", err)
    return NextResponse.json({ error: (err as Error).message }, { status: 500 })
  }
}
