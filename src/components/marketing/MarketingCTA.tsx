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
      <div className="relative mx-auto max-w-[1571px] px-6 py-[60px] md:px-[100px] md:py-[80px]">
        <div className="flex flex-col items-center gap-[24px] text-center">
          <span className="inline-block rounded-[20px] bg-[#12122E] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-white">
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
            className="mt-[24px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90 md:px-[80px]"
          >
            {buttonText}
          </Link>
        </div>
      </div>
    </section>
  )
}
