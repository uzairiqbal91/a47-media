'use client'

import { Download } from 'lucide-react'
import { CopyButton } from '@/components/ui/CopyButton'
import type { DownloadableTemplate } from './a47-internal-templates'

interface InternalTemplateCardProps {
  template: DownloadableTemplate
}

export function InternalTemplateCard({ template }: InternalTemplateCardProps) {
  return (
    <div className="rounded-lg border bg-card p-6 shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)] hover:shadow-[0px_30px_40px_0px_rgba(0,0,0,0.1)] hover:-translate-y-1 transition-all duration-300">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-foreground font-display truncate">
            {template.name}
          </h3>
          <p className="text-xs text-muted-foreground font-sans mt-1 line-clamp-2">
            {template.description}
          </p>
        </div>
        {template.fileSize && (
          <span className="text-xs bg-muted rounded-full px-2 py-0.5 text-muted-foreground font-sans whitespace-nowrap">
            {template.fileSize}
          </span>
        )}
      </div>

      {template.tags && template.tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-3">
          {template.tags.map(tag => (
            <span
              key={tag}
              className="text-xs bg-muted rounded-full px-2 py-0.5 text-muted-foreground font-sans"
            >
              {tag}
            </span>
          ))}
        </div>
      )}

      <div className="mt-4 rounded-xl border border-border bg-muted/20 p-3">
        <pre className="text-xs font-mono text-foreground whitespace-pre-wrap break-all">
          {template.command}
        </pre>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <a
          href={template.downloadUrl}
          download
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-[8px] font-semibold hover:brightness-110 transition-all duration-300 text-sm"
        >
          <Download className="w-4 h-4" />
          Download ZIP
        </a>
        <CopyButton text={template.command} className="text-sm" />
      </div>
    </div>
  )
}
