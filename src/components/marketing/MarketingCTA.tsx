import Link from 'next/link'
import type { ReactNode } from 'react'

interface MarketingCTAProps {
  heading: ReactNode
  description: string
  buttonText?: string
  buttonHref?: string
  bgColor: string
  /** Grid color for the background pattern */
  gridColor?: string
  /** Grid line spacing */
  gridSize?: string
}

export function MarketingCTA({
  heading,
  description,
  buttonText = 'Get a Demo',
  buttonHref = '/contact',
  bgColor,
  gridColor = '#12122E',
  gridSize = '60px',
}: MarketingCTAProps) {
  return (
    <section className="relative overflow-hidden" style={{ backgroundColor: bgColor }}>
      <div
        className="pointer-events-none absolute inset-0 opacity-10"
        style={{
          backgroundImage: `linear-gradient(to right, ${gridColor} 1px, transparent 1px), linear-gradient(to bottom, ${gridColor} 1px, transparent 1px)`,
          backgroundSize: `${gridSize} ${gridSize}`,
        }}
      />
      <div className="relative mx-auto max-w-screen-2xl px-5 py-[60px] sm:px-8 md:px-12 md:py-[80px] lg:px-24">
        <div className="flex flex-col items-center gap-[24px] text-center">
          <span className="inline-block rounded-[20px] bg-marketing-navy px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-white">
            Get Started
          </span>

          <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.4] text-black md:text-[48px] lg:text-[64px]">
            <span className="box-decoration-clone bg-white px-[16px] py-[8px] md:px-[29px]" style={{ WebkitBoxDecorationBreak: 'clone' }}>
              {heading}
            </span>
          </h2>

          <p className="inline-block bg-white px-[16px] py-[9px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[23px] text-black md:px-[22px] md:text-[16px]">
            {description}
          </p>

          <Link
            href={buttonHref}
            className="mt-[24px] inline-block w-full rounded-[8px] bg-marketing-red px-8 py-[12px] text-center font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90 sm:w-auto md:px-12 lg:px-16"
          >
            {buttonText}
          </Link>
        </div>
      </div>
    </section>
  )
}
