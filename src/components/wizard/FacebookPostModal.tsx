'use client'

import { useState, useEffect } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CheckCircle, AlertCircle, Facebook, Loader2, ExternalLink, Info } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import type { WizardData } from '@/types/wizard'

interface FacebookPostModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  wizardData?: WizardData
  videoUrl: string
  contentOutputId: string
  /** Fallbacks used when posting from Library (no wizardData). */
  videoTitle?: string
  summary?: string
  category?: string
  onPosted?: () => void
}

type ModalState = 'idle' | 'loading_pages' | 'uploading' | 'success' | 'error'

interface FacebookPage {
  page_id: string
  page_name: string
  category?: string
}

const FB_TITLE_MAX = 100
const FB_DESCRIPTION_MAX = 5000

function generateDefaultTitle(wizardData?: WizardData, videoTitle?: string): string {
  const articleTitle = wizardData?.article?.title || videoTitle || ''
  const angleTitle = wizardData?.angles?.[wizardData.selectedAngle ?? 0]?.angle_title
    || wizardData?.angles?.[wizardData.selectedAngle ?? 0]?.title
    || ''

  if (articleTitle && angleTitle) {
    const combined = `${articleTitle} | ${angleTitle}`
    return combined.length > FB_TITLE_MAX ? articleTitle.slice(0, FB_TITLE_MAX) : combined
  }
  return articleTitle.slice(0, FB_TITLE_MAX) || 'Untitled Video'
}

function generateDefaultDescription(wizardData?: WizardData, summary?: string): string {
  const parts: string[] = []

  const bestSummary = wizardData?.article?.summary || wizardData?.article?.blurb || summary || ''
  if (bestSummary) parts.push(bestSummary)

  const angle = wizardData?.angles?.[wizardData.selectedAngle ?? 0]
  if (angle?.one_sentence_thesis) parts.push(angle.one_sentence_thesis)

  parts.push('Produced with A47 Media Workbench')
  parts.push('AI-generated content')

  return parts.join('\n\n').slice(0, FB_DESCRIPTION_MAX)
}

export function FacebookPostModal({
  open,
  onOpenChange,
  wizardData,
  videoUrl,
  contentOutputId,
  videoTitle,
  summary,
  category,
  onPosted,
}: FacebookPostModalProps) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [targetType, setTargetType] = useState<'page' | 'personal'>('page')
  const [selectedPageId, setSelectedPageId] = useState<string>('')
  const [pages, setPages] = useState<FacebookPage[]>([])
  const [modalState, setModalState] = useState<ModalState>('idle')
  const [errorMessage, setErrorMessage] = useState('')
  const [facebookUrl, setFacebookUrl] = useState('')
  const [pollingCount, setPollingCount] = useState(0)

  // Fetch pages and pre-fill form on open
  useEffect(() => {
    if (!open || (modalState !== 'idle' && modalState !== 'error')) return

    setTitle(generateDefaultTitle(wizardData, videoTitle))
    setDescription(generateDefaultDescription(wizardData, summary))
    setErrorMessage('')
    setFacebookUrl('')
    setPollingCount(0)

    // Fetch user's Facebook pages
    setModalState('loading_pages')
    fetch('/api/facebook/pages')
      .then(r => r.json())
      .then(data => {
        const fetchedPages: FacebookPage[] = data.pages ?? []
        setPages(fetchedPages)
        if (fetchedPages.length > 0) {
          setTargetType('page')
          setSelectedPageId(fetchedPages[0].page_id)
        } else {
          setTargetType('personal')
          setSelectedPageId('')
        }
        setModalState('idle')
      })
      .catch(() => {
        setPages([])
        setTargetType('personal')
        setModalState('idle')
      })
  }, [open, wizardData, videoTitle, summary, category]) // eslint-disable-line react-hooks/exhaustive-deps

  // Poll for upload completion after submitting
  useEffect(() => {
    if (modalState !== 'uploading' || !contentOutputId) return

    let cancelled = false
    const poll = async () => {
      if (cancelled || pollingCount >= 24) { // 24 * 5s = 2 min max
        if (!cancelled && pollingCount >= 24) {
          setModalState('success')
          setFacebookUrl('')
        }
        return
      }

      try {
        const supabase = createClient()
        const { data } = await supabase
          .from('content_output_posts')
          .select('status, url, error_message')
          .eq('content_output_id', contentOutputId)
          .eq('platform', 'facebook')
          .maybeSingle()

        if (data?.status === 'completed') {
          if (data?.url) setFacebookUrl(data.url)
          setModalState('success')
          onPosted?.()
          return
        }

        if (data?.status === 'failed') {
          setModalState('error')
          setErrorMessage(data?.error_message || 'Facebook upload failed. Please try again.')
          return
        }
      } catch (err) {
        console.error('[FacebookPostModal] Poll error:', err)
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

    if (!title.trim()) {
      setErrorMessage('Title is required')
      return
    }

    setModalState('uploading')
    setErrorMessage('')
    setPollingCount(0)

    try {
      const res = await fetch('/api/facebook/post-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content_output_id: contentOutputId,
          title: title.trim(),
          description: description.trim(),
          target_type: targetType,
          page_id: targetType === 'page' ? selectedPageId : undefined,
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
      if (modalState !== 'success') {
        setModalState('idle')
      }
    }
    onOpenChange(open)
  }

  const isFormDisabled = modalState === 'uploading' || modalState === 'success' || modalState === 'loading_pages'

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold flex items-center gap-2">
            <Facebook className="h-5 w-5 text-[#1877F2]" />
            Post to Facebook
          </DialogTitle>
        </DialogHeader>

        {/* Success State */}
        {modalState === 'success' && (
          <div className="py-4 space-y-4">
            <div className="flex flex-col items-center gap-3">
              <CheckCircle className="w-12 h-12 text-emerald-500" />
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold text-foreground">
                {facebookUrl ? 'Video Posted!' : 'Upload in Progress'}
              </h3>
              <p className="text-sm text-muted-foreground text-center font-['Montserrat',sans-serif]">
                {facebookUrl
                  ? 'Your video has been uploaded to Facebook successfully.'
                  : 'Your video is being uploaded. It may take a few minutes to appear.'}
              </p>
            </div>
            {facebookUrl && (
              <a
                href={facebookUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 text-sm text-primary hover:text-primary/80 font-semibold font-['Montserrat',sans-serif]"
              >
                <ExternalLink className="w-4 h-4" />
                View on Facebook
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

        {/* Loading pages spinner */}
        {modalState === 'loading_pages' && (
          <div className="py-8 flex flex-col items-center gap-3">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">Loading your Facebook Pages...</p>
          </div>
        )}

        {/* Form */}
        {modalState !== 'success' && modalState !== 'loading_pages' && (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Target selector */}
            <div className="space-y-2">
              <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                Post to
              </Label>
              {pages.length > 0 ? (
                <Select
                  value={targetType === 'page' ? `page:${selectedPageId}` : 'personal'}
                  onValueChange={(val) => {
                    if (val === 'personal') {
                      setTargetType('personal')
                      setSelectedPageId('')
                    } else {
                      setTargetType('page')
                      setSelectedPageId(val.replace('page:', ''))
                    }
                  }}
                  disabled={isFormDisabled}
                >
                  <SelectTrigger className="h-11">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {pages.map(page => (
                      <SelectItem key={page.page_id} value={`page:${page.page_id}`}>
                        {page.page_name} {page.category ? `(${page.category})` : ''}
                      </SelectItem>
                    ))}
                    <SelectItem value="personal">Post as yourself</SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <div className="p-3 rounded-lg text-xs flex items-start gap-2 bg-muted/50 border text-muted-foreground">
                  <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                  <span className="font-['Montserrat',sans-serif]">
                    No Facebook Pages found. Posting to your personal profile. For best results, create a Facebook Page.
                  </span>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                  Title
                </Label>
                <span className={`text-xs ${title.length > FB_TITLE_MAX ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {title.length}/{FB_TITLE_MAX}
                </span>
              </div>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Video title"
                maxLength={FB_TITLE_MAX}
                disabled={isFormDisabled}
                className="h-11"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                  Description
                </Label>
                <span className={`text-xs ${description.length > FB_DESCRIPTION_MAX ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {description.length}/{FB_DESCRIPTION_MAX}
                </span>
              </div>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Video description"
                maxLength={FB_DESCRIPTION_MAX}
                disabled={isFormDisabled}
                rows={4}
                className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 resize-none"
              />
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
                disabled={isFormDisabled || !title.trim() || title.length > FB_TITLE_MAX}
                className="bg-[#1877F2] hover:bg-[#1877F2]/85 text-white font-['Montserrat',sans-serif] font-bold"
              >
                {modalState === 'uploading' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Posting...
                  </>
                ) : (
                  <>
                    <Facebook className="w-4 h-4" />
                    Post to Facebook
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
