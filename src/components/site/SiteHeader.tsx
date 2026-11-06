import Link from 'next/link'
import { Wordmark } from '@/components/landing/LandingMarks'
import { SiteHeaderActions } from './SiteHeaderActions'

// The landing's header for the content pages: logo, Sign in, Start free. No section links
// (Landing-Design-Decisions §4). Signed in (the 404 knows, ENG-1410), the logo stands alone.
// On /ads the actions are the one samples button (SiteHeaderActions).
export function SiteHeader({ signedIn = false }: { signedIn?: boolean }) {
  return (
    <header className="wrap nav">
      <Link className="wordmark" href="/"><Wordmark /></Link>
      {!signedIn && <SiteHeaderActions />}
    </header>
  )
}
