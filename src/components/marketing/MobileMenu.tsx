'use client'

import { useEffect } from 'react'
import Link from 'next/link'

interface MobileMenuProps {
  isOpen: boolean
  onClose: () => void
}

const RedArrow = () => (
  <span className="text-[#FF3C51] ml-1">&rarr;</span>
)

export function MobileMenu({ isOpen, onClose }: MobileMenuProps) {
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

  return (
    <div className="fixed inset-0 z-50 bg-white font-['Montserrat',sans-serif] animate-in slide-in-from-right duration-200 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4">
        <Link href="/" onClick={onClose} className="text-[#12122E] text-xl font-bold">
          A47 Media
        </Link>
        <button
          onClick={onClose}
          aria-label="Close menu"
          className="p-2 text-[#12122E]"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {/* Content */}
      <div className="px-6 pb-8 space-y-6">
        {/* Section 1 — Platform */}
        <div>
          <Link
            href="/platform/content-video"
            onClick={onClose}
            className="block bg-[#F5F6FC] rounded-lg p-4"
          >
            <div className="text-[#12122E] font-bold text-base">
              Content &amp; Video <RedArrow />
            </div>
            <p className="text-[#4E5068] text-sm mt-1 font-normal">
              Every format from one input.
            </p>
          </Link>

          <div className="mt-3 space-y-3 pl-2">
            <Link
              href="/platform/content-video/corecast"
              onClick={onClose}
              className="block"
            >
              <div className="text-[#12122E] font-bold text-sm">
                Corecase <RedArrow />
              </div>
              <p className="text-[#4E5068] text-sm font-normal">
                Source monitoring
              </p>
            </Link>

            <Link
              href="/platform/content-video/canvas"
              onClick={onClose}
              className="block"
            >
              <div className="text-[#12122E] font-bold text-sm">
                Canvas <RedArrow />
              </div>
              <p className="text-[#4E5068] text-sm font-normal">
                Content generation
              </p>
            </Link>
          </div>
        </div>

        {/* Section 2 — Social Branding */}
        <div>
          <Link
            href="/platform/social-branding"
            onClick={onClose}
            className="block bg-[#F5F6FC] rounded-lg p-4"
          >
            <div className="text-[#12122E] font-bold text-base">
              Social Branding <RedArrow />
            </div>
            <p className="text-[#4E5068] text-sm mt-1 font-normal">
              Your brand on autopilot.
            </p>
          </Link>

          <div className="mt-3 space-y-3 pl-2">
            <Link
              href="/platform/social-branding/imprint"
              onClick={onClose}
              className="block"
            >
              <div className="text-[#12122E] font-bold text-sm">
                Imprint <RedArrow />
              </div>
              <p className="text-[#4E5068] text-sm font-normal">
                Brand voice learning
              </p>
            </Link>

            <Link
              href="/platform/social-branding/resonance"
              onClick={onClose}
              className="block"
            >
              <div className="text-[#12122E] font-bold text-sm">
                Resonance <RedArrow />
              </div>
              <p className="text-[#4E5068] text-sm font-normal">
                Multi-platform distribution
              </p>
            </Link>
          </div>
        </div>

        {/* Sign In Button */}
        <Link
          href="/auth/login"
          onClick={onClose}
          className="block w-full text-center bg-[#EAEBF2] text-[#12122E] font-semibold rounded-lg py-3"
        >
          Sign In
        </Link>
      </div>
    </div>
  )
}
