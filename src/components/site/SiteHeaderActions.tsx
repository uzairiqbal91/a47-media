'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

// The header's right side. On /ads the page has one job, so the header carries one thing: the
// samples form (copy v2 §10, Fish). Everywhere else: Sign in and Start free for the creator suite.
export function SiteHeaderActions() {
  const pathname = usePathname()
  if (pathname?.startsWith('/ads')) {
    return (
      <div className="actions">
        <a className="pill sm" href="#get-samples">Get 5 free sample ads</a>
      </div>
    )
  }
  return (
    <div className="actions">
      <Link className="textlink signin" href="/auth/login">Sign in</Link>
      <Link className="pill sm" href="/auth/sign-up">Start free</Link>
    </div>
  )
}
