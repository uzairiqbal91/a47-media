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

    // Best-effort token revocation with Facebook
    try {
      const { data: tokenData } = await serviceClient.storage
        .from(OAUTH_TOKENS_BUCKET)
        .download(`${user.id}/facebook/token.json`)

      if (tokenData) {
        const tokens = JSON.parse(await tokenData.text())
        if (tokens.user_access_token && tokens.user_id) {
          await fetch(
            `https://graph.facebook.com/v22.0/${tokens.user_id}/permissions?access_token=${tokens.user_access_token}`,
            { method: "DELETE" }
          )
        }
      }
    } catch {
      // Best effort — don't fail disconnect if revocation fails
    }

    // Delete stored OAuth tokens
    const { error: deleteError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .remove([`${user.id}/facebook/token.json`])

    if (deleteError) {
      console.error("[Facebook Disconnect] Token delete error:", deleteError.message)
    }

    // Update social_connections to mark as disconnected
    const { error: updateError } = await serviceClient
      .from("social_connections")
      .update({ connected: false, connected_at: null })
      .eq("publisher_id", user.id)
      .eq("platform", "facebook")

    if (updateError) {
      console.error("[Facebook Disconnect] social_connections update error:", updateError.message)
    }

    return NextResponse.json({ message: "Facebook disconnected successfully" })
  } catch (err) {
    console.error("[Facebook Disconnect] Error:", err)
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}
