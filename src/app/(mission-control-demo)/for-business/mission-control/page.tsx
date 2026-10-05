import type { Metadata } from 'next'
import { MissionControlDemo } from '@/components/mission-control-demo/MissionControlDemo'

const title = 'Mission Control preview: A47 Media'
const description =
  'A month with a sample company in about three minutes: A47 learns how you write, reads the news in your industry every morning and drafts the posts your customers will care about.'

// Public preview (ENG-950): unmapped dashboard users land here when they click Mission Control.
// Not in the marketing sitemap. The live workbench stays /mission-control for staff and allowlisted clients.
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
