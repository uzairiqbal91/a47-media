'use client'

import { useState, useEffect } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CheckCircle, AlertCircle, Loader2, ExternalLink, Info } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import type { WizardData } from '@/types/wizard'

interface TikTokPostModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  wizardData?: WizardData
  videoUrl: string
  contentOutputId: string
  /** Optional title used when posting from Video Library (no wizardData) */
  videoTitle?: string
  onPosted?: () => void
}

type ModalState = 'idle' | 'uploading' | 'success' | 'error'

const TIKTOK_CAPTION_MAX = 2200

const PRIVACY_OPTIONS = [
  { value: 'SELF_ONLY', label: 'Only me — Private' },
  { value: 'FOLLOWER_OF_CREATOR', label: 'Followers — Your followers only' },
  { value: 'MUTUAL_FOLLOW_FRIENDS', label: 'Friends — Mutual followers only' },
  { value: 'PUBLIC_TO_EVERYONE', label: 'Everyone — Visible to all TikTok users' },
]

function TikTokIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-2.88 2.5 2.89 2.89 0 01-2.88-2.88 2.89 2.89 0 012.88-2.88c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 00-.79-.05A6.34 6.34 0 003.15 15.3a6.34 6.34 0 0010.86 4.46 6.3 6.3 0 001.86-4.49V8.74a8.18 8.18 0 004.72 1.5V6.79a4.84 4.84 0 01-1-.1z" />
    </svg>
  )
}

function generateDefaultCaption(wizardData?: WizardData, videoTitle?: string): string {
  const parts: string[] = []

  if (wizardData) {
    // Full wizard context available
    if (wizardData.article?.title) {
      parts.push(wizardData.article.title)
    }

    const angle = wizardData.angles?.[wizardData.selectedAngle ?? 0]
    if (angle?.one_sentence_thesis) {
      parts.push(angle.one_sentence_thesis)
    }

    parts.push('Produced with A47 Media Workbench')

    const tags: string[] = []
    if (angle?.tags && Array.isArray(angle.tags)) {
      tags.push(...angle.tags)
    }
    if (wizardData.article?.category) {
      tags.push(wizardData.article.category)
    }
    tags.push('news', 'A47')

    const uniqueTags = Array.from(new Set(tags.map(t => t.trim()).filter(Boolean)))
    const hashtags = uniqueTags.map(t => `#${t.replace(/\s+/g, '')}`).join(' ')

    const caption = parts.join('\n\n') + '\n\n' + hashtags
    return caption.slice(0, TIKTOK_CAPTION_MAX)
  }

  // Fallback: posting from Video Library with just a title
  if (videoTitle) {
    parts.push(videoTitle)
  }
  parts.push('Produced with A47 Media Workbench')
  parts.push('#news #A47')

  return parts.join('\n\n').slice(0, TIKTOK_CAPTION_MAX)
}

export function TikTokPostModal({
  open,
  onOpenChange,
  wizardData,
  contentOutputId,
  videoTitle,
  onPosted,
}: TikTokPostModalProps) {
  const [caption, setCaption] = useState('')
  const [privacyLevel, setPrivacyLevel] = useState('SELF_ONLY')
  const [modalState, setModalState] = useState<ModalState>('idle')
  const [errorMessage, setErrorMessage] = useState('')
  const [pollingCount, setPollingCount] = useState(0)

  // Pre-fill on open
  useEffect(() => {
    if (open && modalState === 'idle') {
      setCaption(generateDefaultCaption(wizardData, videoTitle))
      setPrivacyLevel('SELF_ONLY')
      setErrorMessage('')
      setPollingCount(0)
    }
  }, [open, wizardData, videoTitle, modalState])

  // Poll for upload completion after submitting
  useEffect(() => {
    if (modalState !== 'uploading' || !contentOutputId) return

    let cancelled = false
    const poll = async () => {
      if (cancelled || pollingCount >= 24) { // 24 * 5s = 2 min max
        if (!cancelled && pollingCount >= 24) {
          // Timeout — upload may still be processing
          setModalState('success')
        }
        return
      }

      try {
        const supabase = createClient()
        const { data } = await supabase
          .from('content_output_posts')
          .select('status, error_message')
          .eq('content_output_id', contentOutputId)
          .eq('platform', 'tiktok')
          .maybeSingle()

        if (data?.status === 'completed') {
          setModalState('success')
          onPosted?.()
          return
        }

        if (data?.status === 'failed') {
          setModalState('error')
          setErrorMessage(data?.error_message || 'TikTok upload failed. Please try again.')
          return
        }
      } catch (err) {
        console.error('[TikTokPostModal] Poll error:', err)
      }

      if (!cancelled) {
        setPollingCount(prev => prev + 1)
        setTimeout(poll, 5000)
      }
    }

    const timeout = setTimeout(poll, 3000) // First poll after 3s
    return () => {
      cancelled = true
      clearTimeout(timeout)
    }
  }, [modalState, contentOutputId, pollingCount, onPosted])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!caption.trim()) {
      setErrorMessage('Caption is required')
      return
    }

    setModalState('uploading')
    setErrorMessage('')
    setPollingCount(0)

    try {
      const res = await fetch('/api/tiktok/post-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content_output_id: contentOutputId,
          caption: caption.trim(),
          privacy_level: privacyLevel,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to start upload')
      }

      // Upload started in background via after() — show success immediately
      setModalState('success')
      onPosted?.()
    } catch (err) {
      setModalState('error')
      setErrorMessage((err as Error).message)
    }
  }

  const handleClose = (open: boolean) => {
    if (modalState === 'uploading') return // Don't close while uploading
    if (!open) {
      // Reset state when closing
      if (modalState !== 'success') {
        setModalState('idle')
      }
    }
    onOpenChange(open)
  }

  const isFormDisabled = modalState === 'uploading' || modalState === 'success'

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold flex items-center gap-2">
            <TikTokIcon className="h-5 w-5" />
            Post to TikTok
          </DialogTitle>
        </DialogHeader>

        {/* Success State */}
        {modalState === 'success' && (
          <div className="py-4 space-y-4">
            <div className="flex flex-col items-center gap-3">
              <CheckCircle className="w-12 h-12 text-emerald-500" />
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold text-foreground">
                Video Uploaded!
              </h3>
              <p className="text-sm text-muted-foreground text-center font-['Montserrat',sans-serif]">
                Your video has been uploaded to TikTok. It may take a few minutes to appear while TikTok processes it.
              </p>
            </div>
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
            {/* Sandbox/Audit info banner */}
            <div className="p-3 rounded-lg text-xs flex items-start gap-2 bg-muted/50 border text-muted-foreground">
              <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
              <span className="font-['Montserrat',sans-serif]">
                Posts may appear as private while our TikTok integration is in review. AI-generated content will be labeled automatically.
              </span>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                  Caption
                </Label>
                <span className={`text-xs ${caption.length > TIKTOK_CAPTION_MAX ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {caption.length}/{TIKTOK_CAPTION_MAX}
                </span>
              </div>
              <textarea
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Write a caption for your TikTok..."
                maxLength={TIKTOK_CAPTION_MAX}
                disabled={isFormDisabled}
                rows={5}
                className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 resize-none"
              />
              <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                Include #hashtags and @mentions directly in the caption
              </p>
            </div>

            <div className="space-y-2">
              <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                Who can view this video
              </Label>
              <Select value={privacyLevel} onValueChange={setPrivacyLevel} disabled={isFormDisabled}>
                <SelectTrigger className="h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRIVACY_OPTIONS.map(opt => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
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
                disabled={isFormDisabled || !caption.trim() || caption.length > TIKTOK_CAPTION_MAX}
                className="bg-[#000000] hover:bg-[#000000]/85 text-white font-['Montserrat',sans-serif] font-bold"
              >
                {modalState === 'uploading' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Posting...
                  </>
                ) : (
                  <>
                    <TikTokIcon className="w-4 h-4" />
                    Post to TikTok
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
