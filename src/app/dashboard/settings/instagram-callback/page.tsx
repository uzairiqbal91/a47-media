'use client'

import { useEffect, useState } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CheckCircle, AlertCircle, Loader2, Instagram } from 'lucide-react'

export default function InstagramCallbackPage() {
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
        error === 'access_denied'
          ? 'You cancelled the Instagram connection.'
          : `Instagram returned an error: ${error}`
      )
      return
    }

    if (!code || !state) {
      setStatus('error')
      setErrorMessage('No authorization code received from Instagram.')
      return
    }

    async function exchangeCode() {
      try {
        const res = await fetch('/api/instagram/access-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, state }),
        })

        if (!res.ok) {
          const data = await res.json()
          throw new Error(data.error || 'Token exchange failed')
        }

        setStatus('success')
        setTimeout(() => {
          router.push('/dashboard/settings?tab=integrations&instagram=connected')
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
          <div className="w-14 h-14 rounded-full bg-pink-500/10 flex items-center justify-center">
            <Instagram className="w-7 h-7 text-[#E4405F]" />
          </div>
        </div>

        {status === 'loading' && (
          <>
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-foreground">
              Connecting Instagram...
            </h2>
            <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
              Please wait while we connect your Instagram account.
            </p>
            <Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" />
          </>
        )}

        {status === 'success' && (
          <>
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-foreground">
              Instagram Connected!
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
                  fetch('/api/instagram')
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

