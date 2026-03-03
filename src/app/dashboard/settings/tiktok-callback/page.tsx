'use client'

import { useEffect, useState } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CheckCircle, AlertCircle, Loader2 } from 'lucide-react'

function TikTokIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-2.88 2.5 2.89 2.89 0 01-2.88-2.88 2.89 2.89 0 012.88-2.88c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 00-.79-.05A6.34 6.34 0 003.15 15.3a6.34 6.34 0 0010.86 4.46 6.3 6.3 0 001.86-4.49V8.74a8.18 8.18 0 004.72 1.5V6.79a4.84 4.84 0 01-1-.1z" />
    </svg>
  )
}

export default function TikTokCallbackPage() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading')
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    const code = searchParams.get('code')
    const error = searchParams.get('error')
    const state = searchParams.get('state')

    if (error) {
      setStatus('error')
      setErrorMessage(
        error === 'user_cancelled' || error === 'access_denied'
          ? 'You cancelled the TikTok connection.'
          : `TikTok returned an error: ${error}`
      )
      return
    }

    if (!code) {
      setStatus('error')
      setErrorMessage('No authorization code received from TikTok.')
      return
    }

    // Exchange code for tokens
    async function exchangeCode() {
      try {
        const res = await fetch('/api/tiktok/access-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, state }),
        })

        if (!res.ok) {
          const data = await res.json()
          throw new Error(data.error || 'Token exchange failed')
        }

        setStatus('success')
        // Redirect to Settings after a brief success message
        setTimeout(() => {
          router.push('/dashboard/settings?tab=integrations&tiktok=connected')
        }, 2000)
      } catch (err) {
        setStatus('error')
        setErrorMessage((err as Error).message)
      }
    }

    exchangeCode()
  }, [searchParams, router])

  return (
    <div className="flex items-center justify-center min-h-[60vh]">
      <div className="max-w-md w-full rounded-lg border bg-card p-8 text-center space-y-4">
        <div className="flex justify-center">
          <div className="w-14 h-14 rounded-full bg-black/10 flex items-center justify-center">
            <TikTokIcon className="w-7 h-7" />
          </div>
        </div>

        {status === 'loading' && (
          <>
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-foreground">
              Connecting TikTok...
            </h2>
            <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
              Please wait while we connect your TikTok account.
            </p>
            <Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" />
          </>
        )}

        {status === 'success' && (
          <>
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-foreground">
              TikTok Connected!
            </h2>
            <div className="flex justify-center">
              <CheckCircle className="w-10 h-10 text-emerald-500" />
            </div>
            <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
              Redirecting you back to Settings...
            </p>
          </>
        )}

        {status === 'error' && (
          <>
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-foreground">
              Connection Failed
            </h2>
            <div className="flex justify-center">
              <AlertCircle className="w-10 h-10 text-destructive" />
            </div>
            <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
              {errorMessage}
            </p>
            <div className="flex justify-center gap-3 pt-2">
              <Button
                variant="outline"
                onClick={() => router.push('/dashboard/settings?tab=integrations')}
                className="font-['Montserrat',sans-serif] font-semibold"
              >
                Back to Settings
              </Button>
              <Button
                onClick={() => {
                  setStatus('loading')
                  // Re-initiate OAuth flow
                  fetch('/api/tiktok')
                    .then(r => r.json())
                    .then(data => {
                      if (data.auth_url) {
                        window.location.href = data.auth_url
                      } else {
                        setStatus('error')
                        setErrorMessage(data.error || 'Failed to start OAuth flow')
                      }
                    })
                    .catch(() => {
                      setStatus('error')
                      setErrorMessage('Network error. Please try again.')
                    })
                }}
                className="bg-primary hover:bg-primary/85 text-white font-['Montserrat',sans-serif] font-semibold"
              >
                Try Again
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
