'use client'

import { useState } from 'react'
import { ChevronDown, ChevronUp, Download } from 'lucide-react'
import { A47_INTERNAL_TEMPLATES } from './a47-internal-templates'
import { InternalTemplateCard } from './InternalTemplateCard'
import { DownloadPasswordModal } from './DownloadPasswordModal'
import { InternalTemplateSubSection } from './InternalTemplateSubSection'

interface InternalTemplatesSectionProps {
  userId: string
}

export function InternalTemplatesSection({ userId }: InternalTemplatesSectionProps) {
  const [expanded, setExpanded] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [showDownloadModal, setShowDownloadModal] = useState(false)

  const selectedTemplate = A47_INTERNAL_TEMPLATES.find(t => t.id === selectedId) ?? null

  function handleSelect(id: string) {
    setSelectedId(prev => prev === id ? null : id)
  }

  return (
    <div className="border-t border-border pt-6">
      {/* Section header */}
      <div className="flex items-center justify-between gap-4">
        <button
          onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors font-sans"
        >
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          A47 Internal Templates
        </button>

        {expanded && (
          <button
            onClick={() => setShowDownloadModal(true)}
            disabled={!selectedId}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all font-sans disabled:opacity-40 disabled:cursor-not-allowed enabled:hover:bg-primary enabled:hover:text-primary-foreground enabled:hover:border-primary border-border text-muted-foreground"
          >
            <Download className="w-3.5 h-3.5" />
            Download ZIP
          </button>
        )}
      </div>

      {expanded && (
        <>
          {/* Template cards */}
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {A47_INTERNAL_TEMPLATES.map(template => (
              <InternalTemplateCard
                key={template.id}
                template={template}
                isSelected={selectedId === template.id}
                onSelect={() => handleSelect(template.id)}
              />
            ))}
          </div>

          {/* Sub-section: appears after template selection */}
          {selectedTemplate && (
            <InternalTemplateSubSection
              template={selectedTemplate}
              userId={userId}
            />
          )}
        </>
      )}

      <DownloadPasswordModal
        open={showDownloadModal}
        templateId={selectedId}
        templateName={selectedTemplate?.name}
        onClose={() => setShowDownloadModal(false)}
      />
    </div>
  )
}
