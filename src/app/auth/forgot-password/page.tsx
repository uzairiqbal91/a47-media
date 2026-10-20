'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AuthLayout } from '@/components/auth/AuthLayout'
import { TurnstileChallenge, useAuthChallenge } from '@/components/auth/TurnstileChallenge'
import { useAuthLook } from '@/components/auth/auth-look'
import { createClient } from '@/lib/supabase/client'
import { Loader2, Mail, ArrowLeft } from 'lucide-react'

export default function ForgotPasswordPage() {
  const challenge = useAuthChallenge()
  const ui = useAuthLook()
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [loading, setLoading] = useState(false)

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    if (!challenge.ready) {
      setError('Please wait for verification, or retry it below.')
      setLoading(false)
      return
    }

    try {
      const supabase = createClient()

      // Path-only URL so Supabase redirect allowlist matches (query strings often fall back to Site URL).
      const redirectUrl = `${window.location.origin}/auth/recovery-callback`

      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: redirectUrl,
        ...challenge.options,
      })

      if (resetError) {
        setError(resetError.message)
        setLoading(false)
        return
      }

      setSuccess(true)
      setLoading(false)
    } catch {
      setError('An unexpected error occurred. Please try again.')
      setLoading(false)
    } finally {
      challenge.reset()
    }
  }

  if (success) {
    return (
      <AuthLayout tagline="Check your inbox.">
        <div className="flex flex-col items-center text-center">
          <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50">
            <Mail className="h-8 w-8 text-emerald-500" />
          </div>
          <h1 className={ui.title}>
            Check your email
          </h1>
          <p className={ui.body}>
            If an account exists, we&apos;ve sent a password reset link to{' '}
            <strong className="font-semibold text-foreground">{email}</strong>.
            Click the link in the email to reset your password.
          </p>
          <Link href="/auth/login" className="mt-8 w-full">
            <Button className={ui.primaryCta}>
              Back to login
            </Button>
          </Link>
          <p className="mt-4 text-xs text-muted-foreground">
            Didn&apos;t receive the email? Check your spam folder or try again.
          </p>
        </div>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      {/* Back link */}
      <Link
        href="/auth/login"
        className={ui.backLink}
      >
        <ArrowLeft className="h-4 w-4" />
        Back to login
      </Link>

      {/* Header */}
      <div className="mb-8 space-y-2">
        <h1 className={ui.title}>
          Reset password
        </h1>
        <p className={ui.subtitle}>
          Enter your email and we&apos;ll send you a reset link
        </p>
      </div>

      {/* Error banner */}
      {error && (
        <div role={ui.nd ? 'alert' : undefined} className={ui.errorBox}>
          <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-destructive">
            <svg className="h-3 w-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </div>
          <p className={ui.errorText}>{error}</p>
        </div>
      )}

      {/* Form */}
      <form onSubmit={handleResetRequest} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="email" className={ui.label}>
            Email address
          </Label>
          <Input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            required
            className={ui.input}
          />
        </div>

        <TurnstileChallenge action="recovery" onToken={challenge.setToken} resetKey={challenge.resetKey} />
        <Button
          type="submit"
          disabled={loading || !challenge.ready}
          className={ui.submit}
        >
          {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {loading ? 'Sending...' : 'Send reset link'}
        </Button>
      </form>
    </AuthLayout>
  )
}
