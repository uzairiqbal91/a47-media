'use client'

import { memo, useRef, useEffect } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { Dna } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cardFieldStagger, cardFieldItem, tagStaggerContainer, tagStaggerChip } from '@/lib/animations'
import type { CardSummary } from '@/lib/lens/types'

interface LensSummaryCardProps {
  lensName: string
  cardSummary?: CardSummary | null
  testOutput?: string | null
  variant: 'wizard' | 'listing' | 'selection'
  isFlipped?: boolean
  onFlipBack?: () => void
  isAnimated?: boolean
  isSelected?: boolean
  onSelect?: () => void
  actions?: React.ReactNode
  iconColor?: string
  isActive?: boolean
}

export const LensSummaryCard = memo(function LensSummaryCard({
  lensName,
  cardSummary,
  testOutput,
  variant,
  isFlipped = false,
  onFlipBack,
  isAnimated = false,
  isSelected = false,
  onSelect,
  actions,
  iconColor = '#FF3C51',
  isActive = true,
}: LensSummaryCardProps) {
  const prefersReducedMotion = useReducedMotion()
  const prevSummaryRef = useRef<CardSummary | null | undefined>(undefined)
  const shouldAnimate = isAnimated && !prefersReducedMotion

  // Track whether this is a fresh populate (null → data) for stagger
  const isNewPopulate = useRef(false)
  useEffect(() => {
    if (prevSummaryRef.current === undefined) {
      prevSummaryRef.current = cardSummary
      return
    }
    if (!prevSummaryRef.current && cardSummary) {
      isNewPopulate.current = true
    } else {
      isNewPopulate.current = false
    }
    prevSummaryRef.current = cardSummary
  }, [cardSummary])

  const isWizard = variant === 'wizard'
  const showFlip = isWizard && testOutput

  // For wizard variant on dark (navy) background
  const isDark = isWizard

  const handleFlip = () => {
    if (isFlipped && onFlipBack) onFlipBack()
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isWizard && isFlipped && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      onFlipBack?.()
    }
  }

  const handleSelect = () => {
    if (variant === 'selection' && onSelect) onSelect()
  }

  // Title-only state
  if (!cardSummary) {
    return (
      <div
        className={`rounded-lg border p-5 ${
          isDark
            ? 'bg-white/5 border-white/10'
            : isSelected
              ? 'border-primary bg-primary/5 shadow-lg'
              : 'bg-card border-border'
        } ${variant === 'selection' ? 'cursor-pointer' : ''}`}
        onClick={handleSelect}
      >
        <div className="flex items-center gap-3">
          <div
            className="p-2.5 rounded-xl"
            style={{ backgroundColor: `${iconColor}10` }}
          >
            <Dna className="w-5 h-5" style={{ color: iconColor }} />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className={`font-['Saira_Semi_Condensed',sans-serif] font-bold text-base leading-tight ${
              isDark ? 'text-white' : 'text-foreground'
            }`}>
              {lensName || 'Untitled Lens'}
            </h3>
            {isActive && (
              <Badge className="mt-1 bg-[#1A7F7F] text-white text-[9px] font-bold uppercase tracking-wider border-0">
                Active
              </Badge>
            )}
          </div>
        </div>
      </div>
    )
  }

  // --- Full card with summary ---

  const frontFace = (
    <div className={`${showFlip ? 'absolute inset-0' : ''}`} style={showFlip ? {
      backfaceVisibility: 'hidden',
      WebkitBackfaceVisibility: 'hidden',
      transform: 'translateZ(0)',
    } : undefined}>
      <div className={`rounded-lg border p-5 h-full flex flex-col ${
        isDark
          ? 'bg-white/5 border-white/10'
          : isSelected
            ? 'border-primary bg-primary/5 shadow-lg'
            : 'bg-card border-border hover:shadow-xl transition-shadow'
      } ${variant === 'selection' ? 'cursor-pointer' : ''}`}
        onClick={handleSelect}
      >
        {/* Header: Icon + Name + Badge */}
        <div className="flex items-start justify-between mb-3">
          <div className="flex items-center gap-3">
            <div
              className="p-2.5 rounded-xl"
              style={{ backgroundColor: `${iconColor}10` }}
            >
              <Dna className="w-5 h-5" style={{ color: iconColor }} />
            </div>
            <h3 className={`font-['Saira_Semi_Condensed',sans-serif] font-bold text-base leading-tight ${
              isDark ? 'text-white' : 'text-foreground'
            }`}>
              {lensName}
            </h3>
          </div>
          {isActive && variant === 'listing' && (
            <Badge className="bg-[#1A7F7F] text-white text-[9px] font-bold uppercase tracking-wider border-0">
              Active
            </Badge>
          )}
          {variant === 'selection' && isSelected && (
            <svg className="w-6 h-6 text-primary flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
              <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
            </svg>
          )}
        </div>

        {/* Summary fields with optional stagger animation */}
        <div className="flex-1">
          <FieldsContent
            cardSummary={cardSummary}
            isDark={isDark}
            shouldAnimate={shouldAnimate && isNewPopulate.current}
          />
        </div>

        {/* Actions (listing variant) */}
        {actions && (
          <div className="pt-3 mt-3 border-t border-border">
            {actions}
          </div>
        )}
      </div>
    </div>
  )

  const backFace = showFlip ? (
    <div
      className="absolute inset-0"
      style={{
        backfaceVisibility: 'hidden',
        WebkitBackfaceVisibility: 'hidden',
        transform: 'rotateY(180deg) translateZ(0)',
      }}
    >
      <div
        className={`rounded-lg border p-5 h-full flex flex-col justify-center ${
          isDark ? 'bg-white/5 border-white/10' : 'bg-card border-border'
        } cursor-pointer`}
        onClick={handleFlip}
        onKeyDown={handleKeyDown}
        tabIndex={0}
        role="button"
        aria-label="Flip card back to summary"
      >
        <p className={`text-sm leading-relaxed font-['Montserrat',sans-serif] italic ${
          isDark ? 'text-white/90' : 'text-foreground'
        }`}>
          &ldquo;{testOutput}&rdquo;
        </p>
        <p className={`text-[10px] mt-4 text-center ${
          isDark ? 'text-white/30' : 'text-muted-foreground'
        } font-['Montserrat',sans-serif]`}>
          (click to flip back)
        </p>
      </div>
    </div>
  ) : null

  // Non-flippable variants
  if (!showFlip) {
    return frontFace
  }

  // Flippable wizard variant with 3D transform
  const flipDuration = prefersReducedMotion ? 0 : 0.5

  return (
    <div style={{ perspective: 1000 }}>
      <motion.div
        animate={{ rotateY: isFlipped ? 180 : 0 }}
        transition={{ duration: flipDuration, ease: [0.23, 1, 0.32, 1] }}
        style={{ transformStyle: 'preserve-3d', position: 'relative' }}
      >
        {frontFace}
        {backFace}
      </motion.div>
    </div>
  )
})

/** Internal: renders the audience/tone/topics/summary fields with optional stagger */
function FieldsContent({
  cardSummary,
  isDark,
  shouldAnimate,
}: {
  cardSummary: CardSummary
  isDark: boolean
  shouldAnimate: boolean
}) {
  const labelClass = `text-[11px] font-semibold uppercase tracking-wider font-['Montserrat',sans-serif] ${
    isDark ? 'text-white/50' : 'text-muted-foreground'
  }`
  const valueClass = `text-sm font-medium font-['Montserrat',sans-serif] ${
    isDark ? 'text-white' : 'text-foreground'
  }`
  const chipClass = `inline-block px-2.5 py-0.5 text-[11px] font-medium rounded-full font-['Montserrat',sans-serif] ${
    isDark
      ? 'text-white/80 bg-white/10 border border-white/5'
      : 'text-muted-foreground bg-muted'
  }`
  const summaryClass = `text-xs leading-relaxed font-['Montserrat',sans-serif] ${
    isDark ? 'text-white/60' : 'text-muted-foreground'
  }`

  const Wrapper = shouldAnimate ? motion.div : 'div'
  const Item = shouldAnimate ? motion.div : 'div'

  const wrapperProps = shouldAnimate ? {
    variants: cardFieldStagger,
    initial: 'hidden' as const,
    animate: 'visible' as const,
  } : {}

  const itemProps = shouldAnimate ? {
    variants: cardFieldItem,
  } : {}

  return (
    <Wrapper {...wrapperProps} className="space-y-2.5">
      {/* Audience */}
      <Item {...itemProps} className="flex items-baseline gap-2">
        <span className={labelClass}>Audience</span>
        <span className={valueClass}>{cardSummary.audience}</span>
      </Item>

      {/* Tone */}
      <Item {...itemProps} className="flex items-baseline gap-2">
        <span className={labelClass}>Tone</span>
        <span className={valueClass}>{cardSummary.tone}</span>
      </Item>

      {/* Topics */}
      <Item {...itemProps}>
        {shouldAnimate ? (
          <motion.div
            variants={tagStaggerContainer}
            className="flex flex-wrap gap-1.5"
          >
            {cardSummary.topics.map((topic, i) => (
              <motion.span key={`${topic}-${i}`} variants={tagStaggerChip} className={chipClass}>
                {topic}
              </motion.span>
            ))}
          </motion.div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {cardSummary.topics.map((topic, i) => (
              <span key={`${topic}-${i}`} className={chipClass}>{topic}</span>
            ))}
          </div>
        )}
      </Item>

      {/* Summary */}
      <Item {...itemProps}>
        <p className={summaryClass}>{cardSummary.summary}</p>
      </Item>
    </Wrapper>
  )
}
