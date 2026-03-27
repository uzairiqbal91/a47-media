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
    <div className="w-[100px] flex-shrink-0 border-r bg-muted/30 overflow-y-auto py-3 px-2 space-y-2">
      {imageUrls.map((url, i) => {
        const isSelected = i === selectedIndex
        const isModified = modifiedSlides.has(i)
        const isEndSlide = slides[i]?.slide_type === 'end_slide'

        return (
          <button
            key={i}
            onClick={() => onSlideSelect(i)}
            className={`relative w-full rounded-lg overflow-hidden border-2 transition-all group ${
              isSelected
                ? 'border-primary shadow-md ring-2 ring-primary/20'
                : 'border-transparent hover:border-foreground/20'
            }`}
          >
            {(thumbnailOverrides?.[i] || url) ? (
              <img
                src={thumbnailOverrides?.[i] ?? url}
                alt={`Slide ${i + 1}`}
                className="w-full h-auto"
                style={{ aspectRatio: '4/5' }}
              />
            ) : (
              <div
                className="w-full bg-muted/50 flex items-center justify-center text-muted-foreground text-[10px]"
                style={{ aspectRatio: '4/5' }}
              >
                No image
              </div>
            )}

            {/* Slide number badge */}
            <span className={`absolute top-1 left-1 text-[10px] font-bold rounded px-1 ${
              isSelected
                ? 'bg-primary text-white'
                : 'bg-black/50 text-white'
            }`}>
              {i + 1}
            </span>

            {/* Modified indicator */}
            {isModified && (
              <span className="absolute top-1 right-1 w-2.5 h-2.5 rounded-full bg-amber-400 border border-white" />
            )}

            {/* End slide label */}
            {isEndSlide && (
              <span className="absolute bottom-1 left-1 text-[8px] font-semibold bg-black/60 text-white/80 px-1 rounded">
                END
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
})
