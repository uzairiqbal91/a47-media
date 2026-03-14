import { NextResponse } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { OAUTH_TOKENS_BUCKET } from "@/lib/social/oauth-tokens-storage"

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const serviceClient = await createServiceClient()

    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from(OAUTH_TOKENS_BUCKET)
      .download(`${user.id}/facebook/token.json`)

    if (tokenError || !tokenData) {
      // Token not found — user needs to reconnect
      return NextResponse.json({ pages: [] })
    }

    const token_data = JSON.parse(await tokenData.text())
    const pages = (token_data.pages ?? []).map((p: Record<string, string>) => ({
      page_id: p.page_id,
      page_name: p.page_name,
      category: p.category,
    }))

    return NextResponse.json({ pages })
  } catch (err) {
    console.error("[Facebook Pages] Error:", err)
    return NextResponse.json({ error: (err as Error).message }, { status: 500 })
  }
}
