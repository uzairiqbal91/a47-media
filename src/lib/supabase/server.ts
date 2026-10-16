import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { cache } from 'react'

export { createServiceClient } from './service'

/** Share the verified identity within a Server Component request, never across requests. */
export const getRequestUser = cache(async () => {
  const supabase = await createClient()
  return supabase.auth.getUser()
})

export async function createClient() {
  const cookieStore = await cookies()

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          for (const { name, value, options } of cookiesToSet) {
            try {
              cookieStore.set(name, value, options)
            } catch {
              // A Server Component cannot set cookies; the middleware refreshes the session first.
            }
          }
        },
      },
    }
  )
}
