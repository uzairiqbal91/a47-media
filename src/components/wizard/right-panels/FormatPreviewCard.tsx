'use client'

import React from 'react'
import {
  Layers, FileText, Quote, Image, BarChart3,
  Mic, BookOpen, Users, Video, Film, Type
} from 'lucide-react'

interface FormatPreviewCardProps {
  title: string
  description?: string
  badges?: string[]
  selected?: boolean
  onClick?: () => void
  formatKey?: string
}

/** Color + icon mapping for each format type */
const FORMAT_VISUALS: Record<string, { icon: React.ElementType; color: string }> = {
  // Graphic formats
  'Carousel 5':           { icon: Layers, color: '#B8451E' },
  'Carousel 7':           { icon: Layers, color: '#A33D1B' },
  'Carousel 10':          { icon: Layers, color: '#8F3517' },
  'Quote Card':           { icon: Quote, color: '#0E4A5C' },
  'Single-page carousel': { icon: Image, color: '#0D9B9E' },
  'Infographic':          { icon: BarChart3, color: '#1A7F7F' },
  // Audio formats
  'Audio Short':          { icon: Mic, color: '#FFD600' },
  'Audio Essay':          { icon: BookOpen, color: '#F5A623' },
  'Podcast (2-person, 5-10 min)': { icon: Users, color: '#FF8C00' },
  // Video types
  'AI Presenter + B-Roll':  { icon: Video, color: '#1A1A1A' },
  'Voiceover + B-Roll':     { icon: Film, color: '#3B5998' },
  'Kinetic Text Cards':     { icon: Type, color: '#9A3818' },
}

const DEFAULT_VISUAL = { icon: FileText, color: '#B8451E' }

export function FormatPreviewCard({
  title,
  description,
  badges,
  selected,
  onClick,
}: FormatPreviewCardProps) {
  const visual = FORMAT_VISUALS[title] || DEFAULT_VISUAL
  const IconComponent = visual.icon

  return (
    <div
      className={`
        rounded-xl border overflow-hidden transition-all cursor-pointer
        ${selected
          ? 'border-2 border-primary bg-primary/5'
          : 'border-border bg-card hover:border-primary/30'
        }
      `}
      onClick={onClick}
    >
      {/* Visual header area with large icon */}
      <div className="relative bg-editorial-callout px-6 py-10 flex items-center justify-center">
        <div
          className="w-16 h-16 rounded-2xl flex items-center justify-center"
          style={{ backgroundColor: `${visual.color}15` }}
        >
          <IconComponent
            className="w-8 h-8"
            style={{ color: visual.color }}
          />
        </div>
        {/* Selected checkmark */}
        {selected && (
          <div className="absolute top-3 right-3">
            <svg className="w-6 h-6 text-primary" fill="currentColor" viewBox="0 0 20 20">
              <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
            </svg>
          </div>
        )}
      </div>

      {/* Content area */}
      <div className="px-5 py-4">
        <h4 className="text-sm font-bold text-foreground font-display mb-1">
          {title}
        </h4>
        {description && (
          <p className="text-xs text-muted-foreground font-sans line-clamp-2 mb-3">
            {description}
          </p>
        )}
        {badges && badges.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {badges.map((badge, i) => (
              <span
                key={i}
                className="inline-block px-2 py-0.5 text-[10px] font-semibold rounded-full bg-muted text-muted-foreground font-sans"
              >
                {badge}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
