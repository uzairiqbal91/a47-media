'use client'

import { useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CheckCircle, AlertCircle, Loader2, ExternalLink, Instagram } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

interface InstagramAccount {
  instagram_account_id: string
  page_name: string
}

interface InstagramPostModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  contentOutputId: string
  defaultCaption?: string
  onPosted?: () => void
  postType?: 'reel' | 'single_image' | 'carousel'
}

type ModalState = 'idle' | 'posting' | 'success' | 'error'

export function InstagramPostModal({
  open,
  onOpenChange,
  contentOutputId,
  defaultCaption,
  onPosted,
  postType = 'reel',
}: InstagramPostModalProps) {
  const [caption, setCaption] = useState('')
  const [accounts, setAccounts] = useState<InstagramAccount[]>([])
  const [selectedAccountId, setSelectedAccountId] = useState<string>('')
  const [modalState, setModalState] = useState<ModalState>('idle')
  const [errorMessage, setErrorMessage] = useState('')
  const [permalink, setPermalink] = useState<string | null>(null)
  const [pollingCount, setPollingCount] = useState(0)
  const [imageUrls, setImageUrls] = useState<string[]>([])
  const [loadingAccounts, setLoadingAccounts] = useState(false)
  const [loadingImages, setLoadingImages] = useState(false)
  const initializedRef = useRef(false)

  // Data loading effect -- uses separate booleans to avoid race condition
  useEffect(() => {
    if (!open) {
      initializedRef.current = false
      return
    }
    if (initializedRef.current) return
    initializedRef.current = true

    setCaption(defaultCaption || 'Produced with A47 Media Workbench')
    setErrorMessage('')
    setPermalink(null)
    setPollingCount(0)
    setImageUrls([])
    setModalState('idle')

    // Load accounts
    setLoadingAccounts(true)
    fetch('/api/instagram/accounts')
      .then(r => r.ok ? r.json() : { accounts: [] })
      .then(data => {
        const fetched: InstagramAccount[] = data.accounts ?? []
        setAccounts(fetched)
        if (fetched.length > 0) {
          setSelectedAccountId(fetched[0].instagram_account_id)
        } else {
          setSelectedAccountId('')
        }
      })
      .catch(() => {
        setAccounts([])
        setSelectedAccountId('')
      })
      .finally(() => setLoadingAccounts(false))

    // Load images for image-based post types
    if (postType === 'single_image' || postType === 'carousel') {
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
  }, [open, defaultCaption, postType, contentOutputId])

  useEffect(() => {
    if (modalState !== 'posting' || !contentOutputId) return

    let cancelled = false
    const poll = async () => {
      if (cancelled || pollingCount >= 36) { // 3 minutes max
        if (!cancelled && pollingCount >= 36) setModalState('success')
        return
      }

      try {
        const supabase = createClient()
        const { data } = await supabase
          .from('content_output_posts')
          .select('status, url, error_message')
          .eq('content_output_id', contentOutputId)
          .eq('platform', 'instagram')
          .maybeSingle()

        if (data?.status === 'completed') {
          setPermalink(data.url || null)
          setModalState('success')
          onPosted?.()
          return
        }
        if (data?.status === 'failed') {
          setModalState('error')
          initializedRef.current = false
          setErrorMessage(data.error_message || 'Instagram publish failed. Please try again.')
          return
        }
      } catch (err) {
        console.error('[InstagramPostModal] Poll error:', err)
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
    if (!selectedAccountId) {
      setErrorMessage('Please select an Instagram account.')
      setModalState('error')
      initializedRef.current = false
      return
    }

    setModalState('posting')
    setErrorMessage('')
    setPollingCount(0)

    try {
      let endpoint = '/api/instagram/post-video'
      if (postType === 'single_image') {
        endpoint = '/api/instagram/post-image'
      } else if (postType === 'carousel') {
        endpoint = '/api/instagram/post-carousel'
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content_output_id: contentOutputId,
          instagram_account_id: selectedAccountId,
          caption,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to start Instagram publish')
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

  const isLoading = loadingAccounts || loadingImages
  const disabled = modalState === 'posting' || modalState === 'success' || isLoading

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold flex items-center gap-2">
            <Instagram className="h-5 w-5 text-[#E4405F]" />
            {postType === 'single_image'
              ? 'Post image to Instagram'
              : postType === 'carousel'
                ? 'Post carousel to Instagram'
                : 'Publish to Instagram'}
          </DialogTitle>
        </DialogHeader>

        {modalState === 'success' && (
          <div className="py-4 space-y-4">
            <div className="flex flex-col items-center gap-3">
              <CheckCircle className="w-12 h-12 text-emerald-500" />
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold text-foreground">
                {permalink ? 'Reel Published!' : 'Publishing in Progress'}
              </h3>
              <p className="text-sm text-muted-foreground text-center font-['Montserrat',sans-serif]">
                {permalink
                  ? 'Your Reel has been published to Instagram.'
                  : 'Your Reel is being published. It may take a few minutes to appear.'}
              </p>
            </div>
            {permalink && (
              <a
                href={permalink}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 text-sm text-primary hover:text-primary/80 font-semibold font-['Montserrat',sans-serif]"
              >
                <ExternalLink className="w-4 h-4" />
                View on Instagram
              </a>
            )}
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
                Instagram account
              </label>
              <Select
                value={selectedAccountId}
                onValueChange={setSelectedAccountId}
                disabled={disabled || accounts.length === 0}
              >
                <SelectTrigger>
                  <SelectValue placeholder={loadingAccounts ? 'Loading...' : accounts.length ? 'Select account' : 'No accounts found'} />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map(a => (
                    <SelectItem key={a.instagram_account_id} value={a.instagram_account_id}>
                      {a.page_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {accounts.length === 0 && !loadingAccounts && (
                <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                  No connected Instagram business accounts found.
                </p>
              )}
            </div>

            {(postType === 'single_image' || postType === 'carousel') && (
              <div className="space-y-2">
                <label className="text-sm font-semibold font-['Montserrat',sans-serif]">
                  Images to include {imageUrls.length ? `(${imageUrls.length})` : ''}
                </label>
                <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                  Images will be published as high-quality JPEGs for Instagram.
                </p>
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
                    {imageUrls.map(url => (
                      <div key={url} className="relative w-full pb-[100%] overflow-hidden rounded-sm border bg-muted">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url} alt="" className="absolute inset-0 h-full w-full object-cover" />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <label className="text-sm font-semibold font-['Montserrat',sans-serif]">
                Caption
              </label>
              <Textarea
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                rows={5}
                disabled={disabled}
                placeholder="Write a caption..."
              />
            </div>

            <div className="flex justify-end gap-3">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={modalState === 'posting'}>
                Cancel
              </Button>
              <Button type="submit" disabled={modalState === 'posting' || loadingAccounts || !selectedAccountId}>
                {modalState === 'posting' ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Publishing...
                  </>
                ) : (
                  'Publish'
                )}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
