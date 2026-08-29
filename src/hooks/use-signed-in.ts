'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'

/**
 * Is there a Supabase session in this browser?
 *
 * Returns `null` until the answer is known, so callers can render the signed-out
 * default first and swap once resolved — never a flash of the signed-in variant at
 * a signed-out visitor.
 *
 * Deliberately client-side. The marketing pages are statically rendered; reading
 * cookies from their server layout to answer this would opt the whole marketing
 * tree into per-request rendering for one button's label. `getSession()` reads the
 * cookie store rather than calling the auth server — fine here because nothing is
 * gated on the result, it only chooses link text. Anything that grants access must
 * verify server-side instead.
 */
export function useSignedIn(): boolean | null {
  const [signedIn, setSignedIn] = useState<boolean | null>(null)

  useEffect(() => {
    const supabase = createClient()
    let active = true

    supabase.auth.getSession().then(({ data }) => {
      if (active) setSignedIn(Boolean(data.session))
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setSignedIn(Boolean(session))
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  return signedIn
}
