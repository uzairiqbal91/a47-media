import { renderSiteOgImage, SITE_OG_SIZE, SITE_OG_CONTENT_TYPE } from '@/lib/og/site-og-image'
import { SITE_OG_IMAGE } from '@/lib/seo/site'

// App-wide default share card: the homepage, the site pages and the app. Pages that set their own
// `openGraph` list it explicitly via SITE_OG_IMAGE (src/lib/seo/site.ts). Node runtime: the card
// reads its stills from public/landing. The (marketing) group keeps the old newsroom card; its
// pages all redirect to / now.
export const alt = SITE_OG_IMAGE.alt
export const size = SITE_OG_SIZE
export const contentType = SITE_OG_CONTENT_TYPE

export default function OpenGraphImage() {
  return renderSiteOgImage()
}
