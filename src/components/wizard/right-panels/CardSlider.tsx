'use client'

import { useRef, useEffect } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { carouselSlide } from '@/lib/animations'
import { cn } from '@/lib/utils'

interface CardSliderProps {
  children: React.ReactNode[]
  activeIndex: number
  onIndexChange: (index: number) => void
  className?: string
}

export function CardSlider({
  children,
  activeIndex,
  onIndexChange,
  className,
}: CardSliderProps) {
  const directionRef = useRef(1)
  const prevIndexRef = useRef(activeIndex)

  // Calculate direction from index delta — in useEffect to avoid mutating refs during render
  useEffect(() => {
    if (activeIndex !== prevIndexRef.current) {
      directionRef.current = activeIndex > prevIndexRef.current ? 1 : -1
      prevIndexRef.current = activeIndex
    }
  }, [activeIndex])

  const count = children.length

  // Empty state
  if (count === 0) {
    return (
      <div className={cn('flex items-center justify-center py-16', className)}>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          No items to display
        </p>
      </div>
    )
  }

  const showNav = count > 1

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowLeft' && activeIndex > 0) {
      onIndexChange(activeIndex - 1)
    } else if (e.key === 'ArrowRight' && activeIndex < count - 1) {
      onIndexChange(activeIndex + 1)
    }
  }

  return (
    <div
      className={cn('flex flex-col items-center gap-4', className)}
      role="region"
      aria-roledescription="carousel"
      aria-label="Card carousel"
      onKeyDown={handleKeyDown}
      tabIndex={0}
    >
      {/* Card area with arrows */}
      <div className="relative w-full flex items-center">
        {/* Left arrow */}
        {showNav && (
          <button
            onClick={() => onIndexChange(activeIndex - 1)}
            disabled={activeIndex === 0}
            className={cn(
              'absolute left-0 z-10 flex items-center justify-center w-8 h-8 rounded-full bg-card border border-border shadow-sm transition-opacity',
              activeIndex === 0
                ? 'opacity-0 pointer-events-none'
                : 'opacity-100 hover:bg-muted cursor-pointer',
            )}
            aria-label="Previous card"
          >
            <ChevronLeft className="w-4 h-4 text-muted-foreground" />
          </button>
        )}

        {/* Card container */}
        <div className={cn('w-full overflow-hidden', showNav && 'px-10')}>
          <AnimatePresence mode="wait" custom={directionRef.current} initial={false}>
            <motion.div
              key={activeIndex}
              custom={directionRef.current}
              variants={carouselSlide}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.15, ease: 'easeInOut' }}
              role="group"
              aria-roledescription="slide"
              aria-label={`Card ${activeIndex + 1} of ${count}`}
            >
              {children[activeIndex]}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Right arrow */}
        {showNav && (
          <button
            onClick={() => onIndexChange(activeIndex + 1)}
            disabled={activeIndex === count - 1}
            className={cn(
              'absolute right-0 z-10 flex items-center justify-center w-8 h-8 rounded-full bg-card border border-border shadow-sm transition-opacity',
              activeIndex === count - 1
                ? 'opacity-0 pointer-events-none'
                : 'opacity-100 hover:bg-muted cursor-pointer',
            )}
            aria-label="Next card"
          >
            <ChevronRight className="w-4 h-4 text-muted-foreground" />
          </button>
        )}
      </div>

      {/* Pagination dots */}
      {showNav && (
        <div role="tablist" aria-label="Card navigation" className="flex gap-1.5">
          {children.map((_, i) => (
            <button
              key={i}
              role="tab"
              aria-selected={i === activeIndex}
              aria-label={`Go to card ${i + 1}`}
              onClick={() => onIndexChange(i)}
              className={cn(
                'w-2 h-2 rounded-full transition-all duration-200 cursor-pointer',
                i === activeIndex
                  ? 'bg-primary scale-110'
                  : 'bg-muted-foreground/30 hover:bg-muted-foreground/50',
              )}
            />
          ))}
        </div>
      )}
    </div>
  )
}
