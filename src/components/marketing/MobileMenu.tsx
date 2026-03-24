'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ArrowRight } from 'lucide-react'

interface MobileMenuProps {
  isOpen: boolean
  onClose: () => void
}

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
    <div className="lg:hidden fixed inset-0 top-[79px] z-[60] bg-[#FEFEFF] font-['Montserrat',sans-serif] overflow-y-auto">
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
                className="group flex flex-col gap-[16px] overflow-hidden rounded-[10px] bg-[#FAFAFC] py-[16px]"
              >
                <div className="flex flex-col gap-[7px] px-[16px]">
                  <div className="flex items-center gap-[5px]">
                    <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-[#12122E]">
                      Content &amp; Video
                    </span>
                    <ArrowRight size={16} className="text-[#FF3C51]" />
                  </div>
                  <p className="text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-[#4E5068]">
                    Every format from one input.
                  </p>
                </div>
              </Link>

              {/* Sub-links */}
              <div className="flex flex-col gap-[24px] px-[25px]">
                <Link href="/platform/content-video/corecast" onClick={onClose} className="group flex flex-col gap-[7px] px-[16px]">
                  <div className="flex items-center gap-[5px]">
                    <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-[#12122E]">Corecast</span>
                    <ArrowRight size={16} className="text-[#FF3C51]" />
                  </div>
                  <p className="text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-[#4E5068]">Source monitoring</p>
                </Link>
                <Link href="/platform/content-video/canvas" onClick={onClose} className="group flex flex-col gap-[7px] px-[16px]">
                  <div className="flex items-center gap-[5px]">
                    <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-[#12122E]">Canvas</span>
                    <ArrowRight size={16} className="text-[#FF3C51]" />
                  </div>
                  <p className="text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-[#4E5068]">Content generation</p>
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
                className="group flex flex-col gap-[16px] overflow-hidden rounded-[10px] bg-[#FAFAFC] py-[16px]"
              >
                <div className="flex flex-col gap-[7px] px-[16px]">
                  <div className="flex items-center gap-[5px]">
                    <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-[#12122E]">
                      Social Branding
                    </span>
                    <ArrowRight size={16} className="text-[#FF3C51]" />
                  </div>
                  <p className="text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-[#4E5068]">
                    Your brand on autopilot.
                  </p>
                </div>
              </Link>

              <div className="flex flex-col gap-[24px] px-[25px]">
                <Link href="/platform/social-branding/imprint" onClick={onClose} className="group flex flex-col gap-[7px] px-[16px]">
                  <div className="flex items-center gap-[5px]">
                    <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-[#12122E]">Imprint</span>
                    <ArrowRight size={16} className="text-[#FF3C51]" />
                  </div>
                  <p className="text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-[#4E5068]">Brand voice learning</p>
                </Link>
                <Link href="/platform/social-branding/resonance" onClick={onClose} className="group flex flex-col gap-[7px] px-[16px]">
                  <div className="flex items-center gap-[5px]">
                    <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-[#12122E]">Resonance</span>
                    <ArrowRight size={16} className="text-[#FF3C51]" />
                  </div>
                  <p className="text-[14px] font-medium leading-[20px] tracking-[0.1736px] text-[#4E5068]">Multi-platform distribution</p>
                </Link>
              </div>
            </div>
          </div>

          {/* Solutions */}
          <div className="border-t border-[#F5F6FC] bg-white p-[24px]">
            <div className="flex flex-col gap-[16px]">
              <span className="text-[13px] font-semibold uppercase tracking-[1px] text-[rgba(101,103,124,0.5)]">Solutions</span>
              <Link href="/solutions/media-publishing" onClick={onClose} className="group flex items-center gap-[5px] px-[16px]">
                <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-[#12122E]">Media Publishing</span>
                <ArrowRight size={16} className="text-[#FF3C51]" />
              </Link>
              <Link href="/solutions/ecommerce-retail" onClick={onClose} className="group flex items-center gap-[5px] px-[16px]">
                <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-[#12122E]">E-commerce &amp; Retail</span>
                <ArrowRight size={16} className="text-[#FF3C51]" />
              </Link>
              <Link href="/solutions/corporate-enterprise" onClick={onClose} className="group flex items-center gap-[5px] px-[16px]">
                <span className="text-[16px] font-semibold leading-[20px] tracking-[0.1984px] text-[#12122E]">Corporate &amp; Enterprise</span>
                <ArrowRight size={16} className="text-[#FF3C51]" />
              </Link>
            </div>
          </div>

          {/* About & Contact */}
          <div className="border-t border-[#F5F6FC] bg-white p-[24px]">
            <div className="flex flex-col gap-[16px]">
              <Link
                href="/about"
                onClick={onClose}
                className={`flex items-center gap-[5px] px-[16px] text-[16px] font-semibold leading-[20px] tracking-[0.1984px] ${isActive('/about') ? 'text-[#FF3C51]' : 'text-[#12122E]'}`}
              >
                About
                <ArrowRight size={16} className="text-[#FF3C51]" />
              </Link>
              <Link
                href="/contact"
                onClick={onClose}
                className={`flex items-center gap-[5px] px-[16px] text-[16px] font-semibold leading-[20px] tracking-[0.1984px] ${isActive('/contact') ? 'text-[#FF3C51]' : 'text-[#12122E]'}`}
              >
                Contact
                <ArrowRight size={16} className="text-[#FF3C51]" />
              </Link>
            </div>
          </div>
        </div>

        {/* Sign In button — pinned to bottom */}
        <div className="p-[24px] bg-white">
          <Link
            href="/auth/login"
            onClick={onClose}
            className="flex w-full items-center justify-center rounded-[8px] bg-[#E5E6EF] border border-[rgba(18,18,46,0.05)] py-[12px] text-[14px] font-bold leading-[28px] tracking-[0.184px] text-[#12122E] transition-colors hover:bg-[#DADBE5]"
          >
            Sign In
          </Link>
        </div>
      </div>
    </div>
  )
}
