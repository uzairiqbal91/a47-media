import { renderHeroOgImage, OG_ALT, OG_SIZE, OG_CONTENT_TYPE } from '@/lib/og/hero-og-image'

// App-wide default OG card (dashboard and any non-marketing route). Shares one
// renderer with the marketing route so the social card stays in sync — replaces
// the former static opengraph-image.jpg. See src/lib/og/hero-og-image.tsx.
export const runtime = 'edge'
export const alt = OG_ALT
export const size = OG_SIZE
export const contentType = OG_CONTENT_TYPE

export default function OpenGraphImage() {
  return renderHeroOgImage()
}
