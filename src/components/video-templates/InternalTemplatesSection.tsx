'use client'

import { useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { A47_INTERNAL_TEMPLATES } from './a47-internal-templates'
import { InternalTemplateCard } from './InternalTemplateCard'

export function InternalTemplatesSection() {
  const [expanded, setExpanded] = useState(false)

  if (A47_INTERNAL_TEMPLATES.length === 0) return null

  return (
    <div className="border-t border-border pt-6">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors font-sans"
      >
        {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        A47 Internal Templates
      </button>
      {expanded && (
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {A47_INTERNAL_TEMPLATES.map(template => (
            <InternalTemplateCard key={template.id} template={template} />
          ))}
        </div>
      )}
    </div>
  )
}
