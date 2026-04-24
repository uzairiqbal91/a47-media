'use client'

import { ExternalLink } from 'lucide-react'
import type { DownloadableTemplate } from './a47-internal-templates-types'
import { VideoCommandBuilder } from './VideoCommandBuilder'

interface InternalTemplateSubSectionProps {
  template: DownloadableTemplate
}

export function InternalTemplateSubSection({ template }: InternalTemplateSubSectionProps) {
  return (
    <div className="mt-5 rounded-xl border border-border bg-muted/20 p-6 space-y-6">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans">
          Configure — {template.name}
        </p>
        {template.previewLinkUrl && (
          <a
            href={template.previewLinkUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline font-sans"
          >
            {template.previewLinkLabel ?? 'View full'}
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
      <VideoCommandBuilder
        baseCommand={template.command}
        trailingFlags={template.commandTrailingFlags}
        defaultFlags={template.defaultFlags}
        minUrls={template.minUrls}
        maxUrls={template.maxUrls}
        supportsPresenter={template.options?.supportsPresenter}
        supportsVoice={template.options?.supportsVoice}
        supportsBroll={template.options?.supportsBroll}
        supportsMode={template.options?.supportsMode}
        supportsLipsyncResolution={template.options?.supportsLipsyncResolution}
        supportsFromScript={template.options?.supportsFromScript}
        supportsNoReview={template.options?.supportsNoReview}
        supportsNoPremiere={template.options?.supportsNoPremiere}
      />
    </div>
  )
}
