import { NextRequest, NextResponse } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"
import { createOAuthClient } from "../route"
import { cookies } from "next/headers"

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { code, state } = await req.json()

    if (!code) {
      return NextResponse.json({ error: "Authorization code is required" }, { status: 400 })
    }

    // Strip the "youtube:" prefix to get the raw CSRF token
    const rawState = state?.startsWith("youtube:") ? state.slice("youtube:".length) : state

    const cookieStore = await cookies()
    const savedState = cookieStore.get("youtube_oauth_state")?.value
    if (!rawState || !savedState || rawState !== savedState) {
      return NextResponse.json({ error: "Invalid OAuth state parameter" }, { status: 403 })
    }
    cookieStore.delete("youtube_oauth_state")

    // Exchange code for tokens
    const oauth2Client = createOAuthClient()
    const { tokens } = await oauth2Client.getToken(code)

    const serviceClient = await createServiceClient()
    const tokenBuffer = Buffer.from(JSON.stringify(tokens), "utf8")

    const { error: uploadError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .upload(`${user.id}/youtube/token.json`, tokenBuffer, {
        contentType: "application/json",
        upsert: true,
      })

    if (uploadError) throw new Error(`Token storage failed: ${uploadError.message}`)

    const { error: upsertError } = await serviceClient
      .from("social_connections")
      .upsert(
        {
          publisher_id: user.id,
          platform: "youtube",
          connected: true,
          connected_at: new Date().toISOString(),
        },
        { onConflict: "publisher_id,platform" }
      )

    if (upsertError) {
      console.error("[YouTube OAuth] social_connections upsert error:", upsertError.message)
    }

    return NextResponse.json({ message: "YouTube connected successfully!" })
  } catch (err) {
    console.error("[YouTube OAuth] Token exchange error:", err)
    return NextResponse.json({ error: `Authentication failed: ${(err as Error).message}` }, { status: 400 })
  }
}