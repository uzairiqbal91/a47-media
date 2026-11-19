'use client'

import { useEffect } from 'react'
import {
  AD_CLICK_COOKIE,
  AD_CLICK_MAX_AGE_SECONDS,
  adClickFromSearchParams,
  encodeAdClick,
} from '@/lib/analytics/openai-ads'

/**
 * ENG-2212 — remembers a ChatGPT ad click (the landing URL carries `oppref` or a chatgpt
 * `utm_source`) in a first-party cookie for 30 days. The latest click wins. The signed-in app later
 * hands it to `/api/attribution/claim` (see `AdSignupClaim`).
 */
export function AdClickCapture() {
  useEffect(() => {
    const click = adClickFromSearchParams(new URLSearchParams(window.location.search), window.location.pathname)
    if (!click) return
    const secure = window.location.protocol === 'https:' ? '; Secure' : ''
    document.cookie = `${AD_CLICK_COOKIE}=${encodeAdClick(click)}; Max-Age=${AD_CLICK_MAX_AGE_SECONDS}; Path=/; SameSite=Lax${secure}`
  }, [])

  return null
}
