'use client'

import { useState } from 'react'

// Clamp-to-2-lines text with a Show more / Show less toggle. Shared by the
// canvas nodes and the wizard steps. `nodrag` keeps the toggle clickable inside
// a draggable canvas node.
export function ExpandableText({ text, className = '', clampThreshold = 110 }: {
  text: string
  className?: string
  clampThreshold?: number
}) {
  const [expanded, setExpanded] = useState(false)
  const long = text.length > clampThreshold
  return (
    <div>
      <p className={`${expanded || !long ? '' : 'line-clamp-2'} ${className}`}>{text}</p>
      {long && (
        <button
          type="button"
          onClick={e => { e.stopPropagation(); setExpanded(v => !v) }}
          className="nodrag mt-0.5 text-[10px] font-medium text-primary hover:underline"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}
