'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, Menu, X, ArrowRight } from 'lucide-react';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type DropdownId = 'platform' | 'solutions' | null;

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

const platformCards = [
  {
    title: 'Content & Video',
    href: '/platform/content-video',
    bg: '#F4EDFF',
    description: 'Create multi-format content at scale with AI-powered tools.',
  },
  {
    title: 'Social Branding',
    href: '/platform/social-branding',
    bg: '#FFEEED',
    description: 'Build consistent brand presence across every social channel.',
  },
];

const platformLinks = [
  {
    title: 'Corecast',
    href: '/platform/content-video/corecast',
    description: 'AI-driven video and audio generation from any article.',
  },
  {
    title: 'Canvas',
    href: '/platform/content-video/canvas',
    description: 'Dynamic carousel and graphic creation engine.',
  },
  {
    title: 'Imprint',
    href: '/platform/social-branding/imprint',
    description: 'Brand kit management and voice consistency system.',
  },
  {
    title: 'Resonance',
    href: '/platform/social-branding/resonance',
    description: 'Audience engagement and content amplification tools.',
  },
];

const solutionsCards = [
  {
    title: 'Media Publishing',
    href: '/solutions/media-publishing',
    bg: '#F4EDFF',
    description: 'Automate newsroom content workflows end-to-end.',
  },
  {
    title: 'E-commerce & Retail',
    href: '/solutions/ecommerce-retail',
    bg: '#FFEEED',
    description: 'Product content and social commerce at scale.',
  },
  {
    title: 'Corporate & Enterprise',
    href: '/solutions/corporate-enterprise',
    bg: '#E4F1F3',
    description: 'Internal comms and employer branding automation.',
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
    <header
      ref={headerRef}
      className="sticky top-0 z-50 w-full backdrop-blur-[10px] bg-[rgba(255,255,255,0.9)]"
    >
      <div className="mx-auto flex h-[79px] items-center justify-between px-6 sm:px-10 lg:px-[100px]">
        {/* ---- Logo ---- */}
        <Link href="/" className="flex items-baseline gap-1 shrink-0">
          <span className="font-['Saira_Semi_Condensed',sans-serif] text-[30px] font-bold italic leading-none text-[#FF3C51]">
            A47
          </span>
          <span className="font-['Montserrat',sans-serif] text-[30px] font-semibold leading-none tracking-[0.372px] text-[#12122E]">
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
              className={`flex items-center gap-1 font-['Montserrat',sans-serif] text-[16px] font-semibold tracking-[0.1984px] transition-colors ${
                pathname.startsWith('/platform')
                  ? 'text-[#FF3C51]'
                  : 'text-[#65677C] hover:text-[#12122E]'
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
              className={`flex items-center gap-1 font-['Montserrat',sans-serif] text-[16px] font-semibold tracking-[0.1984px] transition-colors ${
                pathname.startsWith('/solutions')
                  ? 'text-[#FF3C51]'
                  : 'text-[#65677C] hover:text-[#12122E]'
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
            className={`font-['Montserrat',sans-serif] text-[16px] font-semibold tracking-[0.1984px] transition-colors ${
              isActive('/about')
                ? 'text-[#FF3C51]'
                : 'text-[#65677C] hover:text-[#12122E]'
            }`}
          >
            About
          </Link>

          {/* Contact */}
          <Link
            href="/contact"
            className={`font-['Montserrat',sans-serif] text-[16px] font-semibold tracking-[0.1984px] transition-colors ${
              isActive('/contact')
                ? 'text-[#FF3C51]'
                : 'text-[#65677C] hover:text-[#12122E]'
            }`}
          >
            Contact
          </Link>

          {/* Sign In */}
          <Link
            href="/auth/login"
            className="flex items-center justify-center rounded-[8px] border border-[rgba(101,103,124,0.3)] px-5 py-2 font-['Montserrat',sans-serif] text-[14px] font-bold text-[rgba(101,103,124,0.5)] transition-colors hover:border-[rgba(101,103,124,0.6)] hover:text-[#65677C]"
          >
            Sign In
          </Link>
        </nav>

        {/* ---- Mobile Hamburger ---- */}
        <button
          className="lg:hidden flex items-center justify-center w-10 h-10 text-[#12122E]"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
        >
          {mobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
      </div>

      {/* ---- Platform Dropdown ---- */}
      {openDropdown === 'platform' && (
        <div
          className="absolute left-1/2 -translate-x-1/2 top-[79px] hidden lg:block w-full max-w-[820px]"
          onMouseEnter={() => handleMouseEnter('platform')}
          onMouseLeave={handleMouseLeave}
        >
          <div className="mt-2 rounded-[10px] bg-white p-8 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
            {/* Main cards */}
            <div className="grid grid-cols-2 gap-5 mb-8">
              {platformCards.map((card) => (
                <Link
                  key={card.href}
                  href={card.href}
                  className="group flex flex-col rounded-[10px] p-6 transition-shadow hover:shadow-md"
                  style={{ backgroundColor: card.bg }}
                >
                  {/* Placeholder illustration */}
                  <div className="mb-4 h-[100px] w-full rounded-[8px] bg-white/50" />
                  <h3 className="font-['Montserrat',sans-serif] text-[18px] font-semibold text-[#12122E]">
                    {card.title}
                  </h3>
                  <p className="mt-1 font-['Montserrat',sans-serif] text-[14px] text-[#65677C]">
                    {card.description}
                  </p>
                </Link>
              ))}
            </div>

            {/* Text links */}
            <div className="grid grid-cols-2 gap-4">
              {platformLinks.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="group flex items-center justify-between rounded-[8px] px-4 py-3 transition-colors hover:bg-[#F8F8FA]"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-['Montserrat',sans-serif] text-[15px] font-semibold text-[#12122E]">
                        {link.title}
                      </span>
                      <ArrowRight
                        size={14}
                        className="text-[#65677C] transition-transform group-hover:translate-x-0.5"
                      />
                    </div>
                    <p className="mt-0.5 font-['Montserrat',sans-serif] text-[13px] text-[#65677C]">
                      {link.description}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ---- Solutions Dropdown ---- */}
      {openDropdown === 'solutions' && (
        <div
          className="absolute left-1/2 -translate-x-1/2 top-[79px] hidden lg:block w-full max-w-[920px]"
          onMouseEnter={() => handleMouseEnter('solutions')}
          onMouseLeave={handleMouseLeave}
        >
          <div className="mt-2 rounded-[10px] bg-white p-8 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
            <div className="grid grid-cols-3 gap-5">
              {solutionsCards.map((card) => (
                <Link
                  key={card.href}
                  href={card.href}
                  className="group flex flex-col rounded-[10px] p-6 transition-shadow hover:shadow-md"
                  style={{ backgroundColor: card.bg }}
                >
                  {/* Placeholder illustration */}
                  <div className="mb-4 h-[100px] w-full rounded-[8px] bg-white/50" />
                  <div className="flex items-center gap-2">
                    <h3 className="font-['Montserrat',sans-serif] text-[18px] font-semibold text-[#12122E]">
                      {card.title}
                    </h3>
                    <ArrowRight
                      size={16}
                      className="text-[#12122E] transition-transform group-hover:translate-x-0.5"
                    />
                  </div>
                  <p className="mt-1 font-['Montserrat',sans-serif] text-[14px] text-[#65677C]">
                    {card.description}
                  </p>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ---- Mobile Menu ---- */}
      {mobileMenuOpen && (
        <MobileMenuFallback
          onClose={() => setMobileMenuOpen(false)}
          pathname={pathname}
        />
      )}
    </header>
  );
}

// ---------------------------------------------------------------------------
// Inline mobile menu fallback (until MobileMenu component is built)
// ---------------------------------------------------------------------------

function MobileMenuFallback({
  onClose,
  pathname,
}: {
  onClose: () => void;
  pathname: string;
}) {
  const isActive = (href: string) => pathname === href;

  return (
    <div className="lg:hidden fixed inset-0 top-[79px] z-40 bg-white overflow-y-auto">
      <nav className="flex flex-col px-6 py-8 gap-6">
        <span className="font-['Montserrat',sans-serif] text-[13px] font-semibold uppercase tracking-[1px] text-[rgba(101,103,124,0.5)]">
          Platform
        </span>
        {platformCards.map((card) => (
          <Link
            key={card.href}
            href={card.href}
            onClick={onClose}
            className="font-['Montserrat',sans-serif] text-[16px] font-semibold text-[#12122E] pl-3"
          >
            {card.title}
          </Link>
        ))}
        {platformLinks.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            onClick={onClose}
            className="font-['Montserrat',sans-serif] text-[15px] text-[#65677C] pl-3"
          >
            {link.title}
          </Link>
        ))}

        <div className="h-px bg-[#E8E8ED]" />

        <span className="font-['Montserrat',sans-serif] text-[13px] font-semibold uppercase tracking-[1px] text-[rgba(101,103,124,0.5)]">
          Solutions
        </span>
        {solutionsCards.map((card) => (
          <Link
            key={card.href}
            href={card.href}
            onClick={onClose}
            className="font-['Montserrat',sans-serif] text-[16px] font-semibold text-[#12122E] pl-3"
          >
            {card.title}
          </Link>
        ))}

        <div className="h-px bg-[#E8E8ED]" />

        <Link
          href="/about"
          onClick={onClose}
          className={`font-['Montserrat',sans-serif] text-[16px] font-semibold ${
            isActive('/about') ? 'text-[#FF3C51]' : 'text-[#65677C]'
          }`}
        >
          About
        </Link>
        <Link
          href="/contact"
          onClick={onClose}
          className={`font-['Montserrat',sans-serif] text-[16px] font-semibold ${
            isActive('/contact') ? 'text-[#FF3C51]' : 'text-[#65677C]'
          }`}
        >
          Contact
        </Link>

        <div className="h-px bg-[#E8E8ED]" />

        <Link
          href="/auth/login"
          onClick={onClose}
          className="flex items-center justify-center rounded-[8px] border border-[rgba(101,103,124,0.3)] px-5 py-3 font-['Montserrat',sans-serif] text-[14px] font-bold text-[rgba(101,103,124,0.5)]"
        >
          Sign In
        </Link>
      </nav>
    </div>
  );
}
