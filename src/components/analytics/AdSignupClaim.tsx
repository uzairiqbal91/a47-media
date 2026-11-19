'use client'

import { useEffect } from 'react'
import { AD_CLICK_COOKIE } from '@/lib/analytics/openai-ads'

/**
 * ENG-2212 — in the signed-in app, a browser holding a ChatGPT ad click hands it to the server once.
 * The server decides whether the account is a new sign-up from that click and clears the cookie.
 */
export function AdSignupClaim() {
  useEffect(() => {
    if (!document.cookie.split('; ').some((c) => c.startsWith(`${AD_CLICK_COOKIE}=`))) return
    void fetch('/api/attribution/claim', { method: 'POST', credentials: 'same-origin' }).catch(() => {})
  }, [])

  return null
}
