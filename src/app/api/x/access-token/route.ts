import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { SOCIAL_CONNECTION_CONFLICT } from "@/lib/social/connection-scope"
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

/**
 * POST /api/x/access-token — finish X's OAuth 2.0 + PKCE handshake.
 *
 * ═══ This route could not tell you why it failed ═══
 *
 * X connections broke. We went to the production logs to find out why, and found **nothing** —
 * because this route caught every error, threw it away, and returned a flat
 * `"An unexpected error occurred"` with no logging of any kind. The failure was real, the cause
 * was knowable, and the route had discarded it.
 *
 * Three separate bugs, and they compounded:
 *
 *   1. **The catch swallowed the error.** No `console.error`. Nothing to read, ever.
 *
 *   2. **`profileRes.ok` was never checked.** X's `/2/users/me` can 401 or 403 — commonly when
 *      the app is not attached to a Project, which is exactly the trap the `media.write` scope
 *      falls into. The code went straight to `profileData.data?.id`, got `undefined`, and
 *      cheerfully saved a connection with a NULL username.
 *
 *   3. **The upsert's error was never checked.** `await supabase.upsert(...)` does NOT throw on
 *      failure — it RESOLVES, with `{ error }` on the result. So a failed write fell through to
 *      `return { message: "Authentication successful! Token saved." }`. **The route told the user
 *      it had connected their account while writing nothing to the database.** That is the worst
 *      of the three: a silent failure that reports success is worse than a loud one, because
 *      nobody goes looking.
 *
 * The fix is not cleverness. It is checking the return values that were already there.
 *
 * ═══ What it now logs, and why the redirect URI is in there ═══
 *
 * X's authorize screen fails with a uselessly generic *"Something went wrong — You weren't able
 * to give access to the App"*, and the overwhelmingly common cause is a **callback URL that does
 * not exactly match the one registered in the X Developer Portal**. So the redirect URI we
 * actually sent is logged on failure. It is a public URL, not a secret, and having it next to X's
 * own error message turns a day of guessing into a five-second diff.
 *
 * Tokens are NEVER logged. Only X's `error` / `error_description` fields, which carry no secret.
 *
 * ─── One thing deliberately NOT changed ───
 *
 * This route calls `api.twitter.com`; `/api/x/post` calls `api.x.com`. Both hosts work (X aliases
 * the old one), and the inconsistency is real — but this is a hotfix about being able to SEE a
 * failure, and swapping the host would add an untested variable. If X still refuses after this
 * ships, nobody should have to wonder whether the host change caused it. Worth aligning later, on
 * its own.
 */

/** X's error body. `error_description` is the only field worth showing a human. */
interface XError {
  error?: string
  error_description?: string
  detail?: string
  title?: string
}

/** Safe to surface: X's own words, never our tokens or secrets. */
function xErrorMessage(body: XError | null, status: number): string {
  const detail =
    body?.error_description ?? body?.detail ?? body?.error ?? body?.title ?? "no detail given"
  return `${detail} (HTTP ${status})`
}

export async function POST(req: NextRequest) {
  // Logged on every failure path below. A mismatch between this and the X Developer Portal is the
  // single most likely cause of an X OAuth failure, and it is invisible without printing it.
  const redirectUri = process.env.X_REDIRECT_URI

  try {
    // 0. Configuration. `process.env.X_REDIRECT_URI!` would have sent the literal string
    //    "undefined" to X and let X do the complaining, in a message that does not mention it.
    const clientId = process.env.X_CLIENT_ID
    const clientSecret = process.env.X_CLIENT_SECRET
    if (!clientId || !clientSecret || !redirectUri) {
      console.error(
        "[x-oauth] not configured — missing:",
        [
          !clientId && "X_CLIENT_ID",
          !clientSecret && "X_CLIENT_SECRET",
          !redirectUri && "X_REDIRECT_URI",
        ]
          .filter(Boolean)
          .join(", "),
      )
      return NextResponse.json({ error: "X is not configured on this server." }, { status: 500 })
    }

    // 1. Authenticate user from session
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const externalDenial = await forbidExternalUser(user.id)
    if (externalDenial) return externalDenial

    // 2. Validate CSRF state and PKCE verifier
    const cookieStore = await cookies()
    const savedState = cookieStore.get("x_oauth_state")?.value
    const codeVerifier = cookieStore.get("x_code_verifier")?.value
    const { code, state } = await req.json()

    if (!savedState || savedState !== state) {
      console.error("[x-oauth] state mismatch — the CSRF cookie did not match the callback")
      return NextResponse.json({ error: "Invalid state parameter" }, { status: 403 })
    }

    if (!codeVerifier) {
      console.error("[x-oauth] the PKCE verifier cookie was missing at the callback")
      return NextResponse.json({ error: "Missing code verifier" }, { status: 403 })
    }

    if (!code) {
      return NextResponse.json({ error: "code is required" }, { status: 400 })
    }

    // 3. Exchange the code for tokens
    const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString("base64")

    const tokenRes = await fetch("https://api.twitter.com/2/oauth2/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${credentials}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      }).toString(),
    })

    const tokenData = await tokenRes.json().catch(() => null)

    if (!tokenRes.ok) {
      // The redirect URI is logged BECAUSE this is where a Developer Portal mismatch surfaces —
      // X answers a mismatched redirect_uri here with `invalid_request`, and says nothing about
      // which URI it expected.
      console.error(
        `[x-oauth] token exchange REJECTED by X: ${xErrorMessage(tokenData, tokenRes.status)} ` +
          `— redirect_uri we sent: ${redirectUri} ` +
          `(this must match the Callback URI in the X Developer Portal EXACTLY)`,
      )
      return NextResponse.json(
        { error: `X rejected the sign-in: ${xErrorMessage(tokenData, tokenRes.status)}` },
        { status: 502 },
      )
    }

    if (!tokenData?.access_token) {
      console.error("[x-oauth] X returned 200 with no access_token in the body")
      return NextResponse.json({ error: "X returned no access token." }, { status: 502 })
    }

    // 4. Get the user's profile.
    //
    //    CHECKED, now. A 403 here is the classic "your App is not attached to a Project" failure,
    //    and it is the same entitlement problem that breaks the `media.write` scope. Silently
    //    proceeding wrote a connection row with a NULL username that looked connected and could
    //    not post.
    const profileRes = await fetch("https://api.twitter.com/2/users/me", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    })
    const profileData = await profileRes.json().catch(() => null)

    if (!profileRes.ok || !profileData?.data?.id) {
      console.error(
        `[x-oauth] /2/users/me FAILED: ${xErrorMessage(profileData, profileRes.status)} ` +
          `— the token was issued but the profile could not be read. A 403 here usually means ` +
          `the X App is not attached to a Project, or lacks the requested scopes.`,
      )
      return NextResponse.json(
        { error: `X issued a token but rejected the profile read: ${xErrorMessage(profileData, profileRes.status)}` },
        { status: 502 },
      )
    }

    const token_data = {
      access_token: tokenData.access_token,
      refresh_token: tokenData.refresh_token,
      expires_at: Math.floor(Date.now() / 1000) + (tokenData.expires_in ?? 7200),
      user_id: profileData.data.id,
      username: profileData.data.username,
    }

    // 5. Save the token to Supabase Storage
    const serviceClient = await createServiceClient()
    const tokenBuffer = Buffer.from(JSON.stringify(token_data, null, 2), "utf8")

    const { error: uploadError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .upload(`${user.id}/x/token.json`, tokenBuffer, {
        contentType: "application/json",
        upsert: true,
      })

    if (uploadError) {
      console.error("[x-oauth] token upload to storage failed:", uploadError.message)
      return NextResponse.json({ error: "Could not store the X token." }, { status: 500 })
    }

    // 6. Record the connection.
    //
    //    CHECKED, now. `.upsert()` does NOT throw on failure — it resolves with `{ error }`. The
    //    old code ignored that and returned "Authentication successful!" regardless, so a failed
    //    write reported success and the user saw a disconnected account with no explanation.
    //    That is precisely how the 42P10 constraint bug (#311) stayed invisible for so long.
    const { error: upsertError } = await serviceClient.from("social_connections").upsert(
      {
        publisher_id: user.id,
        platform: "x",
        connected: true,
        platform_user_id: token_data.user_id,
        platform_username: token_data.username ?? null,
        connected_at: new Date().toISOString(),
        expires_at: new Date(token_data.expires_at * 1000).toISOString(),
      },
      { onConflict: SOCIAL_CONNECTION_CONFLICT },
    )

    if (upsertError) {
      console.error(
        `[x-oauth] social_connections upsert FAILED (${upsertError.code}): ${upsertError.message}`,
      )
      return NextResponse.json(
        { error: "Connected to X, but could not save the connection." },
        { status: 500 },
      )
    }

    // 7. Clear the one-shot cookies
    cookieStore.set("x_oauth_state", "", { maxAge: 0, path: "/" })
    cookieStore.set("x_code_verifier", "", { maxAge: 0, path: "/" })

    console.log(`[x-oauth] connected @${token_data.username} for publisher ${user.id}`)
    return NextResponse.json({ message: "Authentication successful! Token saved." })
  } catch (err) {
    // The whole reason this incident was undiagnosable. An unlogged catch is a decision to not
    // know why production is broken.
    console.error(
      `[x-oauth] unexpected failure (redirect_uri: ${redirectUri ?? "UNSET"}):`,
      err instanceof Error ? `${err.message}\n${err.stack}` : err,
    )
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}
