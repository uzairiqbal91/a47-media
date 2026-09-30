import { NextResponse } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET, downloadTokenData } from "@/lib/social/oauth-tokens-storage"
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export async function DELETE() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const externalDenial = await forbidExternalUser(user.id)
    if (externalDenial) return externalDenial

    const serviceClient = await createServiceClient()

    // Best-effort token revocation with X
    try {
      const tokens = await downloadTokenData(serviceClient, user.id, "x")
      if (tokens.access_token) {
        const credentials = Buffer.from(
          `${process.env.X_CLIENT_ID!}:${process.env.X_CLIENT_SECRET!}`
        ).toString("base64")

        await fetch("https://api.twitter.com/2/oauth2/revoke", {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Authorization: `Basic ${credentials}`,
          },
          body: new URLSearchParams({
            token: String(tokens.access_token),
            token_type_hint: "access_token",
          }).toString(),
        })
      }
    } catch {
      // Best effort — don't fail disconnect if revocation fails
    }

    // Delete stored OAuth tokens
    const { error: deleteError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .remove([`${user.id}/x/token.json`])

    if (deleteError) {
      console.error("[X Disconnect] Token delete error:", deleteError.message)
    }

    // Update social_connections to mark as disconnected
    // Personal scope only — see the note in /api/linkedin/disconnect. A missing
    // client_workspace_id predicate would disconnect every client's X account.
    const { error: updateError } = await serviceClient
      .from("social_connections")
      .update({ connected: false, connected_at: null })
      .eq("publisher_id", user.id)
      .eq("platform", "x")
      .is("client_workspace_id", null)

    if (updateError) {
      console.error("[X Disconnect] social_connections update error:", updateError.message)
    }

    return NextResponse.json({ message: "X disconnected successfully" })
  } catch (err) {
    console.error("[X Disconnect] Error:", err)
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}
