'use client'

import { motion } from 'motion/react'
import { sectionCardItem } from '@/lib/animations'
import { cn } from '@/lib/utils'

interface WizardCardBadge {
  label: string
  variant: 'primary' | 'secondary' | 'accent' | 'muted'
}

interface WizardCardProps {
  icon?: React.ReactNode
  title: string
  subtitle?: string
  description?: string
  badges?: WizardCardBadge[]
  selected?: boolean
  onClick?: () => void
  className?: string
}

const badgeClasses: Record<WizardCardBadge['variant'], string> = {
  primary: 'bg-primary/10 text-primary',
  secondary: 'bg-secondary/50 text-secondary-foreground',
  accent: 'bg-primary/5 text-primary',
  muted: 'bg-muted text-muted-foreground',
}

export function WizardCard({
  icon,
  title,
  subtitle,
  description,
  badges,
  selected = false,
  onClick,
  className,
}: WizardCardProps) {
  return (
    <motion.div
      variants={sectionCardItem}
      role="option"
      aria-selected={selected}
      onClick={onClick}
      className={cn(
        'wizard-card-shimmer relative rounded-xl p-5 cursor-pointer transition-all duration-200',
        selected
          ? 'border-2 border-primary bg-primary/5 shadow-sm'
          : 'border border-border bg-card hover:border-primary/30 hover:shadow-sm',
        className,
      )}
    >
      {/* Icon area */}
      {icon && (
        <div className="mb-3 flex items-center justify-center w-10 h-10 rounded-lg bg-muted text-muted-foreground">
          {icon}
        </div>
      )}

      {/* Title */}
      <h4 className="text-base font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif] leading-tight">
        {title}
      </h4>

      {/* Subtitle */}
      {subtitle && (
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] mt-0.5">
          {subtitle}
        </p>
      )}

      {/* Description */}
      {description && (
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] mt-2 line-clamp-3 leading-relaxed">
          {description}
        </p>
      )}

      {/* Badges */}
      {badges && badges.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-3">
          {badges.map((badge) => (
            <span
              key={badge.label}
              className={cn(
                'px-2 py-0.5 rounded-full text-xs font-semibold font-[\'Montserrat\',sans-serif]',
                badgeClasses[badge.variant],
              )}
            >
              {badge.label}
            </span>
          ))}
        </div>
      )}

      {/* Selected check */}
      {selected && (
        <div className="absolute top-3 right-3">
          <svg className="w-5 h-5 text-primary" fill="currentColor" viewBox="0 0 24 24">
            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
          </svg>
        </div>
      )}
    </motion.div>
  )
}
