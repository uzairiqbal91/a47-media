import { NextResponse } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { downloadTokenData } from "@/lib/social/oauth-tokens-storage"

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const serviceClient = await createServiceClient()

    let token_data: Record<string, unknown>
    try {
      token_data = await downloadTokenData(serviceClient, user.id, "facebook")
    } catch {
      // Token not found — user needs to reconnect
      return NextResponse.json({ pages: [] })
    }
    const pages = ((token_data.pages ?? []) as Record<string, string>[]).map((p) => ({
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
