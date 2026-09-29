'use client'

/**
 * A47 New Direction · Video Studio pieces used by AiVideoStudio's new-look branch (ENG-871).
 *   NewDirectionAppliedBanner  V04 "Template applied: Morning routine" + Undo, top of the create panel.
 *   NewDirectionUseCaseTools   Product link + UGC ad, which V01–V05 don't draw, kept behind one row.
 *   VideoTemplatePreview       V03: the template's clip + Template panel (creation/template-preview-dialog).
 */

import { useId, useState, type ReactNode } from 'react'
import { CircleCheck, Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { a47Button } from '@/components/creation/button-types'
import { TemplatePreviewDialog } from '@/components/creation/template-preview-dialog'
import type { VideoInspirationItem } from '@/lib/dashboard/inspiration-catalog'
import { cn } from '@/lib/utils'

/**
 * V04 Applied banner: accent/wash, radius/control, 48 high. A polite status, so the fill is announced.
 * It stays until Undo, the next template, or an accepted Generate.
 * TBC (Fish): V04 also marks the changed fields; not built (only the prompt changes today).
 */
export function NewDirectionAppliedBanner({ title, onUndo }: { title: string; onUndo: () => void }) {
  return (
    <div role="status" className="mb-4 flex min-h-12 items-center gap-3 rounded-control bg-accent pl-3 pr-1">
      <CircleCheck aria-hidden="true" className="size-[18px] shrink-0 text-primary" strokeWidth={1.75} />
      <p className="type-body-sm min-w-0 flex-1 truncate text-foreground">Template applied: {title}</p>
      <Button type="button" onClick={onUndo} className={a47Button({ type: 'ghost' })}>
        Undo
      </Button>
    </div>
  )
}

/** One row, closed by default, styled like V01's "Advanced settings" row. Design gap: Fish to place these. */
export function NewDirectionUseCaseTools({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const contentId = useId()
  const Icon = open ? Minus : Plus
  return (
    <div className="mb-2 shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen(previous => !previous)}
        className="type-label-md flex h-10 w-full items-center justify-between rounded-control text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Start from a product link
        <Icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
      </button>
      <div id={contentId} hidden={!open} className={cn(open && 'max-h-[45vh] overflow-y-auto')}>
        {children}
      </div>
    </div>
  )
}

function ratioLabel(width: number, height: number): string {
  const ratio = width / height
  const known: Array<[string, number]> = [['16:9', 16 / 9], ['4:3', 4 / 3], ['1:1', 1], ['3:4', 3 / 4], ['9:16', 9 / 16], ['21:9', 21 / 9]]
  return known.reduce((best, candidate) => (Math.abs(candidate[1] - ratio) < Math.abs(best[1] - ratio) ? candidate : best))[0]
}

/**
 * V03 for a catalog video template. The catalog carries a prompt only, so Suggested settings and
 * "Costs about" are left out, and Use template fills the prompt (Build note: templates with settings).
 */
export function VideoTemplatePreview({ template, onClose, onUse }: {
  template: VideoInspirationItem | null
  onClose: () => void
  onUse: (template: VideoInspirationItem) => void
}) {
  if (!template) return null
  return (
    <TemplatePreviewDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      templateId={template.id}
      eyebrow="Video template"
      title={template.title}
      meta={`Video · ${ratioLabel(template.width, template.height)}`}
      prompt={template.prompt}
      media={(
        <video
          key={template.id}
          src={template.previewSrc}
          poster={template.posterSrc}
          controls
          playsInline
          preload="metadata"
          aria-label={template.alt}
          className="max-h-full max-w-full rounded-card object-contain"
        />
      )}
      onUse={() => onUse(template)}
    />
  )
}
