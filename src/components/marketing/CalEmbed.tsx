'use client'

import Cal from '@calcom/embed-react'

export function CalEmbed() {
  return (
    <div className="w-full min-h-[600px]">
      <Cal
        calLink="andreteow-a47/product-consultation"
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
          <a href="mailto:info@a47media.com">info@a47media.com</a>
        </p>
      </noscript>
    </div>
  )
}
