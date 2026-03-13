'use client'

import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { CheckCircle, AlertCircle, Loader2, ExternalLink, Twitter } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import type { TweetThreadOutput } from '@/types/text-content'
import { isTweetThreadOutput } from '@/types/text-content'

interface XPostModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  contentOutputId: string
  defaultText?: string
  onPosted?: () => void
}

type ModalState = 'idle' | 'posting' | 'success' | 'error'

// Allow longer text so we can split into a thread of 280-char tweets server-side.
const TWEET_MAX = 4000

export function XPostModal({ open, onOpenChange, contentOutputId, defaultText, onPosted }: XPostModalProps) {
  const [text, setText] = useState('')
  const [modalState, setModalState] = useState<ModalState>('idle')
  const [errorMessage, setErrorMessage] = useState('')
  const [tweetUrl, setTweetUrl] = useState<string | null>(null)
  const [pollingCount, setPollingCount] = useState(0)

  useEffect(() => {
    if (!open || modalState !== 'idle') return

    let cancelled = false

    const hydrateDefaultText = async () => {
      try {
        const supabase = createClient()
        const { data, error } = await supabase
          .from('content_outputs')
          .select('content')
          .eq('id', contentOutputId)
          .single()

        if (error || !data?.content) {
          if (!cancelled) {
            setText('Produced with A47 Media Workbench')
            setErrorMessage('')
            setTweetUrl(null)
            setPollingCount(0)
          }
          return
        }

        const content = data.content as unknown
        if (isTweetThreadOutput(content)) {
          const thread = content as TweetThreadOutput
          const lines = Array.from(thread.content.tweets)
            .sort((a, b) => a.position - b.position)
            .map((t) => t.text?.trim() || '')
            .filter((t) => t.length > 0)

          const threadText = lines.join('\n\n')
          if (!cancelled) {
            setText(threadText.slice(0, TWEET_MAX))
            setErrorMessage('')
            setTweetUrl(null)
            setPollingCount(0)
          }
        } else if (!cancelled) {
          const fallback = defaultText || 'Produced with A47 Media Workbench'
          setText(fallback.slice(0, TWEET_MAX))
          setErrorMessage('')
          setTweetUrl(null)
          setPollingCount(0)
        }
      } catch {
        if (!cancelled) {
          const fallback = defaultText || 'Produced with A47 Media Workbench'
          setText(fallback.slice(0, TWEET_MAX))
          setErrorMessage('')
          setTweetUrl(null)
          setPollingCount(0)
        }
      }
    }

    void hydrateDefaultText()

    return () => {
      cancelled = true
    }
  }, [open, modalState, contentOutputId, defaultText])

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
          .select('status, url, error_message')
          .eq('content_output_id', contentOutputId)
          .eq('platform', 'x')
          .maybeSingle()

        if (data?.status === 'completed') {
          setTweetUrl(data.url || null)
          setModalState('success')
          onPosted?.()
          return
        }
        if (data?.status === 'failed') {
          setModalState('error')
          setErrorMessage(data.error_message || 'X post failed. Please try again.')
          return
        }
      } catch (err) {
        console.error('[XPostModal] Poll error:', err)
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
    setModalState('posting')
    setErrorMessage('')
    setPollingCount(0)

    try {
      const res = await fetch('/api/x/post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content_output_id: contentOutputId,
          // Send full text (up to TWEET_MAX); backend will split into a thread of 280-char tweets.
          tweet_text: text.slice(0, TWEET_MAX),
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to start X post')
      }
    } catch (err) {
      setModalState('error')
      setErrorMessage((err as Error).message)
    }
  }

  const handleClose = (nextOpen: boolean) => {
    if (modalState === 'posting') return
    if (!nextOpen) setModalState('idle')
    onOpenChange(nextOpen)
  }

  const disabled = modalState === 'posting' || modalState === 'success'

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold flex items-center gap-2">
            <Twitter className="h-5 w-5 text-foreground" />
            Post to X
          </DialogTitle>
        </DialogHeader>

        {modalState === 'success' && (
          <div className="py-4 space-y-4">
            <div className="flex flex-col items-center gap-3">
              <CheckCircle className="w-12 h-12 text-emerald-500" />
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold text-foreground">
                {tweetUrl ? 'Posted!' : 'Posting in Progress'}
              </h3>
              <p className="text-sm text-muted-foreground text-center font-['Montserrat',sans-serif]">
                {tweetUrl
                  ? 'Your video has been posted to X.'
                  : 'Your tweet is being posted. It may take a moment to appear.'}
              </p>
            </div>
            {tweetUrl && (
              <a
                href={tweetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 text-sm text-primary hover:text-primary/80 font-semibold font-['Montserrat',sans-serif]"
              >
                <ExternalLink className="w-4 h-4" />
                View on X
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
              <div className="flex items-center justify-between">
                <label className="text-sm font-semibold font-['Montserrat',sans-serif]">
                  Tweet text
                </label>
                <span className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                  {text.length}/{TWEET_MAX}
                </span>
              </div>
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value.slice(0, TWEET_MAX))}
                rows={5}
                disabled={disabled}
                placeholder="Write your tweet..."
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

