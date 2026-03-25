'use client'

import { useCallback, useEffect, useState } from 'react'
import useEmblaCarousel from 'embla-carousel-react'
import Image from 'next/image'
import Link from 'next/link'

const cards = [
  {
    title: 'Corecast',
    description: 'Monitors thousands of sources in real time and surfaces the stories that matter to your brand.',
    buttonText: 'Explore Corecast',
    buttonHref: '/platform/content-video/corecast',
    imageSrc: '/marketing/illustrations/corecast-canvas-card.png',
    imageBg: '#F8F3FF',
  },
  {
    title: 'Canvas',
    description: 'Turns a single source into seven content formats — video, articles, audio, carousels, and more.',
    buttonText: 'Explore Canvas',
    buttonHref: '/platform/content-video/canvas',
    imageSrc: '/marketing/illustrations/corecast-canvas-card.png',
    imageBg: '#F0F4FF',
  },
  {
    title: 'Imprint',
    description: 'Learns your brand voice and enforces tone, style, and guidelines across every piece of content.',
    buttonText: 'Explore Imprint',
    buttonHref: '/platform/social-branding/imprint',
    imageSrc: '/marketing/illustrations/imprint-resonance-card.png',
    imageBg: '#FFF0EF',
  },
  {
    title: 'Resonance',
    description: 'Publishes to every platform with one click — scheduling, formatting, and distribution on autopilot.',
    buttonText: 'Explore Resonance',
    buttonHref: '/platform/social-branding/resonance',
    imageSrc: '/marketing/illustrations/imprint-resonance-card.png',
    imageBg: '#F0FBF4',
  },
]

export function FeatureCarousel() {
  const [emblaRef, emblaApi] = useEmblaCarousel({ loop: false, align: 'center' })
  const [selectedIndex, setSelectedIndex] = useState(0)

  const onSelect = useCallback(() => {
    if (!emblaApi) return
    setSelectedIndex(emblaApi.selectedScrollSnap())
  }, [emblaApi])

  useEffect(() => {
    if (!emblaApi) return
    onSelect()
    emblaApi.on('select', onSelect)
    return () => { emblaApi.off('select', onSelect) }
  }, [emblaApi, onSelect])

  return (
    <div className="flex flex-col items-center gap-[16px]">
      <div className="w-full overflow-hidden" ref={emblaRef}>
        <div className="flex">
          {cards.map((card, idx) => (
            <div key={idx} className="min-w-0 flex-[0_0_100%] px-4">
              <div className="bg-white rounded-[10px] shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)] px-[32px] py-[48px]">
                <div className="flex flex-col gap-[24px]">
                  <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[32px] font-bold leading-[32px] tracking-[-0.8832px] text-black">
                    {card.title}
                  </h3>
                  <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
                    {card.description}
                  </p>
                  <Link
                    href={card.buttonHref}
                    className="flex items-center justify-center w-full rounded-[8px] border border-marketing-navy bg-marketing-surface-light px-[30px] py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold leading-[28px] tracking-[0.2365px] text-marketing-navy transition-colors hover:bg-marketing-surface"
                  >
                    {card.buttonText}
                  </Link>
                </div>
                <div className="mt-[32px] h-[202px] w-full overflow-hidden rounded-[10px]" style={{ backgroundColor: card.imageBg }}>
                  <div className="relative h-full w-full">
                    <Image src={card.imageSrc} alt={card.title} fill className="object-contain" sizes="300px" />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Pagination dots */}
      <div className="flex items-center gap-[2px]">
        {cards.map((_, idx) => (
          <button
            key={idx}
            onClick={() => emblaApi?.scrollTo(idx)}
            aria-label={`Go to slide ${idx + 1}`}
            className="flex items-center justify-center p-4"
          >
            <span className={`block rounded-[11px] transition-all ${
              idx === selectedIndex
                ? 'h-[10px] w-[30px] bg-[#FF9DA8]'
                : 'h-[10px] w-[10px] bg-white'
            }`} />
          </button>
        ))}
      </div>
    </div>
  )
}
