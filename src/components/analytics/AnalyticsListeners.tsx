'use client'

import { useEffect } from 'react'
import {
  GA_AUTH_EVENT_COOKIE,
  contactMethodForHref,
  decodeAuthEvent,
  trackEvent,
} from '@/lib/analytics/gtag'

function readCookie(name: string): string | undefined {
  const entry = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : undefined
}

/**
 * Two signals the tag cannot see on its own: the login / sign_up the OAuth callback left in a
 * cookie, and clicks on the "contact us" links (mailto + cal.com), reported as `contact_request`.
 */
export function AnalyticsListeners() {
  useEffect(() => {
    const authEvent = decodeAuthEvent(readCookie(GA_AUTH_EVENT_COOKIE))
    if (authEvent) {
      document.cookie = `${GA_AUTH_EVENT_COOKIE}=; Max-Age=0; Path=/`
      trackEvent(authEvent.name, { method: authEvent.method })
    }

    const onClick = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
      const method = contactMethodForHref(anchor?.getAttribute('href'))
      if (method) trackEvent('contact_request', { method })
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [])

  return null
}
