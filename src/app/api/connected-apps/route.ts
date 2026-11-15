import { NextResponse } from 'next/server'
import { listConnectedApps } from '@/lib/mcp/oauth/store'
import { registeredAppLabel } from '@/lib/mcp/oauth/redirect'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/**
 * ENG-1986: the apps (Claude, ChatGPT, Cursor…) connected to the signed-in person's account through
 * MCP sign-in. Only their own. Everyone may see and disconnect theirs, review-only clients included
 * (Andre, 14 Nov): disconnecting only removes access.
 */
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const apps = await listConnectedApps(user.id, registeredAppLabel)
    return NextResponse.json({ apps })
  } catch (error) {
    console.error('[connected-apps] list failed', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Could not load connected apps. Try again.' }, { status: 500 })
  }
}
