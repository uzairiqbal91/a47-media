import { NextRequest, NextResponse } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { createOAuthClient } from "../route"
import { cookies } from "next/headers"

export async function POST(req: NextRequest) {
  try {
    // Auth check — derive user_id from session
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { code, state } = await req.json()

    if (!code) {
      return NextResponse.json({ error: "Authorization code is required" }, { status: 400 })
    }

    // Validate CSRF state parameter
    const cookieStore = await cookies()
    const savedState = cookieStore.get("youtube_oauth_state")?.value
    if (!state || !savedState || state !== savedState) {
      return NextResponse.json({ error: "Invalid OAuth state parameter" }, { status: 403 })
    }

    // Clear the state cookie
    cookieStore.delete("youtube_oauth_state")

    // Exchange code for tokens
    const oauth2Client = createOAuthClient()
    const { tokens } = await oauth2Client.getToken(code)

    // Store tokens in Supabase Storage (service client bypasses RLS)
    const serviceClient = await createServiceClient()
    const tokenBuffer = Buffer.from(JSON.stringify(tokens), "utf8")

    const { error: uploadError } = await serviceClient.storage
      .from("videos")
      .upload(`${user.id}/youtube/token.json`, tokenBuffer, {
        contentType: "application/json",
        upsert: true,
      })

    if (uploadError) throw new Error(`Token storage failed: ${uploadError.message}`)

    // Upsert social_connections to mark YouTube as connected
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
