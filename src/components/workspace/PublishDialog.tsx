'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Loader2 } from 'lucide-react'

const PLATFORMS = [
  { id: 'instagram', label: 'Instagram', icon: '📸' },
  { id: 'facebook', label: 'Facebook', icon: '📘' },
  { id: 'tiktok', label: 'TikTok', icon: '🎵' },
  { id: 'youtube', label: 'YouTube', icon: '▶️' },
  { id: 'linkedin', label: 'LinkedIn', icon: '💼' },
  { id: 'x', label: 'X (Twitter)', icon: '𝕏' },
]

interface PublishDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  contentOutputId: string
  onPublished: () => void
}

export function PublishDialog({
  open,
  onOpenChange,
  contentOutputId,
  onPublished,
}: PublishDialogProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [submitting, setSubmitting] = useState(false)

  const togglePlatform = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handlePublish = async () => {
    setSubmitting(true)

    try {
      const res = await fetch(`/api/content-feed/${contentOutputId}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Intended platforms travel for the record; a dry run posts to none of them yet.
        body: JSON.stringify({ platforms: Array.from(selected) }),
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Could not mark this published')
        return
      }

      toast.success(data.message || 'Marked published — nothing was posted live yet')
      onOpenChange(false)
      setSelected(new Set())
      onPublished()
    } catch {
      toast.error('Could not mark this published')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle className="font-display text-lg">
            Publish (internal)
          </DialogTitle>
          <DialogDescription className="text-[13px]">
            This marks the piece <strong>published in the Workbench</strong>. It does not post to a
            live social account yet — that step is switched on per client, deliberately.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 mt-2">
          <Label className="text-[13px] font-medium">Intended platforms (for the record)</Label>
          <div className="grid grid-cols-2 gap-2">
            {PLATFORMS.map((platform) => (
              <button
                key={platform.id}
                onClick={() => togglePlatform(platform.id)}
                className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-[13px] font-medium transition-all ${
                  selected.has(platform.id)
                    ? 'border-primary bg-primary/5 text-primary'
                    : 'border-black/10 hover:border-black/20'
                }`}
              >
                <span>{platform.icon}</span>
                <span>{platform.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3">
          <Button variant="outline" onClick={() => onOpenChange(false)} className="text-[13px]">
            Cancel
          </Button>
          <Button
            onClick={handlePublish}
            disabled={submitting}
            className="text-[13px]"
          >
            {submitting && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
            Mark as Published
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
