import type { Metadata } from 'next'
import { SITE_OG_IMAGE } from '@/lib/seo/site'
import { MissionControlDemo } from '@/components/mission-control-demo/MissionControlDemo'

const title = 'Mission Control preview: A47 Media'
const description =
  'A month with a sample company in about three minutes: A47 learns how you write, reads the news in your industry every morning and drafts the posts your customers will care about.'

// Public preview (ENG-950): unmapped dashboard users land here when they click Mission Control, and
// non-staff who open /mission-control are sent here. It sits outside mission-control/(staff), so no sign-in.
// Not in the marketing sitemap. /for-business/mission-control redirects here (next.config.js).
export const metadata: Metadata = {
  metadataBase: new URL('https://a47media.com'),
  title,
  description,
  alternates: { canonical: '/mission-control/demo' },
  robots: { index: false, follow: false },
  openGraph: { title, description, type: 'website', locale: 'en_US', siteName: 'A47 Media', images: [SITE_OG_IMAGE] },
}

export default function MissionControlPreviewPage() {
  return <MissionControlDemo />
}
