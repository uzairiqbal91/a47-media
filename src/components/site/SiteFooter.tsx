import Link from 'next/link'
import { SocialLinks, Wordmark } from '@/components/landing/LandingMarks'
import { isPricingPageEnabled } from '@/lib/site/pricing-page'
import { SiteFooterClip } from './SiteFooterClip'
import { SiteFooterSoon } from './SiteFooterSoon'

// The landing's footer for the content pages, the same as the live landing (Fish, 19 Oct: "follow it
// exactly"): its clip as the ground (SiteFooterClip), the masthead with the social icons, Company and
// Legal. Instagram, TikTok and X stay "coming soon"; SiteFooterSoon gives them the landing's toast.
// LinkedIn is a real link. No newsletter signup. No Use cases or Product column (Fish, 9 Oct).
export const FOOTER_COLUMNS: { heading: string; links: { label: string; href: string }[] }[] = [
  {
    heading: 'Company',
    links: [
      { label: 'About us', href: '/about-us' },
      { label: 'Showcase', href: '/showcase' },
      { label: 'Contact', href: '/contact' },
      // ENG-1811: the ad-testing studio's lead page (Andre, 1 Nov: linked in the footer, indexed).
      { label: 'Video ads for e-commerce', href: '/ads' },
      // ENG-2143: A47 inside Claude and ChatGPT (Andre, 17 Nov: footer and a homepage banner, not the header).
      { label: 'A47 for Claude and ChatGPT', href: '/mcp' },
      // ENG-2298, ENG-2304: the A47 Media API and MCP for developers and agents (Andre, 23 Nov: footer link).
      { label: 'Developers', href: '/developers' },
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

// Pricing joins the Company column once /pricing is switched on (ENG-1301, Fish 13 Oct: footer only).
export function footerColumns(pricing = isPricingPageEnabled()) {
  if (!pricing) return FOOTER_COLUMNS
  return FOOTER_COLUMNS.map((col) =>
    col.heading === 'Company' ? { ...col, links: [...col.links, { label: 'Pricing', href: '/pricing' }] } : col,
  )
}

export function SiteFooter() {
  return (
    <footer className="foot">
      <div className="foot-media" aria-hidden="true">
        <SiteFooterClip />
      </div>
      <div className="foot-ghost" aria-hidden="true"><Wordmark decorative /></div>
      <div className="wrap foot-grid">
        <div className="masthead">
          <Link className="wordmark" href="/"><Wordmark /></Link>
          <p className="cright">Copyright © 2026 A47 Media<br />All rights reserved.</p>
          <SocialLinks />
        </div>
        {footerColumns().map((col) => (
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
      {/* Fish, 19 Oct: no newsletter signup, as on the landing. The rule and the room for the ghost wordmark stay. */}
      <div className="wrap foot-base" aria-hidden="true"></div>
      <SiteFooterSoon />
    </footer>
  )
}
