'use client'

import { useState } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import { ChevronDown } from 'lucide-react'
import { tagStaggerContainer, tagStaggerChip } from '@/lib/animations'

interface LensSectionCardProps {
  icon: React.ReactNode
  title: string
  tags: string[]
  content?: string
  /** Whether to animate chip entrance. Set false for static display. */
  animate?: boolean
}

export function LensSectionCard({
  icon,
  title,
  tags,
  content,
  animate = true,
}: LensSectionCardProps) {
  const [isExpanded, setIsExpanded] = useState(false)

  const hasContent = content && content.trim().length > 0

  return (
    <div className="rounded-xl bg-white/5 border border-white/10 overflow-hidden">
      {/* Header — always visible */}
      <button
        type="button"
        onClick={() => hasContent && setIsExpanded(!isExpanded)}
        aria-expanded={isExpanded}
        aria-label={`${title} section${isExpanded ? ', expanded' : ''}`}
        className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-colors ${
          hasContent ? 'cursor-pointer hover:bg-white/5' : 'cursor-default'
        }`}
      >
        {/* Icon */}
        <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
          {icon}
        </div>

        {/* Title + Tags */}
        <div className="flex-1 min-w-0">
          <span className="text-xs font-semibold text-white/60 uppercase tracking-wider font-['Montserrat',sans-serif]">
            {title}
          </span>
          {tags.length > 0 && (
            <motion.div
              role="list"
              aria-label={`${title} tags`}
              className="flex flex-wrap gap-1.5 mt-1.5"
              variants={animate ? tagStaggerContainer : undefined}
              initial={animate ? 'hidden' : undefined}
              animate={animate ? 'visible' : undefined}
            >
              {tags.map((tag, i) => (
                <motion.span
                  key={`${tag}-${i}`}
                  role="listitem"
                  variants={animate ? tagStaggerChip : undefined}
                  className="inline-block px-2 py-0.5 text-[11px] font-medium text-white/80 bg-white/10 border border-white/5 rounded-full font-['Montserrat',sans-serif]"
                >
                  {tag}
                </motion.span>
              ))}
            </motion.div>
          )}
        </div>

        {/* Expand chevron */}
        {hasContent && (
          <ChevronDown
            className={`w-4 h-4 text-white/30 flex-shrink-0 transition-transform duration-200 ${
              isExpanded ? 'rotate-180' : ''
            }`}
          />
        )}
      </button>

      {/* Expanded content */}
      <AnimatePresence>
        {isExpanded && hasContent && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.23, 1, 0.32, 1] }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-3 pt-1 border-t border-white/5">
              <p className="text-xs text-white/50 leading-relaxed line-clamp-6 font-['Montserrat',sans-serif]">
                {content}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
