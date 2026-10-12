'use client'

/**
 * A47 New Direction · Template preview (Figma V03 151:9445 = media + Template panel). ENG-871.
 * Goes to: src/components/creation/template-preview-dialog.tsx
 * New: today's studios have no template preview (Template card's "View template →" opened nothing).
 *
 * Since ENG-1064 it is the shared RecipeDialog (creation/recipe-dialog.tsx): full screen, the clip on a
 *   blurred backdrop, the dark recipe panel on the right (prompt box with copy, settings chips,
 *   Use template). The clip never autoplays.
 * Use template never generates (README › Video): the caller fills the panel and shows the Applied banner.
 * Focus returns to the template card (data-template-id) when it closes.
 */

import type { ReactNode } from 'react'
import { Sparkles } from 'lucide-react'
import { RecipeDialog } from '@/components/creation/recipe-dialog'
import type { PreviewSetting } from '@/components/creation/preview-dialog'

export interface TemplatePreviewDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The template's id: the card carries data-template-id so focus can go back to it. */
  templateId: string
  /** "Video template" */
  eyebrow: string
  title: string
  /** "Video · 3:4" (V03 draws "UGC · 5 s · 9:16"; the catalog has no category or length yet). */
  meta: string
  prompt: string
  /** Suggested settings, shown as chips. Empty = the section is left out. */
  settings?: PreviewSetting[]
  /** Poster for the blurred backdrop. */
  backdropSrc?: string | null
  /** The clip, or any media node. */
  media: ReactNode
  mediaLabel?: string
  onUse: () => void
}

/** V03 on the shared recipe dialog (ENG-1064): same look as Home recipes and Power Studio templates. */
export function TemplatePreviewDialog({ open, onOpenChange, templateId, eyebrow, title, meta, prompt, settings = [], backdropSrc, media, mediaLabel = 'Video viewer', onUse }: TemplatePreviewDialogProps) {
  return (
    <RecipeDialog
      open={open}
      onOpenChange={onOpenChange}
      returnFocus={() => document.querySelector<HTMLElement>(`[data-template-id="${CSS.escape(templateId)}"]`)}
      mediaLabel={mediaLabel}
      media={media}
      backdropSrc={backdropSrc}
      tags={[eyebrow]}
      title={title}
      description={meta}
      prompt={prompt}
      settings={settings}
      primary={{ label: 'Use template', icon: Sparkles, onSelect: onUse }}
      footnote="It fills the studio. You review, then Generate."
    />
  )
}
