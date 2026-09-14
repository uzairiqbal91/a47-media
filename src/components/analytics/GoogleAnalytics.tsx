import Script from 'next/script'
import { GA_MEASUREMENT_ID, isGoogleAnalyticsEnabled } from '@/lib/analytics/gtag'
import { AnalyticsListeners } from './AnalyticsListeners'

/**
 * Loads the Google tag on the live site only. Page views (including client-side route changes)
 * come from GA's own enhanced measurement; named events go through `lib/analytics/gtag`.
 */
export function GoogleAnalytics() {
  if (!isGoogleAnalyticsEnabled()) return null

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`}
        strategy="afterInteractive"
      />
      <Script id="ga-init" strategy="afterInteractive">{`
window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${GA_MEASUREMENT_ID}');
`}</Script>
      <AnalyticsListeners />
    </>
  )
}
