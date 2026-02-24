'use client'

import { useState } from 'react'
import { Building2 } from 'lucide-react'

interface ExpandableOriginProps {
  origin: string
  maxLength?: number
}

export function ExpandableOrigin({ origin, maxLength = 50 }: ExpandableOriginProps) {
  const [expanded, setExpanded] = useState(false)
  const needsExpansion = origin.length > maxLength

  return (
    <span className="flex items-center gap-1.5 text-sm">
      <Building2 className="h-3.5 w-3.5 text-primary flex-shrink-0" />
      <span className="font-semibold text-foreground">
        {needsExpansion && !expanded
          ? origin.substring(0, maxLength) + '...'
          : origin}
      </span>
      {needsExpansion && (
        <button
          onClick={() => setExpanded(!expanded)}
          className="text-primary text-xs font-medium hover:underline flex-shrink-0"
          aria-expanded={expanded}
        >
          {expanded ? 'Less' : 'More'}
        </button>
      )}
    </span>
  )
}
