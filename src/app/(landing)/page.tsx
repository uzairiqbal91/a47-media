import type { Metadata } from 'next'
import { Landing } from '@/components/landing/Landing'
import { isPricingPageEnabled } from '@/lib/site/pricing-page'

const title = 'A47 Media: Create any video, image or voiceover you can imagine'
const description =
  'Make AI video, images and voice from one sentence. Start from a real example and its recipe, change a few words and create.'

export const metadata: Metadata = {
  metadataBase: new URL('https://a47media.com'),
  title,
  description,
  alternates: { canonical: '/' },
  openGraph: { title, description, type: 'website', locale: 'en_US', siteName: 'A47 Media' },
  twitter: { card: 'summary_large_image', title, description },
}

export default function HomePage() {
  return <Landing showPricing={isPricingPageEnabled()} />
}
