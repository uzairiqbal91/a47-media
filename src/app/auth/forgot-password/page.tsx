'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AuthLayout } from '@/components/auth/AuthLayout'
import { createClient } from '@/lib/supabase/client'
import { Loader2, Mail, ArrowLeft } from 'lucide-react'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [loading, setLoading] = useState(false)

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      const supabase = createClient()

      // Path-only URL so Supabase redirect allowlist matches (query strings often fall back to Site URL).
      const redirectUrl = `${window.location.origin}/auth/recovery-callback`

      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: redirectUrl,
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
    }
  }

  if (success) {
    return (
      <AuthLayout tagline="Check your inbox.">
        <div className="flex flex-col items-center text-center">
          <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50">
            <Mail className="h-8 w-8 text-emerald-500" />
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground lg:text-3xl">
            Check your email
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            We&apos;ve sent a password reset link to{' '}
            <strong className="font-semibold text-foreground">{email}</strong>.
            Click the link in the email to reset your password.
          </p>
          <Link href="/auth/login" className="mt-8 w-full">
            <Button className="h-11 w-full rounded-[8px] font-semibold shadow-[0px_10px_15px_rgba(255,60,81,0.2),0px_4px_6px_rgba(255,60,81,0.2)] transition-all duration-300 hover:brightness-110 hover:shadow-[0px_14px_20px_rgba(255,60,81,0.3),0px_6px_8px_rgba(255,60,81,0.3)]">
              Back to Login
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
    <AuthLayout tagline="AI-powered content at scale.">
      {/* Back link */}
      <Link
        href="/auth/login"
        className="mb-8 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Login
      </Link>

      {/* Header */}
      <div className="mb-8 space-y-2">
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground lg:text-3xl">
          Reset password
        </h1>
        <p className="text-sm text-muted-foreground">
          Enter your email and we&apos;ll send you a reset link
        </p>
      </div>

      {/* Error banner */}
      {error && (
        <div className="mb-6 flex items-start gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-4">
          <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-destructive">
            <svg className="h-3 w-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </div>
          <p className="text-sm text-destructive">{error}</p>
        </div>
      )}

      {/* Form */}
      <form onSubmit={handleResetRequest} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="email" className="text-sm font-medium text-foreground">
            Email Address
          </Label>
          <Input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            required
            className="h-11 rounded-lg px-4 text-sm"
          />
        </div>

        <Button
          type="submit"
          disabled={loading}
          className="h-11 w-full rounded-[8px] bg-primary font-semibold text-primary-foreground shadow-[0px_10px_15px_rgba(255,60,81,0.2),0px_4px_6px_rgba(255,60,81,0.2)] transition-all duration-300 hover:brightness-110 hover:shadow-[0px_14px_20px_rgba(255,60,81,0.3),0px_6px_8px_rgba(255,60,81,0.3)] disabled:opacity-70"
        >
          {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {loading ? 'Sending...' : 'Send Reset Link'}
        </Button>
      </form>
    </AuthLayout>
  )
}
