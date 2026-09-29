'use client'

/**
 * A47 New Direction · Template preview (Figma V03 151:9445 = media + Template panel). ENG-871.
 * Goes to: src/components/creation/template-preview-dialog.tsx
 * New: today's studios have no template preview (Template card's "View template →" opened nothing).
 *
 * 876 wide, centred over surface/overlay, radius/card, shadow/overlay, clipped. Same Radix set-up as
 * preview-dialog.tsx (ui/dialog + Radix Content: ui's DialogContent brings its own padding and close).
 *   Media (surface/stage-raised, fills the rest): the clip, contained, with the browser's own controls.
 *     It never autoplays. TBC Fish: V03 draws custom controls (play, time, scrub, mute, full screen).
 *   Panel (356, surface/panel, padding 24, gap 12):
 *     eyebrow "Video template" (accent/brand) · title (heading/md) · meta (body/sm, muted) · ×
 *     PROMPT + field box · SUGGESTED SETTINGS + rows (only when the template carries settings)
 *     hairline · "Costs about" + credits (only when known) · Use template (Primary) · one line of help.
 * Use template never generates (README › Video): the caller fills the panel and shows the Applied banner.
 * Focus returns to the template card (data-template-id) when it closes.
 */

import type { ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { ArrowRight, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogDescription, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import { a47Button, a47IconButton } from '@/components/creation/button-types'
import type { PreviewSetting } from '@/components/creation/preview-dialog'
import { cn } from '@/lib/utils'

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
  /** Suggested settings. Empty = the section is left out. */
  settings?: PreviewSetting[]
  /** "10 credits", or null when the template doesn't fix the settings the cost depends on. */
  cost?: string | null
  /** The clip, or any media node. */
  media: ReactNode
  onUse: () => void
}

export function TemplatePreviewDialog({ open, onOpenChange, templateId, eyebrow, title, meta, prompt, settings = [], cost, media, onUse }: TemplatePreviewDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPortal>
        <DialogOverlay
          className={cn(
            // Portalled to <body>, outside the page's .theme-creator: carry the theme so --overlay resolves
            // (without it `bg-overlay` is transparent and replaces ui/dialog's own bg-black/60).
            'theme-creator theme-a47 bg-overlay',
            'data-[state=open]:[animation-duration:220ms] data-[state=open]:ease-out data-[state=closed]:duration-200 data-[state=closed]:[animation-timing-function:ease]',
          )}
        />
        <DialogPrimitive.Content
          aria-modal="true"
          onCloseAutoFocus={(event) => {
            const card = document.querySelector<HTMLElement>(`[data-template-id="${CSS.escape(templateId)}"]`)
            if (card) {
              event.preventDefault()
              card.focus()
            }
          }}
          className={cn(
            'theme-creator theme-a47 fixed inset-0 z-50 m-auto flex h-[min(700px,calc(100dvh-4rem))] w-[min(876px,calc(100vw-4rem))] overflow-hidden rounded-card bg-card shadow-overlay outline-none',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:[animation-duration:220ms] data-[state=open]:ease-out',
            'motion-safe:data-[state=open]:zoom-in-[.98]',
            'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-200 data-[state=closed]:[animation-timing-function:ease]',
          )}
        >
          <div role="group" aria-label="Video viewer" className="flex min-w-0 flex-1 items-center justify-center bg-stage-card p-6">
            {media}
          </div>

          <div className="flex w-[356px] shrink-0 flex-col gap-3 overflow-y-auto bg-card p-6">
            <div className="flex items-start gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="type-eyebrow text-primary">{eyebrow}</p>
                <DialogTitle className="type-heading-md text-foreground">{title}</DialogTitle>
                <DialogDescription className="type-body-sm text-muted-foreground">{meta}</DialogDescription>
              </div>
              <DialogClose asChild>
                <Button type="button" size="icon" aria-label="Close" className={a47IconButton({ style: 'ghost' })}>
                  <X strokeWidth={1.75} aria-hidden="true" />
                </Button>
              </DialogClose>
            </div>

            <section className="flex flex-col gap-2 pt-3">
              <h3 className="type-eyebrow text-muted-foreground">Prompt</h3>
              <p className="type-body-sm whitespace-pre-wrap break-words rounded-control bg-muted p-3 text-foreground">{prompt}</p>
            </section>

            {settings.length > 0 && (
              <section className="flex flex-col gap-2 pt-3">
                <h3 className="type-eyebrow text-muted-foreground">Suggested settings</h3>
                <dl className="type-body-sm flex flex-col gap-2 rounded-control bg-muted p-3">
                  {settings.map((row) => (
                    <div key={row.label} className="flex items-start justify-between gap-3">
                      <dt className="text-muted-foreground">{row.label}</dt>
                      <dd className="text-right text-foreground">{row.value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            <div aria-hidden="true" className="mt-3 h-px w-full shrink-0 bg-border" />

            {cost && (
              <p className="flex items-center justify-between">
                <span className="type-body-md text-muted-foreground">Costs about</span>
                <span className="type-title-md text-foreground">{cost}</span>
              </p>
            )}

            <Button type="button" onClick={onUse} className={cn(a47Button({ type: 'primary' }), 'w-full')}>
              Use template
              <ArrowRight strokeWidth={1.75} aria-hidden="true" />
            </Button>
            <p className="type-caption text-muted-foreground">It fills the studio. You review, then Generate.</p>
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  )
}
