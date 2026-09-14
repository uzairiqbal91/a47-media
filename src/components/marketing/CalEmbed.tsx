'use client'

import { useEffect } from 'react'
import Cal, { getCalApi } from '@calcom/embed-react'
import { trackEvent } from '@/lib/analytics/gtag'

export function CalEmbed() {
  useEffect(() => {
    let cancelled = false
    let cal: Awaited<ReturnType<typeof getCalApi>> | undefined
    const onBooked = () => trackEvent('demo_booked', { method: 'cal_embed' })
    void getCalApi().then((api) => {
      if (cancelled) return
      cal = api
      cal('on', { action: 'bookingSuccessfulV2', callback: onBooked })
    })
    return () => {
      cancelled = true
      cal?.('off', { action: 'bookingSuccessfulV2', callback: onBooked })
    }
  }, [])

  return (
    <div className="w-full min-h-[600px]">
      <Cal
        calLink="alirizvi-a47/30min"
        config={{
          layout: 'month_view',
        }}
        style={{
          width: '100%',
          height: '100%',
          minHeight: '600px',
        }}
      />
      <noscript>
        <p>
          Unable to load booking calendar. Please email{' '}
          <a href="mailto:ali@a47.ae">ali@a47.ae</a>
        </p>
      </noscript>
    </div>
  )
}
