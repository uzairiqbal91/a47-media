'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ArrowRight } from 'lucide-react'

interface MobileMenuProps {
  isOpen: boolean
  onClose: () => void
}

export function MobileMenu({ isOpen, onClose }: MobileMenuProps) {
  const pathname = usePathname()
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [isOpen])

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    if (isOpen) {
      document.addEventListener('keydown', handleEscape)
    }
    return () => {
      document.removeEventListener('keydown', handleEscape)
    }
  }, [isOpen, onClose])

  // Focus trap: cycle Tab within the mobile menu
  useEffect(() => {
    if (!isOpen || !menuRef.current) return
    const menu = menuRef.current
    const focusableSelector = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'

    function handleTab(e: KeyboardEvent) {
      if (e.key !== 'Tab') return
      const focusable = Array.from(menu.querySelectorAll<HTMLElement>(focusableSelector))
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleTab)
    // Auto-focus the first link when menu opens
    const firstLink = menu.querySelector<HTMLElement>(focusableSelector)
    firstLink?.focus()
    return () => document.removeEventListener('keydown', handleTab)
  }, [isOpen])

  if (!isOpen) return null

  const isActive = (href: string) => pathname === href

  return (
    <div ref={menuRef} className="lg:hidden fixed inset-0 top-[79px] z-[60] bg-[#FEFEFF] font-['Montserrat',sans-serif] overflow-y-auto">
      <div className="flex flex-col h-full">
        {/* Scrollable nav content */}
        <div className="flex-1 overflow-y-auto">
          {/* Platform: Content & Video */}
          <div className="border-t border-[#F5F6FC] bg-white p-[24px]">
            <div className="flex flex-col gap-[25px]">
              {/* Nav card */}
              <Link
                href="/platform/content-video"
                onClick={onClose}
                className="group flex flex-col gap-[16px] overflow-hidden rounded-[10px] bg-marketing-bg py-[16px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red"
              >
                <div className="flex flex-col gap-[7px] px-[16px]">
                  <div className="flex items-center gap-[5px]">
                    <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-marketing-navy">
                      Content &amp; Video
                    </span>
                    <ArrowRight size={16} className="text-marketing-red" />
                  </div>
                  <p className="text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-marketing-text-secondary">
                    Every format from one input.
                  </p>
                </div>
              </Link>

              {/* Sub-links */}
              <div className="flex flex-col gap-[24px] px-[25px]">
                <Link href="/platform/content-video/corecast" onClick={onClose} className="group flex min-h-[44px] flex-col gap-[7px] px-[16px] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red">
                  <div className="flex items-center gap-[5px]">
                    <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-marketing-navy">Corecast</span>
                    <ArrowRight size={16} className="text-marketing-red" />
                  </div>
                  <p className="text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-marketing-text-secondary">Source monitoring</p>
                </Link>
                <Link href="/platform/content-video/canvas" onClick={onClose} className="group flex min-h-[44px] flex-col gap-[7px] px-[16px] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red">
                  <div className="flex items-center gap-[5px]">
                    <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-marketing-navy">Canvas</span>
                    <ArrowRight size={16} className="text-marketing-red" />
                  </div>
                  <p className="text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-marketing-text-secondary">Content generation</p>
                </Link>
              </div>
            </div>
          </div>

          {/* Platform: Social Branding */}
          <div className="border-t border-[#F5F6FC] bg-white p-[24px]">
            <div className="flex flex-col gap-[25px]">
              <Link
                href="/platform/social-branding"
                onClick={onClose}
                className="group flex flex-col gap-[16px] overflow-hidden rounded-[10px] bg-marketing-bg py-[16px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red"
              >
                <div className="flex flex-col gap-[7px] px-[16px]">
                  <div className="flex items-center gap-[5px]">
                    <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-marketing-navy">
                      Social Branding
                    </span>
                    <ArrowRight size={16} className="text-marketing-red" />
                  </div>
                  <p className="text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-marketing-text-secondary">
                    Your brand on autopilot.
                  </p>
                </div>
              </Link>

              <div className="flex flex-col gap-[24px] px-[25px]">
                <Link href="/platform/social-branding/imprint" onClick={onClose} className="group flex min-h-[44px] flex-col gap-[7px] px-[16px] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red">
                  <div className="flex items-center gap-[5px]">
                    <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-marketing-navy">Imprint</span>
                    <ArrowRight size={16} className="text-marketing-red" />
                  </div>
                  <p className="text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-marketing-text-secondary">Brand voice learning</p>
                </Link>
                <Link href="/platform/social-branding/resonance" onClick={onClose} className="group flex min-h-[44px] flex-col gap-[7px] px-[16px] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red">
                  <div className="flex items-center gap-[5px]">
                    <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-marketing-navy">Resonance</span>
                    <ArrowRight size={16} className="text-marketing-red" />
                  </div>
                  <p className="text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-marketing-text-secondary">Multi-platform distribution</p>
                </Link>
              </div>
            </div>
          </div>

          {/* Solutions */}
          <div className="border-t border-[#F5F6FC] bg-white p-[24px]">
            <div className="flex flex-col gap-[16px]">
              <span className="text-[13px] font-semibold uppercase tracking-[1px] text-[rgba(101,103,124,0.5)]">Solutions</span>
              <Link href="/solutions/media-publishing" onClick={onClose} className="group flex min-h-[44px] items-center gap-[5px] px-[16px] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red">
                <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-marketing-navy">Media Publishing</span>
                <ArrowRight size={16} className="text-marketing-red" />
              </Link>
              <Link href="/solutions/ecommerce-retail" onClick={onClose} className="group flex min-h-[44px] items-center gap-[5px] px-[16px] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red">
                <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-marketing-navy">E-commerce &amp; Retail</span>
                <ArrowRight size={16} className="text-marketing-red" />
              </Link>
              <Link href="/solutions/corporate-enterprise" onClick={onClose} className="group flex min-h-[44px] items-center gap-[5px] px-[16px] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red">
                <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-marketing-navy">Corporate &amp; Enterprise</span>
                <ArrowRight size={16} className="text-marketing-red" />
              </Link>
            </div>
          </div>

          {/* About & Contact */}
          <div className="border-t border-[#F5F6FC] bg-white p-[24px]">
            <div className="flex flex-col gap-[16px]">
              <Link
                href="/about"
                onClick={onClose}
                className={`flex min-h-[44px] items-center gap-[5px] rounded px-[16px] text-[16px] font-semibold leading-[20px] tracking-[0.1984px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red ${isActive('/about') ? 'text-marketing-red' : 'text-marketing-navy'}`}
              >
                About
                <ArrowRight size={16} className="text-marketing-red" />
              </Link>
              <Link
                href="/contact"
                onClick={onClose}
                className={`flex min-h-[44px] items-center gap-[5px] rounded px-[16px] text-[16px] font-semibold leading-[20px] tracking-[0.1984px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red ${isActive('/contact') ? 'text-marketing-red' : 'text-marketing-navy'}`}
              >
                Contact
                <ArrowRight size={16} className="text-marketing-red" />
              </Link>
            </div>
          </div>
        </div>

        {/* Sign In button — pinned to bottom */}
        <div className="p-[24px] bg-white">
          <Link
            href="/auth/login"
            onClick={onClose}
            className="flex w-full items-center justify-center rounded-[8px] bg-[#E5E6EF] border border-[rgba(18,18,46,0.05)] py-[12px] text-[14px] font-bold leading-[28px] tracking-[0.184px] text-marketing-navy transition-colors hover:bg-[#DADBE5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red"
          >
            Sign In
          </Link>
        </div>
      </div>
    </div>
  )
}
