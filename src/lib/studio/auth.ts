/**
 * Route authorization for Studio (ENG-721): staff only, admin for settings.
 *
 * Mirrors /api/workspaces: user client for `auth.getUser` and the `is_staff` RPC, service client
 * for every read and write after that (Studio rows are staff-shared, not owner-scoped).
 */

import { NextResponse } from 'next/server'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { createClient, createServiceClient } from '@/lib/supabase/server'

export interface StudioActor {
  user: User
  service: SupabaseClient<Database>
  isAdmin: boolean
}

export function isStudioAdmin(userId: string): boolean {
  const adminIds = (process.env.ADMIN_USER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return adminIds.includes(userId)
}

export async function requireStudioStaff(): Promise<{ actor: StudioActor; error: null } | { actor: null; error: NextResponse }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { actor: null, error: NextResponse.json({ error: 'Please sign in.' }, { status: 401 }) }

  const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', { uid: user.id })
  if (staffError) return { actor: null, error: NextResponse.json({ error: 'Could not verify access.' }, { status: 500 }) }
  if (!isStaff) return { actor: null, error: NextResponse.json({ error: 'Studio is for the A47 team only.' }, { status: 403 }) }

  const service = await createServiceClient()
  return { actor: { user, service, isAdmin: isStudioAdmin(user.id) }, error: null }
}
