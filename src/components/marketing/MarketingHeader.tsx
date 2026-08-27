'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSignedIn } from '@/hooks/use-signed-in'
import { ChevronDown, Menu, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CAL_BOOKING_URL, AGENTS, SOLUTIONS, DEEP_AGENT_SLUGS } from './editorial/constants'

const NAV = [
  { label: 'How it works', href: '/how-it-works' as const, kind: 'link' as const },
  { label: 'Solutions', href: '/solutions' as const, kind: 'dropdown' as const },
  { label: 'Customers', href: '/customers' as const, kind: 'link' as const },
  { label: 'Company', href: '/company' as const, kind: 'link' as const },
]

export function MarketingHeader() {
  const pathname = usePathname()
  // `null` until resolved — the button reads "Sign in" in the meantime, which is the
  // correct label for the visitor who has no session and the harmless one for the
  // visitor who does (the login page already forwards a signed-in user to /dashboard).
  const signedIn = useSignedIn()
  const [solutionsOpen, setSolutionsOpen] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const leaveTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const headerRef = useRef<HTMLElement>(null)

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setSolutionsOpen(false)
        setMobileOpen(false)
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [])

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setSolutionsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  // Close menus on route change
  useEffect(() => {
    setSolutionsOpen(false)
    setMobileOpen(false)
  }, [pathname])

  const onEnter = useCallback(() => {
    if (leaveTimeout.current) {
      clearTimeout(leaveTimeout.current)
      leaveTimeout.current = null
    }
    setSolutionsOpen(true)
  }, [])

  const onLeave = useCallback(() => {
    leaveTimeout.current = setTimeout(() => setSolutionsOpen(false), 180)
  }, [])

  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname.startsWith(href)

  return (
    <header
      ref={headerRef}
      className="sticky top-0 z-50 border-b border-editorial-rule bg-editorial-bg/85 backdrop-blur-md"
    >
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
          {NAV.map((item) => {
            if (item.kind === 'dropdown') {
              return (
                <div
                  key={item.label}
                  className="relative"
                  onMouseEnter={onEnter}
                  onMouseLeave={onLeave}
                >
                  <button
                    type="button"
                    aria-expanded={solutionsOpen}
                    aria-haspopup="menu"
                    className={cn(
                      'flex items-center gap-1 font-editorial-sans text-[15px] font-medium underline-offset-[6px] decoration-2 transition-colors hover:underline hover:decoration-editorial-rust',
                      isActive(item.href)
                        ? 'text-editorial-ink'
                        : 'text-editorial-ink/70 hover:text-editorial-ink',
                    )}
                  >
                    {item.label}
                    <ChevronDown
                      size={14}
                      className={cn(
                        'transition-transform duration-150',
                        solutionsOpen && 'rotate-180',
                      )}
                      aria-hidden
                    />
                  </button>
                  {solutionsOpen && (
                    <div
                      role="menu"
                      className="absolute left-1/2 top-full mt-3 w-[320px] -translate-x-1/2 overflow-hidden rounded-sm border border-editorial-rule bg-editorial-bg shadow-lg"
                      onMouseEnter={onEnter}
                      onMouseLeave={onLeave}
                    >
                      <ul className="flex flex-col">
                        {SOLUTIONS.map((sol) => (
                          <li key={sol.slug}>
                            <Link
                              href={`/solutions/${sol.slug}`}
                              role="menuitem"
                              className="flex flex-col gap-1 border-b border-editorial-rule px-5 py-4 transition-colors last:border-b-0 hover:bg-editorial-callout"
                            >
                              <span className="font-editorial-serif text-lg text-editorial-ink">
                                {sol.name}
                              </span>
                              <span className="font-editorial-sans text-[13px] leading-snug text-editorial-muted">
                                {sol.blurb.split('. ')[0]}.
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )
            }
            return (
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
            )
          })}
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
              {NAV.filter((n) => n.kind === 'link').map((item) => (
                <li key={item.label}>
                  <Link
                    href={item.href}
                    className="block py-4 font-editorial-serif text-xl text-editorial-ink"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
              <li className="py-4">
                <p className="mb-3 font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-muted">
                  Solutions
                </p>
                <ul className="flex flex-col gap-3">
                  {SOLUTIONS.map((sol) => (
                    <li key={sol.slug}>
                      <Link
                        href={`/solutions/${sol.slug}`}
                        className="block font-editorial-serif text-lg text-editorial-ink"
                      >
                        {sol.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </li>
              <li className="py-4">
                <p className="mb-3 font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-muted">
                  Six agents
                </p>
                <ul className="grid grid-cols-2 gap-3">
                  {AGENTS.map((a) => (
                    <li key={a.slug}>
                      <Link
                        href={
                          DEEP_AGENT_SLUGS.has(a.slug)
                            ? `/how-it-works/${a.slug}`
                            : '/how-it-works'
                        }
                        className="block font-editorial-serif text-base text-editorial-ink"
                      >
                        {a.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </li>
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
