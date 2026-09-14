'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { PREVIEW_CONTENT_STATUSES } from '@/lib/mission-control/preview/types'
import type { PreviewContent, PreviewContentStatus } from '@/lib/mission-control/preview/types'
import { usePreviewSession } from './PreviewSessionProvider'
import { usePreviewDialogFocus } from './usePreviewDialogFocus'

export const previewStatusLabels: Record<PreviewContentStatus, string> = {
  brief: 'Brief',
  draft: 'Draft',
  needs_edits: 'Needs edits',
  ready_for_review: 'Ready for review',
  scheduled: 'Scheduled',
}

export function PreviewContentDetail({ content, onClose }: { content: PreviewContent; onClose: () => void }) {
  const dialogFocus = usePreviewDialogFocus()
  const { commitPatch } = usePreviewSession()
  const [title, setTitle] = useState(content.title)
  const [status, setStatus] = useState(content.status)
  const [scheduledFor, setScheduledFor] = useState(() => {
    if (!content.scheduledFor) return ''
    const date = new Date(content.scheduledFor)
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  })
  const [feedback, setFeedback] = useState('')
  const validSchedule = status !== 'scheduled' || (scheduledFor !== '' && Number.isFinite(new Date(scheduledFor).getTime()))

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent {...dialogFocus} className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Content details</DialogTitle>
          <DialogDescription>Edit the title or move this content through preparation. Scheduling is for this preview session.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={async (event) => {
          event.preventDefault()
          if (!title.trim()) return
          await commitPatch({ type: 'content.saved', clientSlug: content.clientSlug, content: { ...content, title: title.trim() } })
          setFeedback('Title saved for this session.')
        }}>
          <label htmlFor="preview-content-title" className="text-sm font-medium">Title</label>
          <Input id="preview-content-title" value={title} onChange={(event) => { setTitle(event.target.value); setFeedback('') }} required />
          <Button type="submit" variant="outline" className="min-h-11" disabled={!title.trim()}>Save title</Button>
        </form>
        <div className="rounded-lg bg-muted p-4">
          <h3 className="mb-2 text-sm font-medium">Content preview</h3>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{content.body}</p>
        </div>
        <form className="space-y-3" onSubmit={async (event) => {
          event.preventDefault()
          if (!validSchedule) return
          await commitPatch({ type: 'content.status.set', clientSlug: content.clientSlug, contentId: content.id, status, scheduledFor: status === 'scheduled' ? new Date(scheduledFor).toISOString() : null })
          setFeedback('Status saved for this session.')
        }}>
          <label htmlFor="preview-content-status" className="text-sm font-medium">Content status</label>
          <select id="preview-content-status" value={status} onChange={(event) => {
            const nextStatus = PREVIEW_CONTENT_STATUSES.find((value) => value === event.target.value)
            if (nextStatus) setStatus(nextStatus)
            setFeedback('')
          }} className="min-h-11 w-full rounded-sm border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {PREVIEW_CONTENT_STATUSES.map((value) => <option key={value} value={value}>{previewStatusLabels[value]}</option>)}
          </select>
          {status === 'scheduled' && <div className="space-y-2">
            <label htmlFor="preview-content-schedule" className="text-sm font-medium">Scheduled for (local time)</label>
            <Input id="preview-content-schedule" type="datetime-local" value={scheduledFor} onChange={(event) => { setScheduledFor(event.target.value); setFeedback('') }} required />
          </div>}
          <Button type="submit" className="min-h-11" disabled={!validSchedule}>Save status</Button>
        </form>
        <p role="status" className="text-sm text-muted-foreground">{feedback}</p>
      </DialogContent>
    </Dialog>
  )
}
