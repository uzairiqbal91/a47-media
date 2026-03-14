import { NextResponse } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"

export async function DELETE() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const serviceClient = await createServiceClient()

    // Best-effort token revocation with TikTok
    try {
      const { data: tokenData } = await serviceClient.storage
        .from(OAUTH_TOKENS_BUCKET)
        .download(`${user.id}/tiktok/token.json`)

      if (tokenData) {
        const tokens = JSON.parse(await tokenData.text())
        if (tokens.access_token) {
          await fetch("https://open.tiktokapis.com/v2/oauth/revoke/", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_key: process.env.TIKTOK_CLIENT_KEY!,
              client_secret: process.env.TIKTOK_CLIENT_SECRET!,
              token: tokens.access_token,
            }),
          })
        }
      }
    } catch {
      // Best effort — don't fail disconnect if revocation fails
    }

    // Delete stored OAuth tokens
    const { error: deleteError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .remove([`${user.id}/tiktok/token.json`])

    if (deleteError) {
      console.error("[TikTok Disconnect] Token delete error:", deleteError.message)
    }

    // Update social_connections to mark as disconnected
    const { error: updateError } = await serviceClient
      .from("social_connections")
      .update({ connected: false, connected_at: null })
      .eq("publisher_id", user.id)
      .eq("platform", "tiktok")

    if (updateError) {
      console.error("[TikTok Disconnect] social_connections update error:", updateError.message)
    }

    return NextResponse.json({ message: "TikTok disconnected successfully" })
  } catch (err) {
    console.error("[TikTok Disconnect] Error:", err)
    return NextResponse.json({ error: (err as Error).message }, { status: 500 })
  }
}
