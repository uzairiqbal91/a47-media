'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, Menu, X, ArrowRight } from 'lucide-react';
import { MobileMenu } from './MobileMenu';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type DropdownId = 'platform' | 'solutions' | null;

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

const platformColumns = [
  {
    card: {
      title: 'Content & Video',
      href: '/platform/content-video',
      bg: '#F4EDFF',
      image: '/marketing/illustrations/corecast-canvas-card.png',
      description: 'Every format from one input.',
    },
    links: [
      {
        title: 'Corecast',
        href: '/platform/content-video/corecast',
        description: 'Source monitoring',
      },
      {
        title: 'Canvas',
        href: '/platform/content-video/canvas',
        description: 'Content generation',
      },
    ],
  },
  {
    card: {
      title: 'Social Branding',
      href: '/platform/social-branding',
      bg: '#FFEEED',
      image: '/marketing/illustrations/imprint-resonance-card.png',
      description: 'Your brand on autopilot.',
    },
    links: [
      {
        title: 'Imprint',
        href: '/platform/social-branding/imprint',
        description: 'Brand voice learning',
      },
      {
        title: 'Resonance',
        href: '/platform/social-branding/resonance',
        description: 'Multi-platform distribution',
      },
    ],
  },
];

const solutionsCards = [
  {
    title: 'Media Publishing',
    href: '/solutions/media-publishing',
    bg: '#F4EDFF',
    image: '/marketing/illustrations/media-publishing-card.png',
    description: 'AI-powered newsrooms at scale',
  },
  {
    title: 'E-commerce & Retail',
    href: '/solutions/ecommerce-retail',
    bg: '#FFEEED',
    image: '/marketing/illustrations/ecommerce-retail-card.png',
    description: 'Your brand on autopilot.',
  },
  {
    title: 'Corporate & Enterprise',
    href: '/solutions/corporate-enterprise',
    bg: '#ECFEF9',
    image: '/marketing/illustrations/corporate-enterprise-card.png',
    description: 'Every channel, Zero bottleneck',
  },
];

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function MarketingHeader() {
  const pathname = usePathname();
  const [openDropdown, setOpenDropdown] = useState<DropdownId>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const leaveTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const headerRef = useRef<HTMLElement>(null);

  // Close dropdown on Escape
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpenDropdown(null);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Close dropdowns and mobile menu on breakpoint transitions
  useEffect(() => {
    const mql = window.matchMedia('(min-width: 1024px)');
    function handleChange() {
      setOpenDropdown(null);
      setMobileMenuOpen(false);
    }
    mql.addEventListener('change', handleChange);
    return () => mql.removeEventListener('change', handleChange);
  }, []);

  const handleMouseEnter = useCallback((id: DropdownId) => {
    if (leaveTimeout.current) {
      clearTimeout(leaveTimeout.current);
      leaveTimeout.current = null;
    }
    setOpenDropdown(id);
  }, []);

  const handleMouseLeave = useCallback(() => {
    leaveTimeout.current = setTimeout(() => {
      setOpenDropdown(null);
    }, 200);
  }, []);

  const isActive = (href: string) => pathname === href;

  return (
    <>
    <header
      ref={headerRef}
      className="sticky top-0 z-50 w-full backdrop-blur-[10px] bg-[rgba(255,255,255,0.9)]"
    >
      <div className="mx-auto flex h-[79px] items-center justify-between px-5 sm:px-8 md:px-12 lg:px-24">
        {/* ---- Logo ---- */}
        <Link href="/" className="flex items-center gap-[7px] p-[8px] shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/marketing/logos/a47-vector.svg" alt="A47" className="h-[21px] w-[55px]" />
          <span className="font-['Montserrat',sans-serif] text-[30px] font-semibold leading-[20px] tracking-[0.372px] text-marketing-navy">
            Media
          </span>
        </Link>

        {/* ---- Desktop Nav ---- */}
        <nav className="hidden lg:flex items-center gap-[45px]">
          {/* Platform dropdown trigger */}
          <div
            className="relative"
            onMouseEnter={() => handleMouseEnter('platform')}
            onMouseLeave={handleMouseLeave}
          >
            <button
              className={`flex items-center gap-1 rounded font-['Montserrat',sans-serif] text-[16px] font-semibold tracking-[0.1984px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red ${
                pathname.startsWith('/platform')
                  ? 'text-marketing-red'
                  : 'text-[#65677C] hover:text-marketing-navy'
              }`}
            >
              Platform
              <ChevronDown
                size={16}
                className={`transition-transform ${openDropdown === 'platform' ? 'rotate-180' : ''}`}
              />
            </button>
          </div>

          {/* Solutions dropdown trigger */}
          <div
            className="relative"
            onMouseEnter={() => handleMouseEnter('solutions')}
            onMouseLeave={handleMouseLeave}
          >
            <button
              className={`flex items-center gap-1 rounded font-['Montserrat',sans-serif] text-[16px] font-semibold tracking-[0.1984px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red ${
                pathname.startsWith('/solutions')
                  ? 'text-marketing-red'
                  : 'text-[#65677C] hover:text-marketing-navy'
              }`}
            >
              Solutions
              <ChevronDown
                size={16}
                className={`transition-transform ${openDropdown === 'solutions' ? 'rotate-180' : ''}`}
              />
            </button>
          </div>

          {/* About */}
          <Link
            href="/about"
            className={`rounded font-['Montserrat',sans-serif] text-[16px] font-semibold tracking-[0.1984px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red ${
              isActive('/about')
                ? 'text-marketing-red'
                : 'text-[#65677C] hover:text-marketing-navy'
            }`}
          >
            About
          </Link>

          {/* Contact */}
          <Link
            href="/contact"
            className={`rounded font-['Montserrat',sans-serif] text-[16px] font-semibold tracking-[0.1984px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red ${
              isActive('/contact')
                ? 'text-marketing-red'
                : 'text-[#65677C] hover:text-marketing-navy'
            }`}
          >
            Contact
          </Link>

          {/* Sign In */}
          <Link
            href="/auth/login"
            className="flex w-[96px] items-center justify-center rounded-[8px] border border-[rgba(18,18,46,0.05)] py-[6px] font-['Montserrat',sans-serif] text-[14px] font-bold leading-[28px] tracking-[0.184px] text-[rgba(101,103,124,0.5)] transition-colors hover:border-[rgba(18,18,46,0.15)] hover:text-[#65677C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red"
            style={{ backgroundImage: 'linear-gradient(90deg, rgba(18,18,46,0.022) 0%, rgba(18,18,46,0.022) 100%), linear-gradient(90deg, rgba(255,255,255,0.2) 0%, rgba(255,255,255,0.2) 100%)' }}
          >
            Sign In
          </Link>
        </nav>

        {/* ---- Mobile Hamburger ---- */}
        <button
          className="lg:hidden flex items-center justify-center w-11 h-11 rounded text-marketing-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
        >
          {mobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
      </div>

      {/* ---- Platform Dropdown ---- */}
      {openDropdown === 'platform' && (
        <div
          className="absolute right-6 top-[87px] hidden max-w-[calc(100vw-2rem)] md:right-12 lg:block lg:right-24"
          onMouseEnter={() => handleMouseEnter('platform')}
          onMouseLeave={handleMouseLeave}
        >
          <div className="flex items-start overflow-hidden rounded-[20px] bg-white p-[16px] shadow-[0px_15px_30px_0px_rgba(10,10,31,0.05)]">
            {platformColumns.map((col, colIdx) => (
              <div key={col.card.href} className="flex items-start">
                {/* Vertical divider between columns */}
                {colIdx > 0 && (
                  <div className="mx-0 w-px self-stretch bg-[#E8E8ED]" />
                )}
                <div className="flex w-[353px] flex-col gap-[25px] bg-white p-[24px]">
                  {/* Navigation Card */}
                  <Link
                    href={col.card.href}
                    className="group flex flex-col gap-[16px] overflow-hidden rounded-[10px] bg-marketing-bg pb-[16px] transition-shadow hover:shadow-md"
                  >
                    <div
                      className="relative h-[169px] w-full overflow-hidden"
                      style={{ backgroundColor: col.card.bg }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={col.card.image}
                        alt={col.card.title}
                        className="absolute inset-0 h-full w-full object-contain object-center"
                      />
                    </div>
                    <div className="flex flex-col gap-[7px] px-[16px]">
                      <div className="flex items-center gap-[5px]">
                        <span className="font-['Montserrat',sans-serif] text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-marketing-navy">
                          {col.card.title}
                        </span>
                        <ArrowRight
                          size={16}
                          className="text-marketing-red transition-transform group-hover:translate-x-0.5"
                        />
                      </div>
                      <p className="font-['Montserrat',sans-serif] text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-marketing-text-secondary">
                        {col.card.description}
                      </p>
                    </div>
                  </Link>

                  {/* Sub-links */}
                  <div className="flex flex-col gap-[24px]">
                    {col.links.map((link) => (
                      <Link
                        key={link.href}
                        href={link.href}
                        className="group flex flex-col gap-[7px] px-[16px]"
                      >
                        <div className="flex items-center gap-[5px]">
                          <span className="font-['Montserrat',sans-serif] text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-marketing-navy">
                            {link.title}
                          </span>
                          <ArrowRight
                            size={16}
                            className="text-marketing-red transition-transform group-hover:translate-x-0.5"
                          />
                        </div>
                        <p className="font-['Montserrat',sans-serif] text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-marketing-text-secondary">
                          {link.description}
                        </p>
                      </Link>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ---- Solutions Dropdown ---- */}
      {openDropdown === 'solutions' && (
        <div
          className="absolute right-6 top-[95px] hidden max-w-[calc(100vw-2rem)] md:right-12 lg:block lg:right-24"
          onMouseEnter={() => handleMouseEnter('solutions')}
          onMouseLeave={handleMouseLeave}
        >
          <div className="flex items-start overflow-hidden rounded-[20px] bg-white p-[16px] shadow-[0px_15px_30px_0px_rgba(10,10,31,0.05)]">
            {solutionsCards.map((card, idx) => (
              <div key={card.href} className="flex items-start">
                {/* Vertical divider between columns */}
                {idx > 0 && (
                  <div className="mx-0 w-px self-stretch bg-[#E8E8ED]" />
                )}
                <div className="flex w-[320px] flex-col bg-white p-[24px]">
                  <Link
                    href={card.href}
                    className="group flex flex-col gap-[16px] overflow-hidden rounded-[10px] bg-marketing-bg pb-[16px] transition-shadow hover:shadow-md"
                  >
                    <div
                      className="relative h-[169px] w-full overflow-hidden"
                      style={{ backgroundColor: card.bg }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={card.image}
                        alt={card.title}
                        className="absolute inset-0 h-full w-full object-contain object-center"
                      />
                    </div>
                    <div className="flex flex-col gap-[7px] px-[16px]">
                      <div className="flex items-center gap-[5px]">
                        <span className="font-['Montserrat',sans-serif] text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-marketing-navy">
                          {card.title}
                        </span>
                        <ArrowRight
                          size={16}
                          className="text-marketing-red transition-transform group-hover:translate-x-0.5"
                        />
                      </div>
                      <p className="font-['Montserrat',sans-serif] text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-marketing-text-secondary">
                        {card.description}
                      </p>
                    </div>
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

    </header>
    {/* Mobile Menu rendered OUTSIDE header to avoid backdrop-blur containing block */}
    <MobileMenu isOpen={mobileMenuOpen} onClose={() => setMobileMenuOpen(false)} />
    </>
  );
}
