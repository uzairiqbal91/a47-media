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
      .download(`${user.id}/instagram/token.json`)

    if (tokenError) {
      return NextResponse.json({ accounts: [] })
    }

    const token_data = JSON.parse(await tokenData.text())
    const pages = Array.isArray(token_data.pages) ? token_data.pages : []

    const accounts = pages
      .filter((p: any) => p.instagram_account_id)
      .map((p: any) => ({
        instagram_account_id: p.instagram_account_id,
        page_name: p.page_name,
      }))

    return NextResponse.json({ accounts })
  } catch (err) {
    console.error("[Instagram Accounts] Error:", err)
    return NextResponse.json({ error: (err as Error).message }, { status: 500 })
  }
}

