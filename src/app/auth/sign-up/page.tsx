'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AuthLayout } from '@/components/auth/AuthLayout'
import { TurnstileChallenge, useAuthChallenge } from '@/components/auth/TurnstileChallenge'
import { useAuthLook } from '@/components/auth/auth-look'
import { createClient } from '@/lib/supabase/client'
import { Loader2, Eye, EyeOff, CheckCircle2 } from 'lucide-react'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'
import { trackEvent } from '@/lib/analytics/gtag'
import { safeNextPath } from '@/lib/auth/safe-next-path'
import { PlainButton } from '@/components/ui/plain-button'

// Also returned by the signup hook for a mailbox collision; keep the response neutral.
const SIGNUP_CONFIRMATION_MESSAGE = 'If this email is eligible, you will receive a verification link. Already have an account? Sign in or reset your password.'

// Where to go after signing up: an allowlisted ?next= (e.g. the Mission Control demo's popup), else the dashboard.
// Read from the URL on demand, so the page needs no Suspense boundary for useSearchParams.
function nextFromUrl(): string {
  if (typeof window === 'undefined') return DEFAULT_DASHBOARD_ROUTE
  return safeNextPath(new URLSearchParams(window.location.search).get('next'))
}

export default function SignUpPage() {
  const challenge = useAuthChallenge()
  const ui = useAuthLook()
  const router = useRouter()
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [loading, setLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [loginHref, setLoginHref] = useState('/auth/login')

  // Carry ?next= over to "Sign in", so switching to log-in still comes back to the same place.
  useEffect(() => {
    const next = nextFromUrl()
    if (next !== DEFAULT_DASHBOARD_ROUTE) setLoginHref(`/auth/login?next=${encodeURIComponent(next)}`)
  }, [])

  const handleGoogleSignIn = async () => {
    setError('')
    setLoading(true)
    try {
      const supabase = createClient()
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextFromUrl())}`,
        },
      })
      if (error) {
        setError(error.message)
        setLoading(false)
      }
    } catch {
      setError('Failed to initiate Google sign-in. Please try again.')
      setLoading(false)
    }
  }

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    if (email.split('@')[0].includes('+')) {
      setError('Please use your main email address without a + suffix.')
      setLoading(false)
      return
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match')
      setLoading(false)
      return
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters')
      setLoading(false)
      return
    }

    if (!challenge.ready) {
      setError('Please wait for verification, or retry it below.')
      setLoading(false)
      return
    }

    try {
      const supabase = createClient()
      const { data, error: signUpError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { display_name: displayName },
          ...challenge.options,
          // ENG-2251: when sign-up has somewhere to go (a plan picked on /pricing), the
          // confirmation link comes back there. Without one, the email is unchanged.
          ...(nextFromUrl() !== DEFAULT_DASHBOARD_ROUTE
            ? { emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextFromUrl())}` }
            : {}),
        },
      })

      if (signUpError) {
        if (signUpError.code === 'user_already_exists' || signUpError.code === 'email_exists'
          || signUpError.message === SIGNUP_CONFIRMATION_MESSAGE) {
          setSuccess(true)
          setLoading(false)
          return
        }
        setError(signUpError.message)
        setLoading(false)
        return
      }

      if (data.user) {
        if (data.user.identities && data.user.identities.length === 0) {
          setSuccess(true)
          setLoading(false)
          return
        }

        trackEvent('sign_up', { method: 'password' })
        setSuccess(true)
        setLoading(false)

        if (data.session) {
          setTimeout(() => {
            router.push(nextFromUrl())
            router.refresh()
          }, 2000)
        }
      }
    } catch {
      setError('An unexpected error occurred. Please try again.')
      setLoading(false)
    } finally {
      challenge.reset()
    }
  }

  if (success) {
    return (
      <AuthLayout tagline="Welcome to the team.">
        <div className="flex flex-col items-center text-center">
          <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-success/[0.08]">
            <CheckCircle2 className="h-8 w-8 text-success" />
          </div>
          <h1 className={ui.title}>
            Check your email
          </h1>
          <p className={ui.body}>
            {SIGNUP_CONFIRMATION_MESSAGE}
          </p>
          <Link href="/auth/login" className="mt-8 w-full">
            <Button className={ui.primaryCta}>
              Go to login
            </Button>
          </Link>
          <Link href="/auth/forgot-password" className="mt-4 text-sm underline underline-offset-4">
            Reset password
          </Link>
        </div>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      {/* Header */}
      <div className="mb-8 space-y-2">
        <h1 className={ui.title}>
          Create an account
        </h1>
        <p className={ui.subtitle}>
          Enter your details to get started
        </p>
        <p className={ui.subtitle}>
          Start creating with free usage every week after you confirm your email.
        </p>
      </div>

      {/* Google Sign-In */}
      <Button
        type="button"
        variant="outline"
        disabled={loading}
        onClick={handleGoogleSignIn}
        className={ui.google}
      >
        <svg className="h-5 w-5" viewBox="0 0 24 24">
          <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
          <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
          <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.21.81-.63z" fill="#FBBC05" />
          <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
        </svg>
        Continue with Google
      </Button>

      {/* Divider */}
      <div className="relative mb-6">
        <div className="absolute inset-0 flex items-center">
          <div className="h-px w-full bg-border" />
        </div>
        <div className="relative flex justify-center text-xs">
          <span className={ui.dividerLabel}>or continue with email</span>
        </div>
      </div>

      {/* Error banner */}
      {error && (
        <div role="alert" className={ui.errorBox}>
          <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-destructive">
            <svg className="h-3 w-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </div>
          <p className={ui.errorText}>{error}</p>
        </div>
      )}

      {/* Form */}
      <form onSubmit={handleSignUp} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="name" className={ui.label}>
            Full name
          </Label>
          <Input
            id="name"
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Your name"
            required
            className={ui.input}
          />
        </div>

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

        <div className="space-y-1.5">
          <Label htmlFor="password" className={ui.label}>
            Password
          </Label>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              required
              className={ui.inputWithToggle}
            />
            <PlainButton
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className={ui.toggle}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </PlainButton>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="confirmPassword" className={ui.label}>
            Confirm password
          </Label>
          <div className="relative">
            <Input
              id="confirmPassword"
              type={showConfirmPassword ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter password"
              required
              className={ui.inputWithToggle}
            />
            <PlainButton
              type="button"
              onClick={() => setShowConfirmPassword(!showConfirmPassword)}
              className={ui.toggle}
              aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
            >
              {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </PlainButton>
          </div>
        </div>

        <TurnstileChallenge action="signup" onToken={challenge.setToken} resetKey={challenge.resetKey} />
        <Button
          type="submit"
          disabled={loading || !challenge.ready}
          className={ui.submit}
        >
          {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {loading ? 'Creating account...' : 'Create account'}
        </Button>
      </form>

      {/* Login link */}
      <p className={ui.footnote}>
        Already have an account?{' '}
        <Link
          href={loginHref}
          className={ui.link}
        >
          Sign in
        </Link>
      </p>
    </AuthLayout>
  )
}
