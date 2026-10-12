import { cache } from 'react'
import { createClient } from '@/lib/supabase/server'

/**
 * ENG-1219 — the signed-in user, read once per server render.
 *
 * A workspace page used to ask Supabase Auth who the user is three or four times for one request:
 * the layout, the page, and the tab title (`generateMetadata`) each called `auth.getUser()` on their
 * own client. They all run inside the same request, so they now share this one call (React `cache`
 * is scoped to a single request; nothing is shared between users or requests).
 *
 * Same check as before: `getUser()` asks the Auth server, it does not trust the cookie on its own.
 * Server components only. Route handlers and server actions should keep calling `getUser()` themselves.
 */
export const getRequestAuth = cache(async () => {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return { supabase, user }
})
