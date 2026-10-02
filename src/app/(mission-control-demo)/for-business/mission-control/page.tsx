import type { Metadata } from 'next'
import { MissionControlDemo } from '@/components/mission-control-demo/MissionControlDemo'

const title = 'Mission Control preview: A47 Media'
const description =
  'A month with a sample company in about three minutes: A47 learns how you write, reads the news in your industry every morning and drafts the posts your customers will care about.'

// A link BD sends to prospects. It is public but unlisted: not in the nav or the sitemap, and not indexed.
// Mission Control itself stays staff-only (/mission-control/**).
export const metadata: Metadata = {
  metadataBase: new URL('https://a47media.com'),
  title,
  description,
  alternates: { canonical: '/for-business/mission-control' },
  robots: { index: false, follow: false },
  openGraph: { title, description, type: 'website', locale: 'en_US', siteName: 'A47 Media' },
}

export default function MissionControlPreviewPage() {
  return <MissionControlDemo />
}
