'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AuthLayout } from '@/components/auth/AuthLayout'
import { useAuthLook } from '@/components/auth/auth-look'
import { createClient } from '@/lib/supabase/client'
import { Loader2, Eye, EyeOff, AlertTriangle, ArrowLeft } from 'lucide-react'

export default function ResetPasswordPage() {
  const ui = useAuthLook()
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [validSession, setValidSession] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)

  useEffect(() => {
    const checkSession = async () => {
      const supabase = createClient()
      const { data: { session } } = await supabase.auth.getSession()

      if (session) {
        setValidSession(true)
      } else {
        setError('Invalid or expired reset link. Please request a new password reset.')
      }
    }

    checkSession()
  }, [])

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (password !== confirmPassword) {
      setError('Passwords do not match')
      return
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters long')
      return
    }

    setLoading(true)

    try {
      const supabase = createClient()
      const { error: updateError } = await supabase.auth.updateUser({
        password: password,
      })

      if (updateError) {
        setError(updateError.message)
        setLoading(false)
        return
      }

      router.push('/auth/login?reset=success')
    } catch {
      setError('An unexpected error occurred. Please try again.')
      setLoading(false)
    }
  }

  // Invalid/expired session state
  if (!validSession && error) {
    return (
      <AuthLayout>
        <div className="flex flex-col items-center text-center">
          <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-amber-50">
            <AlertTriangle className="h-8 w-8 text-amber-500" />
          </div>
          <h1 className={ui.title}>
            Invalid reset link
          </h1>
          <p className={ui.body}>
            {error}
          </p>
          <div className="mt-8 flex w-full flex-col gap-3">
            <Link href="/auth/forgot-password" className="w-full">
              <Button className={ui.primaryCta}>
                Request New Reset Link
              </Button>
            </Link>
            <Link href="/auth/login" className="w-full">
              <Button
                variant="outline"
                className={ui.outlineCta}
              >
                Back to Login
              </Button>
            </Link>
          </div>
        </div>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout tagline="Almost there.">
      {/* Back link */}
      <Link
        href="/auth/login"
        className={ui.backLink}
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Login
      </Link>

      {/* Header */}
      <div className="mb-8 space-y-2">
        <h1 className={ui.title}>
          Create new password
        </h1>
        <p className={ui.subtitle}>
          Enter your new password below
        </p>
      </div>

      {/* Error banner */}
      {error && (
        <div role={ui.nd ? 'alert' : undefined} className={ui.errorBoxReset}>
          <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-destructive">
            <svg className="h-3 w-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </div>
          <p className={ui.errorText}>{error}</p>
        </div>
      )}

      {/* Form */}
      <form onSubmit={handleResetPassword} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="password" className={ui.label}>
            New Password
          </Label>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter new password"
              required
              minLength={8}
              className={ui.inputWithToggleReset}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className={ui.toggle}
              tabIndex={ui.nd ? undefined : -1}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            Must be at least 8 characters long
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="confirmPassword" className={ui.label}>
            Confirm Password
          </Label>
          <div className="relative">
            <Input
              id="confirmPassword"
              type={showConfirmPassword ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Confirm new password"
              required
              minLength={8}
              className={ui.inputWithToggleReset}
            />
            <button
              type="button"
              onClick={() => setShowConfirmPassword(!showConfirmPassword)}
              className={ui.toggle}
              tabIndex={ui.nd ? undefined : -1}
              aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
            >
              {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <Button
          type="submit"
          disabled={loading || !validSession}
          className={ui.submit}
        >
          {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {loading ? 'Resetting...' : 'Reset Password'}
        </Button>
      </form>
    </AuthLayout>
  )
}
