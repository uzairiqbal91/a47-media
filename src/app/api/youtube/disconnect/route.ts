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

    // Delete stored OAuth tokens
    const { error: deleteError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .remove([`${user.id}/youtube/token.json`])

    if (deleteError) {
      console.error("[YouTube Disconnect] Token delete error:", deleteError.message)
    }

    // Update social_connections to mark as disconnected
    const { error: updateError } = await serviceClient
      .from("social_connections")
      .update({ connected: false, connected_at: null })
      .eq("publisher_id", user.id)
      .eq("platform", "youtube")

    if (updateError) {
      console.error("[YouTube Disconnect] social_connections update error:", updateError.message)
    }

    return NextResponse.json({ message: "YouTube disconnected successfully" })
  } catch (err) {
    console.error("[YouTube Disconnect] Error:", err)
    return NextResponse.json({ error: (err as Error).message }, { status: 500 })
  }
}
