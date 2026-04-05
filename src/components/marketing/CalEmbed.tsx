'use client'

import Cal from '@calcom/embed-react'

export function CalEmbed() {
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
