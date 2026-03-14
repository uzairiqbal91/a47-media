'use client'

import { useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CheckCircle, AlertCircle, Loader2, Linkedin } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

interface LinkedInPostModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  contentOutputId: string
  defaultText?: string
  onPosted?: () => void
  postType?: 'text' | 'single_image_li' | 'multi_image_li'
  /** Modal title (e.g. from posting registry). Falls back to default titles when not provided. */
  title?: string
}

type ModalState = 'idle' | 'posting' | 'success' | 'error'

export function LinkedInPostModal({
  open,
  onOpenChange,
  contentOutputId,
  defaultText,
  onPosted,
  postType = 'text',
  title: titleProp,
}: LinkedInPostModalProps) {
  const [text, setText] = useState('')
  const [visibility, setVisibility] = useState<'PUBLIC' | 'CONNECTIONS'>('PUBLIC')
  const [modalState, setModalState] = useState<ModalState>('idle')
  const [errorMessage, setErrorMessage] = useState('')
  const [pollingCount, setPollingCount] = useState(0)
  const [imageUrls, setImageUrls] = useState<string[]>([])
  const [loadingImages, setLoadingImages] = useState(false)
  const initializedRef = useRef(false)

  // Data loading effect -- uses initializedRef to prevent re-fire on state changes
  useEffect(() => {
    if (!open) {
      initializedRef.current = false
      return
    }
    if (initializedRef.current) return
    initializedRef.current = true

    setText(defaultText || '')
    setVisibility('PUBLIC')
    setErrorMessage('')
    setPollingCount(0)
    setImageUrls([])
    setModalState('idle')

    // For image-based post types, pre-load candidate images for preview.
    if (postType === 'single_image_li' || postType === 'multi_image_li') {
      setLoadingImages(true)
      const supabase = createClient()
      Promise.resolve(
        supabase
          .from('content_outputs')
          .select('infographic_image, generated_image_urls')
          .eq('id', contentOutputId)
          .single()
      )
        .then(({ data }) => {
          const urls: string[] = []
          if (data?.infographic_image?.image_url) {
            urls.push(data.infographic_image.image_url)
          }
          if (Array.isArray(data?.generated_image_urls)) {
            for (const url of data.generated_image_urls) {
              if (typeof url === 'string') urls.push(url)
            }
          }
          setImageUrls(Array.from(new Set(urls)))
        })
        .finally(() => setLoadingImages(false))
    }
  }, [open, defaultText, postType, contentOutputId])

  useEffect(() => {
    if (modalState !== 'posting' || !contentOutputId) return

    let cancelled = false
    const poll = async () => {
      if (cancelled || pollingCount >= 24) {
        if (!cancelled && pollingCount >= 24) setModalState('success')
        return
      }

      try {
        const supabase = createClient()
        const { data } = await supabase
          .from('content_output_posts')
          .select('status, error_message')
          .eq('content_output_id', contentOutputId)
          .eq('platform', 'linkedin')
          .maybeSingle()

        if (data?.status === 'completed') {
          setModalState('success')
          onPosted?.()
          return
        }
        if (data?.status === 'failed') {
          setModalState('error')
          initializedRef.current = false
          setErrorMessage(data.error_message || 'LinkedIn post failed. Please try again.')
          return
        }
      } catch (err) {
        console.error('[LinkedInPostModal] Poll error:', err)
      }

      if (!cancelled) {
        setPollingCount(prev => prev + 1)
        setTimeout(poll, 5000)
      }
    }

    const timeout = setTimeout(poll, 3000)
    return () => {
      cancelled = true
      clearTimeout(timeout)
    }
  }, [modalState, contentOutputId, pollingCount, onPosted])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!text.trim()) {
      setModalState('error')
      initializedRef.current = false
      setErrorMessage('Post text is required.')
      return
    }

    setModalState('posting')
    setErrorMessage('')
    setPollingCount(0)

    try {
      const endpoint =
        postType === 'single_image_li'
          ? '/api/linkedin/post-image'
          : postType === 'multi_image_li'
            ? '/api/linkedin/post-multi-image'
            : '/api/linkedin/post-text'

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content_output_id: contentOutputId,
          text,
          visibility,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to start LinkedIn post')
      }
    } catch (err) {
      setModalState('error')
      initializedRef.current = false
      setErrorMessage((err as Error).message)
    }
  }

  const handleClose = (nextOpen: boolean) => {
    if (modalState === 'posting') return
    if (!nextOpen) {
      setModalState('idle')
      initializedRef.current = false
    }
    onOpenChange(nextOpen)
  }

  const disabled = modalState === 'posting' || modalState === 'success' || loadingImages

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold flex items-center gap-2">
            <Linkedin className="h-5 w-5 text-[#0A66C2]" />
            {titleProp ?? (postType === 'multi_image_li' ? 'Post carousel to LinkedIn' : 'Post to LinkedIn')}
          </DialogTitle>
        </DialogHeader>

        {modalState === 'success' && (
          <div className="py-4 space-y-4">
            <div className="flex flex-col items-center gap-3">
              <CheckCircle className="w-12 h-12 text-emerald-500" />
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold text-foreground">
                Posted!
              </h3>
              <p className="text-sm text-muted-foreground text-center font-['Montserrat',sans-serif]">
                Your post has been published to LinkedIn.
              </p>
            </div>
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </div>
          </div>
        )}

        {modalState !== 'success' && (
          <form onSubmit={handleSubmit} className="space-y-4">
            {modalState === 'error' && (
              <div className="bg-destructive/5 border border-destructive/20 rounded-lg p-3 text-sm text-destructive font-['Montserrat',sans-serif] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            <div className="space-y-2">
              <label className="text-sm font-semibold font-['Montserrat',sans-serif]">
                Visibility
              </label>
              <Select value={visibility} onValueChange={(v) => setVisibility(v as 'PUBLIC' | 'CONNECTIONS')} disabled={disabled}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="PUBLIC">Public</SelectItem>
                  <SelectItem value="CONNECTIONS">Connections only</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {(postType === 'single_image_li' || postType === 'multi_image_li') && (
              <div className="space-y-2">
                <label className="text-sm font-semibold font-['Montserrat',sans-serif]">
                  Images to include {imageUrls.length ? `(${imageUrls.length})` : ''}
                </label>
                {loadingImages && (
                  <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                    Loading images from this output...
                  </p>
                )}
                {!loadingImages && imageUrls.length === 0 && (
                  <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                    No images were found on this content output.
                  </p>
                )}
                {imageUrls.length > 0 && (
                  <div className="grid grid-cols-3 gap-2">
                    {imageUrls.map((url) => (
                      <div key={url} className="relative w-full pb-[100%] overflow-hidden rounded-sm border bg-muted">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={url}
                          alt=""
                          className="absolute inset-0 h-full w-full object-cover"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <label className="text-sm font-semibold font-['Montserrat',sans-serif]">
                Post text
              </label>
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={8}
                disabled={disabled}
                placeholder="Write your LinkedIn post..."
              />
            </div>

            <div className="flex justify-end gap-3">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={modalState === 'posting'}>
                Cancel
              </Button>
              <Button type="submit" disabled={modalState === 'posting'}>
                {modalState === 'posting' ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Posting...
                  </>
                ) : (
                  'Post'
                )}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
