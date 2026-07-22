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
import { Loader2, Globe, ExternalLink } from 'lucide-react'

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

  // WordPress is a real connector: unlike the "intended platforms" markers above,
  // this button actually posts to the client's connected WordPress site.
  const [wpPublishing, setWpPublishing] = useState(false)
  const [wpResult, setWpResult] = useState<{ url: string | null; status: string } | null>(null)

  const togglePlatform = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleWordPressPublish = async () => {
    setWpPublishing(true)
    try {
      const res = await fetch('/api/social/wordpress/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // No postStatus override — the route uses the client's configured default
        // (draft vs publish), set in the Connectors tab.
        body: JSON.stringify({ contentOutputId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Could not publish to WordPress')
        return
      }
      setWpResult({ url: data.url ?? null, status: data.status ?? 'draft' })
      toast.success(data.status === 'publish' ? 'Published to WordPress' : 'Saved as WordPress draft')
      onPublished()
    } catch {
      toast.error('Could not publish to WordPress')
    } finally {
      setWpPublishing(false)
    }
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

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setWpResult(null)
      setSelected(new Set())
    }
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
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

        {/* WordPress — a live connector, not a marker. Publishes to the client's site. */}
        <div className="space-y-2 mt-2 pb-3 border-b border-black/10">
          <Label className="text-[13px] font-medium">Publish to WordPress</Label>
          {wpResult ? (
            <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-[13px]">
              <span className="text-emerald-700 font-medium">
                {wpResult.status === 'publish' ? 'Published live' : 'Draft created'}
              </span>
              {wpResult.url && (
                <a
                  href={wpResult.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  View <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          ) : (
            <button
              onClick={handleWordPressPublish}
              disabled={wpPublishing}
              className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg border border-black/10 hover:border-[#21759B]/50 text-[13px] font-medium transition-all disabled:opacity-60"
            >
              {wpPublishing ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#21759B]" />
              ) : (
                <Globe className="h-4 w-4 text-[#21759B]" />
              )}
              <span>{wpPublishing ? 'Publishing to WordPress…' : 'Publish to connected WordPress site'}</span>
            </button>
          )}
          <p className="text-[11px] text-muted-foreground">
            Posts to the site connected in this client&apos;s Connectors tab, as draft or live per its setting.
          </p>
        </div>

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
          <Button variant="outline" onClick={() => handleOpenChange(false)} className="text-[13px]">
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
