import Link from 'next/link'
import {
  ALI_EMAIL,
  A47_LINKEDIN_URL,
  A47_NEWS_URL,
  AGENTS,
  CAL_BOOKING_URL,
  SOLUTIONS,
  DEEP_AGENT_SLUGS,
} from './editorial/constants'

// Footer hiring nudge — flip to false when not actively hiring.
const IS_HIRING = true

export function MarketingFooter() {
  return (
    <footer className="border-t border-editorial-rule bg-editorial-bg">
      <div className="mx-auto max-w-6xl px-6 py-16 sm:px-8 lg:px-10 lg:py-20">
        <div className="grid grid-cols-2 gap-10 md:grid-cols-4 md:gap-12">
          <FooterCol heading="About">
            <FooterLink href="/company">A47 Media</FooterLink>
            <li>
              <a
                href={A47_NEWS_URL}
                target="_blank"
                rel="noopener noreferrer"
                title="Live now, the newsroom updates continuously"
                className="inline-flex items-center gap-2 font-editorial-sans text-[14px] text-editorial-ink/75 transition-colors hover:text-editorial-ink"
              >
                A47 News (a47news.ai)
                <span aria-hidden="true" className="relative inline-flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full motion-safe:animate-ping rounded-full bg-editorial-rust opacity-75" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-editorial-rust" />
                </span>
                <span className="sr-only">(live)</span>
              </a>
            </li>
            <FooterLink href="/customers">Customers</FooterLink>
            <FooterLink href="/investors">For investors</FooterLink>
            {IS_HIRING && (
              <li>
                <Link
                  href="/company"
                  className="font-editorial-sans text-[14px] font-medium text-editorial-rust transition-colors hover:text-editorial-rust-hover"
                >
                  We&apos;re hiring &rarr;
                </Link>
              </li>
            )}
          </FooterCol>

          <FooterCol heading="Solutions">
            {SOLUTIONS.map((sol) => (
              <FooterLink key={sol.slug} href={`/solutions/${sol.slug}`}>
                {sol.name}
              </FooterLink>
            ))}
          </FooterCol>

          <FooterCol heading="How A47 works">
            <FooterLink href="/how-it-works">Overview</FooterLink>
            {AGENTS.map((a) => (
              <FooterLink
                key={a.slug}
                href={
                  DEEP_AGENT_SLUGS.has(a.slug)
                    ? `/how-it-works/${a.slug}`
                    : '/how-it-works'
                }
              >
                {a.name}
              </FooterLink>
            ))}
          </FooterCol>

          <FooterCol heading="Connect">
            <FooterLink href={`mailto:${ALI_EMAIL}`}>{ALI_EMAIL}</FooterLink>
            <FooterLink href={CAL_BOOKING_URL} external>
              Book a pilot
            </FooterLink>
            <FooterLink href={A47_LINKEDIN_URL} external>
              LinkedIn
            </FooterLink>
            <FooterLink href="/contact">Contact</FooterLink>
          </FooterCol>
        </div>

        <div className="mt-16 grid grid-cols-1 gap-6 border-t border-editorial-rule pt-10 md:grid-cols-2">
          <div className="font-editorial-sans text-[13px] leading-relaxed text-editorial-muted">
            <p className="font-medium uppercase tracking-[0.16em] text-editorial-ink/70">
              Headquarters
            </p>
            <p className="mt-1">Building 3, Dubai Media City, Dubai, UAE</p>
          </div>
          <div className="font-editorial-sans text-[13px] leading-relaxed text-editorial-muted">
            <p className="font-medium uppercase tracking-[0.16em] text-editorial-ink/70">
              Engineering
            </p>
            <p className="mt-1">Level 8, Bangunan AICB, Kuala Lumpur, Malaysia</p>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start gap-3 border-t border-editorial-rule pt-8 font-editorial-sans text-[13px] text-editorial-muted md:flex-row md:items-center md:justify-between">
          <p>&copy; 2026 A47 Media</p>
          <div className="flex items-center gap-6">
            <Link
              href="/privacy-policy"
              className="hover:text-editorial-ink"
            >
              Privacy Policy
            </Link>
            <Link
              href="/terms-of-service"
              className="hover:text-editorial-ink"
            >
              Terms of Service
            </Link>
          </div>
        </div>
      </div>
    </footer>
  )
}

function FooterCol({
  heading,
  children,
}: {
  heading: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-3">
      <h4 className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-ink">
        {heading}
      </h4>
      <ul className="flex flex-col gap-2.5">{children}</ul>
    </div>
  )
}

function FooterLink({
  href,
  children,
  external,
}: {
  href: string
  children: React.ReactNode
  external?: boolean
}) {
  if (external) {
    return (
      <li>
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-editorial-sans text-[14px] text-editorial-ink/75 transition-colors hover:text-editorial-ink"
        >
          {children}
        </a>
      </li>
    )
  }
  return (
    <li>
      <Link
        href={href}
        className="font-editorial-sans text-[14px] text-editorial-ink/75 transition-colors hover:text-editorial-ink"
      >
        {children}
      </Link>
    </li>
  )
}
