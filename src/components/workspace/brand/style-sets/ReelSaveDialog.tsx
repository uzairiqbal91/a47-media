'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { ReelLookView } from '@/lib/brand/reel-style-round-contract'
import { STYLE_SET_TOPIC_TAGS } from '@/lib/brand/style-set-tags'
import { TagPicker } from './TagPicker'

/**
 * ENG-1563 / ENG-1855 — "Select Style" on a reel look: name it, the topics stories get it for, and
 * make it the default for reels or keep it on Styles. It also joins the shared template gallery.
 */
export function ReelSaveDialog({
  look,
  busy,
  onClose,
  onSave,
}: {
  look: ReelLookView | null
  busy: boolean
  onClose: () => void
  onSave: (input: { name: string; useNow: boolean; tags: string[] }) => void
}) {
  const [name, setName] = useState('')
  const [useNow, setUseNow] = useState(true)
  const [tags, setTags] = useState<string[]>([])
  useEffect(() => {
    if (!look) return
    setName(look.name)
    setUseNow(true)
    setTags([])
  }, [look])
  const cover = look?.sample.stills.find((item) => item.role === 'middle')?.url ?? look?.sample.stills[0]?.url ?? null

  return (
    <Dialog open={look !== null} onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent kind="form" className="theme-creator theme-a47 sm:max-w-[480px]" data-testid="reel-save-dialog">
        {look && (
          <>
            <DialogHeader>
              <DialogTitle>Save reel style</DialogTitle>
            </DialogHeader>
            <div className="flex gap-4">
              {cover && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={cover} alt="" className="aspect-[9/16] w-[96px] shrink-0 rounded-md border border-border object-cover" />
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="reel-style-name" className="type-label-sm font-semibold text-muted-foreground">Name</Label>
                  <Input id="reel-style-name" kind="field" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="type-label-sm font-semibold text-muted-foreground">Stories it is for (optional)</span>
                  <TagPicker tags={tags} suggestions={[]} fixedTags={STYLE_SET_TOPIC_TAGS} onChange={setTags} testId="reel-save-tags" />
                </div>
                <label className="flex cursor-pointer items-center gap-3">
                  <Switch checked={useNow} onCheckedChange={setUseNow} data-testid="reel-use-now" />
                  <span className="type-label-md font-semibold text-foreground">Use as the default for reels</span>
                </label>
                <p className="type-caption m-0 text-muted-foreground">It also joins the template gallery, for every brand.</p>
              </div>
            </div>
            <DialogFooter>
              <Button kind="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button kind="primary" onClick={() => onSave({ name: name.trim() || look.name, useNow, tags })} disabled={busy || !name.trim()} data-testid="reel-save-confirm">
                {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
                Save reel style
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
