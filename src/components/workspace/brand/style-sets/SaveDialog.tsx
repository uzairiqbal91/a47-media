'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { StyleRoundVariation } from '@/lib/brand/style-set-generator'
import { STYLE_SET_TOPIC_TAGS, suggestStyleSetTags } from '@/lib/brand/style-set-tags'
import { TagPicker } from './TagPicker'
import { VideoMark } from './VideoCoverRow'

/**
 * ENG-1544 step 4 — Save (Fish's pick B, 23 Oct): a dialog over Compare. Name, prefilled with the
 * art director's name, and "Use as the style now". Saving adopts the set as an ordinary reference
 * set; the next carousel is made in it when the switch is on. ENG-1564 (Fish's ENG-1557 board):
 * "Matching video cover" makes carousels in the set open on a clip, marked Video on the cover.
 */
export function SaveDialog({
  variation,
  currentStyleName,
  busy,
  onClose,
  onSave,
  canTag = true,
}: {
  variation: StyleRoundVariation | null
  /** The style in use today, named so the person knows what stays saved. */
  currentStyleName: string | null
  busy: boolean
  onClose: () => void
  onSave: (input: { name: string; useNow: boolean; tags: string[]; videoCover: boolean }) => void
  /** ENG-1553 — tags are saved by the staff-only style-set editor, so a client owner is not offered them. */
  canTag?: boolean
}) {
  const [name, setName] = useState('')
  const [useNow, setUseNow] = useState(true)
  const [tags, setTags] = useState<string[]>([])
  const [videoCover, setVideoCover] = useState(false)
  useEffect(() => {
    if (variation) { setName(variation.name); setUseNow(true); setTags([]); setVideoCover(false) }
  }, [variation])
  // ENG-1560 (Fish, 26 Oct): "Best for" tags (Tags B), saved with the set. Suggestions stay unsaved
  // until tapped.
  const suggestions = variation ? suggestStyleSetTags({ name: variation.name, notes: variation.description }) : []

  return (
    <Dialog open={variation !== null} onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent className="theme-creator theme-a47 sm:max-w-[480px]" data-testid="save-dialog">
        {variation && (
          <>
            <DialogHeader>
              <DialogTitle className="font-heading text-2xl font-medium">Save {variation.name}</DialogTitle>
              <DialogDescription className="font-sans text-sm">Set {variation.letter} · {variation.fonts.heading} · {variation.fonts.body}</DialogDescription>
            </DialogHeader>
            <div className="flex gap-2">
              {variation.slides.map((slide, index) => slide.url && (
                <span key={slide.label} className="relative block shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={slide.url} alt={`${slide.label} slide`} className="h-[133px] w-[100px] rounded border border-border object-cover" />
                  {videoCover && index === 0 && <VideoMark />}
                </span>
              ))}
            </div>
            <div className="space-y-2">
              <Label htmlFor="style-set-name" className="font-sans text-sm font-semibold text-muted-foreground">Name</Label>
              <Input id="style-set-name" value={name} onChange={(e) => setName(e.target.value)} className="h-11 font-sans text-base font-medium" />
            </div>
            {canTag && <TagPicker tags={tags} suggestions={suggestions} fixedTags={STYLE_SET_TOPIC_TAGS} onChange={setTags} disabled={busy} testId="save-tags" />}
            <label className="flex cursor-pointer items-center gap-3.5">
              <Switch checked={videoCover} onCheckedChange={setVideoCover} data-testid="save-video-cover" />
              <span className="font-sans text-sm font-semibold text-foreground">Matching video cover</span>
            </label>
            <label className="flex cursor-pointer items-start gap-3.5">
              <Switch checked={useNow} onCheckedChange={setUseNow} className="mt-0.5" aria-label="Use as the default for image carousels" />
              <span className="flex flex-col gap-0.5">
                <span className="font-sans text-sm font-semibold text-foreground">Use as the default for image carousels</span>
                <span className="font-sans text-sm leading-snug text-muted-foreground">
                  Used when no tag matches a story.{currentStyleName ? ` ${currentStyleName} stays saved.` : ''}
                </span>
              </span>
            </label>
            <DialogFooter>
              <button type="button" onClick={onClose} disabled={busy} className="inline-flex h-11 items-center rounded-md border border-border bg-card px-4 font-sans text-sm font-medium text-foreground hover:border-foreground disabled:opacity-50">Cancel</button>
              <button
                type="button"
                onClick={() => onSave({ name: name.trim() || variation.name, useNow, tags, videoCover })}
                disabled={busy}
                className="inline-flex h-11 items-center gap-2 rounded-md bg-primary px-5 font-sans text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                data-testid="save-confirm"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                Save style set
              </button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
