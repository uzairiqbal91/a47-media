import { fraunces } from './fonts'
import { SiteHeader } from '@/components/site/SiteHeader'
import { SiteFooter } from '@/components/site/SiteFooter'
import { NotFoundBody } from '@/components/site/NotFoundBody'
import { NOT_FOUND_METADATA } from '@/components/site/not-found-content'
import { isNotFoundSignedIn } from '@/components/site/not-found-session'
import '@/components/site/site.css'
import '@/components/site/not-found.css'

// Unmatched URLs have no parent chrome, so this boundary draws the site header
// and footer itself. Next.js still answers with HTTP 404 and a noindex tag.
// A route that already has the site layout uses (site)/not-found instead, so
// the header and footer are not drawn twice.
export const metadata = NOT_FOUND_METADATA

export default async function NotFound() {
  const signedIn = await isNotFoundSignedIn()
  return (
    // `theme-site` (D2) on a wrapper, so site.css's own variables on .site-r5 still win inside it.
    <div className={`${fraunces.variable} theme-site`}>
      <div className="site-r5">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:z-[100] focus:m-2 focus:inline-block focus:self-start focus:rounded-control focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
        >
          Skip to content
        </a>
        <SiteHeader signedIn={signedIn} />
        <main id="main-content">
          <NotFoundBody signedIn={signedIn} />
        </main>
        <SiteFooter />
      </div>
    </div>
  )
}
