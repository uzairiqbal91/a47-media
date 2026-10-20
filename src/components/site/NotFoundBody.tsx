import Link from 'next/link'
import { NOT_FOUND_ACTIONS, NOT_FOUND_COPY } from './not-found-content'

// "404" with the landing's Markhor clip (Seedance 2.0, a real A47 output) showing through the
// numerals, then Fish's headline, one line and the buttons for who is looking.
export function NotFoundBody({ signedIn }: { signedIn: boolean }) {
  const actions = signedIn ? NOT_FOUND_ACTIONS.signedIn : NOT_FOUND_ACTIONS.signedOut
  return (
    <div className="wrap nf">
      <p className="nf-num" aria-hidden="true">404</p>
      <h1>{NOT_FOUND_COPY.headline}</h1>
      <p className="lede">{NOT_FOUND_COPY.body}</p>
      <div className="ctas">
        {actions.map((a) => (
          <Link key={a.href} className={a.primary ? 'pill' : 'pill ghost'} href={a.href}>
            {a.label}
          </Link>
        ))}
      </div>
    </div>
  )
}
