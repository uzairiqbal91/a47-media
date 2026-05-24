import { renderHeroOgImage, OG_ALT, OG_SIZE, OG_CONTENT_TYPE } from '@/lib/og/hero-og-image'

// Marketing-wide OG card. Shares one renderer with the app-root route so the
// social card is identical everywhere — see src/lib/og/hero-og-image.tsx.
export const runtime = 'edge'
export const alt = OG_ALT
export const size = OG_SIZE
export const contentType = OG_CONTENT_TYPE

export default function OpenGraphImage() {
  return renderHeroOgImage()
}
