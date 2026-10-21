import Link from 'next/link'
import { Wordmark } from '@/components/landing/LandingMarks'

// The landing's header for the content pages: logo, Sign in, Start free. No section links
// (Landing-Design-Decisions §4). Signed in (the 404 knows, ENG-1410), the logo stands alone.
export function SiteHeader({ signedIn = false }: { signedIn?: boolean }) {
  return (
    <header className="wrap nav">
      <Link className="wordmark" href="/"><Wordmark /></Link>
      {!signedIn && (
        <div className="actions">
          <Link className="textlink signin" href="/auth/login">Sign in</Link>
          <Link className="pill sm" href="/auth/sign-up">Start free</Link>
        </div>
      )}
    </header>
  )
}
