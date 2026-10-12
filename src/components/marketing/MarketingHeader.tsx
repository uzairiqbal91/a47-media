'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSignedIn } from '@/hooks/use-signed-in'
import { Menu, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CAL_BOOKING_URL } from './editorial/constants'

// Since ENG-1186 this header serves /about-us only (until Andre's About copy moves it to the
// landing look). How it works, Solutions and Customers redirect to /, so they're off the nav.
const NAV = [
  { label: 'About us', href: '/about-us' },
  { label: 'Contact', href: '/contact' },
] as const

export function MarketingHeader() {
  const pathname = usePathname()
  // `null` until resolved — the button reads "Sign in" in the meantime, which is the
  // correct label for the visitor who has no session and the harmless one for the
  // visitor who does (the login page already forwards a signed-in user to /dashboard).
  const signedIn = useSignedIn()
  const [mobileOpen, setMobileOpen] = useState(false)

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setMobileOpen(false)
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [])

  // Close menus on route change
  useEffect(() => {
    setMobileOpen(false)
  }, [pathname])

  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname.startsWith(href)

  return (
    <header className="sticky top-0 z-50 border-b border-editorial-rule bg-editorial-bg/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6 sm:px-8 lg:h-20 lg:px-10">
        {/* Logo / wordmark */}
        <Link
          href="/"
          aria-label="A47 Media, home"
          className="flex items-baseline gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-editorial-rust focus-visible:ring-offset-4 focus-visible:ring-offset-editorial-bg"
        >
          <span className="font-editorial-serif text-2xl font-medium tracking-tight text-editorial-ink lg:text-3xl">
            A47
          </span>
          <span className="font-editorial-sans text-sm font-medium uppercase tracking-[0.18em] text-editorial-muted">
            Media
          </span>
        </Link>

        {/* Desktop nav */}
        <nav className="hidden items-center gap-9 lg:flex" aria-label="Primary">
          {NAV.map((item) => (
            <Link
              key={item.label}
              href={item.href}
              className={cn(
                'font-editorial-sans text-[15px] font-medium underline-offset-[6px] decoration-2 transition-colors hover:underline hover:decoration-editorial-rust',
                isActive(item.href)
                  ? 'text-editorial-ink'
                  : 'text-editorial-ink/70 hover:text-editorial-ink',
              )}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        {/* Desktop right cluster: Sign in / Go to dashboard + paid-pilot CTA. */}
        <div className="hidden items-center gap-5 lg:flex">
          <Link
            href={signedIn ? '/dashboard' : '/auth/login'}
            className="font-editorial-sans text-[14px] font-medium text-editorial-ink/70 transition-colors hover:text-editorial-ink"
          >
            {signedIn ? 'Go to dashboard' : 'Sign in'}
          </Link>
          <a
            href={CAL_BOOKING_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center rounded-sm bg-editorial-rust px-5 py-2.5 font-editorial-sans text-[14px] font-medium text-white transition-colors hover:bg-editorial-rust-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-editorial-rust focus-visible:ring-offset-2 focus-visible:ring-offset-editorial-bg"
          >
            Book a pilot
          </a>
        </div>

        {/* Mobile actions: CTA stays visible (§5.7) + hamburger */}
        <div className="flex items-center gap-3 lg:hidden">
          <a
            href={CAL_BOOKING_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden min-h-[44px] sm:inline-flex items-center rounded-sm bg-editorial-rust px-3.5 py-2 font-editorial-sans text-[13px] font-medium text-white transition-colors hover:bg-editorial-rust-hover"
          >
            Book a pilot
          </a>
          <button
            type="button"
            aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((v) => !v)}
            className="flex h-11 w-11 items-center justify-center rounded-sm border border-editorial-rule text-editorial-ink hover:bg-editorial-callout"
          >
            {mobileOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </div>

      {/* Mobile menu */}
      {mobileOpen && (
        <div className="border-t border-editorial-rule bg-editorial-bg lg:hidden">
          <nav className="mx-auto max-w-6xl px-6 py-6 sm:px-8" aria-label="Mobile">
            <ul className="flex flex-col divide-y divide-editorial-rule">
              {NAV.map((item) => (
                <li key={item.label}>
                  <Link
                    href={item.href}
                    className="block py-4 font-editorial-serif text-xl text-editorial-ink"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-6 flex flex-col gap-3">
              <a
                href={CAL_BOOKING_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex w-full items-center justify-center rounded-sm bg-editorial-rust px-5 py-3.5 font-editorial-sans text-[15px] font-medium text-white"
              >
                Book a pilot
              </a>
              <Link
                href={signedIn ? '/dashboard' : '/auth/login'}
                className="inline-flex w-full items-center justify-center rounded-sm border border-editorial-rule px-5 py-3 font-editorial-sans text-[15px] font-medium text-editorial-ink"
              >
                {signedIn ? 'Go to dashboard' : 'Sign in'}
              </Link>
            </div>
          </nav>
        </div>
      )}
    </header>
  )
}
