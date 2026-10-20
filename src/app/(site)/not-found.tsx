import { NotFoundBody } from '@/components/site/NotFoundBody'
import { NOT_FOUND_METADATA } from '@/components/site/not-found-content'
import { isNotFoundSignedIn } from '@/components/site/not-found-session'
import '@/components/site/not-found.css'

// notFound() thrown under the site layout (pricing, while that page is off).
// The layout already supplies the header, footer, skip link and .site-r5.
export const metadata = NOT_FOUND_METADATA

export default async function SiteNotFound() {
  const signedIn = await isNotFoundSignedIn()
  return <NotFoundBody signedIn={signedIn} />
}
