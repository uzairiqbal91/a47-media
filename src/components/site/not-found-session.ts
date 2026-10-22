import { unstable_rethrow } from 'next/navigation'
import { getRequestUser } from '@/lib/supabase/server'

// Signed-in state for the 404. A Supabase outage falls back to signed out.
// Framework control-flow errors (static bailout, redirect) must keep propagating
// or the page can be cached as signed out for everyone.
export async function isNotFoundSignedIn(): Promise<boolean> {
  try {
    const { data } = await getRequestUser()
    return !!data.user
  } catch (error) {
    unstable_rethrow(error)
    return false
  }
}
