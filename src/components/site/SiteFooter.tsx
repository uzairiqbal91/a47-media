import Link from 'next/link'
import { Wordmark } from '@/components/landing/LandingMarks'

// The landing's dark masthead for the content pages. It stands on the footer clip's still
// frame (no video, no newsletter: both need the landing runtime). Links go to real pages only,
// so the "coming soon" items and the social icons stay on the landing. No Use cases or Product
// column (Fish, 9 Oct: redundant).
export const FOOTER_COLUMNS: { heading: string; links: { label: string; href: string }[] }[] = [
  {
    heading: 'Company',
    links: [
      { label: 'About us', href: '/about-us' },
      { label: 'Contact', href: '/contact' },
    ],
  },
  {
    heading: 'Legal',
    links: [
      { label: 'Terms', href: '/terms-of-service' },
      { label: 'Privacy', href: '/privacy-policy' },
    ],
  },
]

export function SiteFooter() {
  return (
    <footer className="foot">
      <div className="foot-media" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element -- decorative ground, sized by CSS */}
        <img src="/landing/footer.jpg" alt="" loading="lazy" decoding="async" />
      </div>
      <div className="foot-ghost" aria-hidden="true"><Wordmark decorative /></div>
      <div className="wrap foot-grid">
        <div className="masthead">
          <Link className="wordmark" href="/"><Wordmark /></Link>
          <p className="cright">Copyright © 2026 A47 Media<br />All rights reserved.</p>
        </div>
        {FOOTER_COLUMNS.map((col) => (
          <nav className="col" key={col.heading} aria-label={col.heading}>
            <h2>{col.heading}</h2>
            <ul>
              {col.links.map((l) => (
                <li key={l.label}><Link href={l.href}>{l.label}</Link></li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
    </footer>
  )
}
