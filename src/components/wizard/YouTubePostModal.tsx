'use client'

import { useState, useEffect, useRef } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CheckCircle, AlertCircle, Youtube, Loader2, ExternalLink } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import type { WizardData } from '@/types/wizard'

interface YouTubePostModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  wizardData?: WizardData
  videoUrl: string
  contentOutputId: string
  /** Fallbacks used when posting from Library (no wizardData). */
  videoTitle?: string
  summary?: string
  category?: string
  fallbackTags?: string[]
  onPosted?: () => void
}

type ModalState = 'idle' | 'uploading' | 'success' | 'error'

const YOUTUBE_TITLE_MAX = 100
const YOUTUBE_DESCRIPTION_MAX = 5000
const YOUTUBE_TAGS_MAX = 500

function generateDefaultTitle(wizardData?: WizardData): string {
  if (!wizardData) return ''
  const articleTitle = wizardData.article?.title || ''
  const angleTitle = wizardData.angles?.[wizardData.selectedAngle ?? 0]?.angle_title
    || wizardData.angles?.[wizardData.selectedAngle ?? 0]?.title
    || ''

  if (articleTitle && angleTitle) {
    const combined = `${articleTitle} | ${angleTitle}`
    return combined.length > YOUTUBE_TITLE_MAX ? articleTitle.slice(0, YOUTUBE_TITLE_MAX) : combined
  }
  return articleTitle.slice(0, YOUTUBE_TITLE_MAX) || 'Untitled Video'
}

function generateDefaultDescription(wizardData?: WizardData, summary?: string): string {
  const parts: string[] = []

  const bestSummary = wizardData?.article?.summary || wizardData?.article?.blurb || summary || ''
  if (bestSummary) parts.push(bestSummary)

  const angle = wizardData?.angles?.[wizardData.selectedAngle ?? 0]
  if (angle?.one_sentence_thesis) parts.push(angle.one_sentence_thesis)

  parts.push('Produced with A47 Media Workbench')

  return parts.join('\n\n').slice(0, YOUTUBE_DESCRIPTION_MAX)
}

function generateDefaultTags(wizardData?: WizardData, category?: string, fallbackTags?: string[]): string {
  const allTags: string[] = []

  const angle = wizardData?.angles?.[wizardData.selectedAngle ?? 0]
  if (angle?.tags && Array.isArray(angle.tags)) {
    allTags.push(...angle.tags)
  }

  if (wizardData?.article?.category) allTags.push(wizardData.article.category)
  else if (category) allTags.push(category)

  if (fallbackTags && Array.isArray(fallbackTags)) allTags.push(...fallbackTags)

  allTags.push('news', 'A47')

  const uniqueTags = Array.from(new Set(allTags.map(t => t.trim()).filter(Boolean)))
  const result = uniqueTags.join(', ')
  return result.length > YOUTUBE_TAGS_MAX ? result.slice(0, YOUTUBE_TAGS_MAX) : result
}

export function YouTubePostModal({
  open,
  onOpenChange,
  wizardData,
  videoUrl,
  contentOutputId,
  videoTitle,
  summary,
  category,
  fallbackTags,
  onPosted,
}: YouTubePostModalProps) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [tags, setTags] = useState('')
  const [privacy, setPrivacy] = useState('unlisted')
  const [modalState, setModalState] = useState<ModalState>('idle')
  const [errorMessage, setErrorMessage] = useState('')
  const [youtubeUrl, setYoutubeUrl] = useState('')
  const pollingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Pre-fill on open
  useEffect(() => {
    if (open && modalState === 'idle') {
      const fallbackTitle = (videoTitle || 'Untitled Video').slice(0, YOUTUBE_TITLE_MAX)
      setTitle(generateDefaultTitle(wizardData) || fallbackTitle)
      setDescription(generateDefaultDescription(wizardData, summary))
      setTags(generateDefaultTags(wizardData, category, fallbackTags))
      setPrivacy('unlisted')
      setErrorMessage('')
      setYoutubeUrl('')
    }
  }, [open, wizardData, videoTitle, summary, category, fallbackTags, modalState])

  // Poll for upload completion: single effect, ref-based loop so we don't cancel/duplicate timers
  useEffect(() => {
    if (modalState !== 'uploading' || !contentOutputId) return

    let cancelled = false
    let pollCount = 0
    const maxPolls = 24 // ~2 min at 5s interval

    const poll = async () => {
      if (cancelled) return
      if (pollCount >= maxPolls) {
        setModalState('success')
        setYoutubeUrl('')
        onPosted?.()
        return
      }
      pollCount += 1

      try {
        const supabase = createClient()
        const { data } = await supabase
          .from('content_output_posts')
          .select('status, url, error_message')
          .eq('content_output_id', contentOutputId)
          .eq('platform', 'youtube')
          .maybeSingle()

        if (cancelled) return

        if (data?.status === 'completed') {
          if (data?.url) setYoutubeUrl(data.url)
          setModalState('success')
          onPosted?.()
          return
        }

        if (data?.status === 'failed') {
          setModalState('error')
          setErrorMessage(data?.error_message || 'YouTube upload failed. Please try again.')
          return
        }
      } catch (err) {
        console.error('[YouTubePostModal] Poll error:', err)
      }

      if (!cancelled) {
        pollingTimerRef.current = setTimeout(poll, 5000)
      }
    }

    // First poll after 2s to give server time to create the row
    pollingTimerRef.current = setTimeout(poll, 2000)

    return () => {
      cancelled = true
      if (pollingTimerRef.current) {
        clearTimeout(pollingTimerRef.current)
        pollingTimerRef.current = null
      }
    }
  }, [modalState, contentOutputId, onPosted])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!title.trim()) {
      setErrorMessage('Title is required')
      return
    }

    setModalState('uploading')
    setErrorMessage('')

    try {
      const tagsArray = tags
        .split(',')
        .map(t => t.trim())
        .filter(Boolean)

      const res = await fetch('/api/youtube/post-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content_output_id: contentOutputId,
          title: title.trim(),
          description: description.trim(),
          privacy,
          tags: tagsArray,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to start upload')
      }

      // Upload started — polling will detect completion
    } catch (err) {
      setModalState('error')
      setErrorMessage((err as Error).message)
    }
  }

  const handleClose = (open: boolean) => {
    if (modalState === 'uploading') return // Don't close while uploading
    if (!open) {
      setModalState('idle')
      setErrorMessage('')
      setYoutubeUrl('')
    }
    onOpenChange(open)
  }

  const isFormDisabled = modalState === 'uploading' || modalState === 'success'

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold flex items-center gap-2">
            <Youtube className="h-5 w-5 text-[#FF0000]" />
            Post to YouTube
          </DialogTitle>
        </DialogHeader>

        {/* Success State */}
        {modalState === 'success' && (
          <div className="py-4 space-y-4">
            <div className="flex flex-col items-center gap-3">
              <CheckCircle className="w-12 h-12 text-emerald-500" />
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold text-foreground">
                {youtubeUrl ? 'Video Posted!' : 'Upload in Progress'}
              </h3>
              <p className="text-sm text-muted-foreground text-center font-['Montserrat',sans-serif]">
                {youtubeUrl
                  ? 'Your video has been uploaded to YouTube successfully.'
                  : 'Your video is being uploaded. It may take a few minutes to appear on your channel.'}
              </p>
            </div>
            {youtubeUrl && (
              <a
                href={youtubeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 text-sm text-primary hover:text-primary/80 font-semibold font-['Montserrat',sans-serif]"
              >
                <ExternalLink className="w-4 h-4" />
                View on YouTube
              </a>
            )}
            <div className="flex justify-end">
              <Button
                variant="outline"
                onClick={() => {
                  setModalState('idle')
                  onOpenChange(false)
                }}
                className="font-['Montserrat',sans-serif] font-semibold"
              >
                Close
              </Button>
            </div>
          </div>
        )}

        {/* Error Banner */}
        {modalState === 'error' && errorMessage && (
          <div className="p-3 rounded-lg text-sm flex items-center gap-2 bg-destructive/5 border border-destructive/20 text-destructive" role="alert">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            {errorMessage}
          </div>
        )}

        {/* Form */}
        {modalState !== 'success' && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                  Title
                </Label>
                <span className={`text-xs ${title.length > YOUTUBE_TITLE_MAX ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {title.length}/{YOUTUBE_TITLE_MAX}
                </span>
              </div>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Video title"
                maxLength={YOUTUBE_TITLE_MAX}
                disabled={isFormDisabled}
                className="h-11"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                  Description
                </Label>
                <span className={`text-xs ${description.length > YOUTUBE_DESCRIPTION_MAX ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {description.length}/{YOUTUBE_DESCRIPTION_MAX}
                </span>
              </div>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Video description"
                maxLength={YOUTUBE_DESCRIPTION_MAX}
                disabled={isFormDisabled}
                rows={4}
                className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 resize-none"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                  Tags
                </Label>
                <span className={`text-xs ${tags.length > YOUTUBE_TAGS_MAX ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {tags.length}/{YOUTUBE_TAGS_MAX}
                </span>
              </div>
              <Input
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="tag1, tag2, tag3"
                disabled={isFormDisabled}
                className="h-11"
              />
              <p className="text-xs text-muted-foreground">Comma-separated</p>
            </div>

            <div className="space-y-2">
              <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                Privacy
              </Label>
              <Select value={privacy} onValueChange={setPrivacy} disabled={isFormDisabled}>
                <SelectTrigger className="h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unlisted">Unlisted — Accessible via link only</SelectItem>
                  <SelectItem value="public">Public — Visible to everyone</SelectItem>
                  <SelectItem value="private">Private — Only you can see it</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => handleClose(false)}
                disabled={modalState === 'uploading'}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isFormDisabled || !title.trim() || title.length > YOUTUBE_TITLE_MAX}
                className="bg-[#FF0000] hover:bg-[#FF0000]/85 text-white font-['Montserrat',sans-serif] font-bold"
              >
                {modalState === 'uploading' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Posting...
                  </>
                ) : (
                  <>
                    <Youtube className="w-4 h-4" />
                    Post to YouTube
                  </>
                )}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
