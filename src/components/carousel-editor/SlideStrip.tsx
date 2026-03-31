'use client'

import React from 'react'
import type { CarouselSlideStructure } from '@/types/database'

interface SlideStripProps {
  imageUrls: string[]
  slides: CarouselSlideStructure[]
  selectedIndex: number
  modifiedSlides: Set<number>
  onSlideSelect: (index: number) => void
  thumbnailOverrides?: Record<number, string>
}

export const SlideStrip = React.memo(function SlideStrip({
  imageUrls,
  slides,
  selectedIndex,
  modifiedSlides,
  onSlideSelect,
  thumbnailOverrides,
}: SlideStripProps) {
  return (
    <div className="h-[90px] flex-shrink-0 border-t bg-muted/30 overflow-x-auto px-3 py-2 flex gap-2 items-center">
      {imageUrls.map((url, i) => {
        const isSelected = i === selectedIndex
        const isModified = modifiedSlides.has(i)
        const isEndSlide = slides[i]?.slide_type === 'end_slide'

        return (
          <button
            key={i}
            onClick={() => onSlideSelect(i)}
            className={`relative flex-shrink-0 w-[52px] h-[65px] rounded-lg overflow-hidden border-2 transition-all ${
              isSelected
                ? 'border-primary shadow-md ring-2 ring-primary/20'
                : 'border-transparent hover:border-foreground/20'
            }`}
          >
            {(thumbnailOverrides?.[i] || url) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={thumbnailOverrides?.[i] ?? url}
                alt={`Slide ${i + 1}`}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full bg-muted/50 flex items-center justify-center text-muted-foreground text-[8px]">
                {i + 1}
              </div>
            )}

            {/* Slide number badge */}
            <span className={`absolute top-0.5 left-0.5 text-[8px] font-bold rounded px-0.5 leading-tight ${
              isSelected
                ? 'bg-primary text-white'
                : 'bg-black/50 text-white'
            }`}>
              {i + 1}
            </span>

            {/* Modified indicator */}
            {isModified && (
              <span className="absolute top-0.5 right-0.5 w-2 h-2 rounded-full bg-amber-400 border border-white" />
            )}

            {/* End slide label */}
            {isEndSlide && (
              <span className="absolute bottom-0.5 left-0.5 text-[6px] font-semibold bg-black/60 text-white/80 px-0.5 rounded">
                END
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
})
