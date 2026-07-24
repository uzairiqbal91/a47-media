'use client'

import { useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Globe, Loader2, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'

interface WordPressPublishModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  contentOutputId: string
  articleTitle?: string
  onPosted?: () => void
}

/**
 * WordPress publishing dialog. Unlike social platforms, WordPress is neither
 * OAuth nor Post-for-Me — it posts through /api/social/wordpress/publish, which
 * resolves the client's connected site from the content output's workspace.
 */
export function WordPressPublishModal({
  open,
  onOpenChange,
  contentOutputId,
  articleTitle,
  onPosted,
}: WordPressPublishModalProps) {
  const [postStatus, setPostStatus] = useState<'draft' | 'publish'>('draft')
  const [publishing, setPublishing] = useState(false)
  const [result, setResult] = useState<{ url: string | null; status: string } | null>(null)

  const handlePublish = async () => {
    setPublishing(true)
    try {
      const res = await fetch('/api/social/wordpress/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contentOutputId, postStatus, articleTitle }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'WordPress publish failed')
      setResult({ url: data.url ?? null, status: data.status ?? postStatus })
      toast.success(data.status === 'publish' ? 'Published to WordPress' : 'Saved as WordPress draft')
      onPosted?.()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'WordPress publish failed')
    } finally {
      setPublishing(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display text-lg">
            <Globe className="w-5 h-5 text-[#21759B]" />
            Publish to WordPress
          </DialogTitle>
          <p className="text-sm text-muted-foreground font-sans">
            {articleTitle || 'This content'} will be sent to the client's connected WordPress site.
          </p>
        </DialogHeader>

        {result ? (
          <div className="space-y-4">
            <p className="text-sm text-foreground">
              {result.status === 'publish'
                ? 'Your post is live on WordPress.'
                : 'A draft was created on WordPress — review and publish it from wp-admin.'}
            </p>
            {result.url && (
              <a
                href={result.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
              >
                View on WordPress
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            <div className="flex justify-end">
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="wp-publish-status">Publish as</Label>
              <select
                id="wp-publish-status"
                value={postStatus}
                onChange={(e) => setPostStatus(e.target.value as 'draft' | 'publish')}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="draft">Draft (review in wp-admin first)</option>
                <option value="publish">Publish immediately</option>
              </select>
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={publishing}>
                Cancel
              </Button>
              <Button onClick={handlePublish} disabled={publishing} className="bg-primary text-white">
                {publishing ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : null}
                {postStatus === 'publish' ? 'Publish' : 'Create draft'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
