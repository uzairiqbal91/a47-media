'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

interface MobileMenuProps {
  isOpen: boolean
  onClose: () => void
}

const RedArrow = () => (
  <span className="text-[#FF3C51] ml-1">&rarr;</span>
)

export function MobileMenu({ isOpen, onClose }: MobileMenuProps) {
  const pathname = usePathname()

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

  if (!isOpen) return null

  const isActive = (href: string) => pathname === href

  return (
    <div className="lg:hidden fixed inset-0 top-[79px] z-40 bg-white font-['Montserrat',sans-serif] overflow-y-auto">
      <nav className="flex flex-col px-6 py-8 gap-6">
        {/* Platform section */}
        <span className="text-[13px] font-semibold uppercase tracking-[1px] text-[rgba(101,103,124,0.5)]">
          Platform
        </span>

        <div className="flex flex-col gap-4">
          <Link href="/platform/content-video" onClick={onClose} className="block bg-[#F5F6FC] rounded-lg p-4">
            <div className="text-[#12122E] font-bold text-base">
              Content &amp; Video <RedArrow />
            </div>
            <p className="text-[#4E5068] text-sm mt-1 font-normal">Every format from one input.</p>
          </Link>
          <div className="space-y-3 pl-3">
            <Link href="/platform/content-video/corecast" onClick={onClose} className="block">
              <div className="text-[#12122E] font-bold text-sm">Corecast <RedArrow /></div>
              <p className="text-[#4E5068] text-sm font-normal">Source monitoring</p>
            </Link>
            <Link href="/platform/content-video/canvas" onClick={onClose} className="block">
              <div className="text-[#12122E] font-bold text-sm">Canvas <RedArrow /></div>
              <p className="text-[#4E5068] text-sm font-normal">Content generation</p>
            </Link>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <Link href="/platform/social-branding" onClick={onClose} className="block bg-[#F5F6FC] rounded-lg p-4">
            <div className="text-[#12122E] font-bold text-base">
              Social Branding <RedArrow />
            </div>
            <p className="text-[#4E5068] text-sm mt-1 font-normal">Your brand on autopilot.</p>
          </Link>
          <div className="space-y-3 pl-3">
            <Link href="/platform/social-branding/imprint" onClick={onClose} className="block">
              <div className="text-[#12122E] font-bold text-sm">Imprint <RedArrow /></div>
              <p className="text-[#4E5068] text-sm font-normal">Brand voice learning</p>
            </Link>
            <Link href="/platform/social-branding/resonance" onClick={onClose} className="block">
              <div className="text-[#12122E] font-bold text-sm">Resonance <RedArrow /></div>
              <p className="text-[#4E5068] text-sm font-normal">Multi-platform distribution</p>
            </Link>
          </div>
        </div>

        <div className="h-px bg-[#E8E8ED]" />

        {/* Solutions section */}
        <span className="text-[13px] font-semibold uppercase tracking-[1px] text-[rgba(101,103,124,0.5)]">
          Solutions
        </span>
        <Link href="/solutions/media-publishing" onClick={onClose} className="text-[16px] font-semibold text-[#12122E] pl-3">
          Media Publishing
        </Link>
        <Link href="/solutions/ecommerce-retail" onClick={onClose} className="text-[16px] font-semibold text-[#12122E] pl-3">
          E-commerce &amp; Retail
        </Link>
        <Link href="/solutions/corporate-enterprise" onClick={onClose} className="text-[16px] font-semibold text-[#12122E] pl-3">
          Corporate &amp; Enterprise
        </Link>

        <div className="h-px bg-[#E8E8ED]" />

        {/* Direct links */}
        <Link
          href="/about"
          onClick={onClose}
          className={`text-[16px] font-semibold ${isActive('/about') ? 'text-[#FF3C51]' : 'text-[#65677C]'}`}
        >
          About
        </Link>
        <Link
          href="/contact"
          onClick={onClose}
          className={`text-[16px] font-semibold ${isActive('/contact') ? 'text-[#FF3C51]' : 'text-[#65677C]'}`}
        >
          Contact
        </Link>

        {/* Sign In */}
        <Link
          href="/auth/login"
          onClick={onClose}
          className="block w-full text-center bg-[#EAEBF2] text-[#12122E] font-semibold rounded-lg py-3"
        >
          Sign In
        </Link>
      </nav>
    </div>
  )
}
