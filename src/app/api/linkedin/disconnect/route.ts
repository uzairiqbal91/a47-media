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

    // Best-effort: delete stored token
    try {
      await serviceClient.storage
        .from(OAUTH_TOKENS_BUCKET)
        .remove([`${user.id}/linkedin/token.json`])
    } catch {
      // best-effort
    }

    await serviceClient
      .from("social_connections")
      .update({ connected: false, connected_at: null, expires_at: null })
      .eq("publisher_id", user.id)
      .eq("platform", "linkedin")

    return NextResponse.json({ message: "LinkedIn disconnected successfully" })
  } catch (err) {
    console.error("[LinkedIn Disconnect] Error:", err)
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}

