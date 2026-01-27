'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/Button'
import { createClient } from '@/lib/supabase/client'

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

      // Get the current origin for redirect URL
      const redirectUrl = `${window.location.origin}/auth/reset-password`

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
    } catch (err) {
      setError('An unexpected error occurred. Please try again.')
      setLoading(false)
    }
  }

  if (success) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-gray-50 to-gray-100 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-md">
          {/* Logo */}
          <Link href="/" className="flex items-center justify-center gap-2 mb-8">
            <div className="w-10 h-10 rounded-lg bg-brand flex items-center justify-center">
              <span className="text-white font-bold">PL</span>
            </div>
            <span className="text-2xl font-bold">Publisher Lens</span>
          </Link>

          {/* Success Card */}
          <div className="bg-white/40 backdrop-blur-xl rounded-3xl border border-white/80 p-8 shadow-2xl shadow-black/5 text-center">
            <div className="w-16 h-16 bg-emerald-50 rounded-full flex items-center justify-center mx-auto mb-4">
              <svg className="w-8 h-8 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 19v-8.93a2 2 0 01.89-1.664l7-4.666a2 2 0 012.22 0l7 4.666A2 2 0 0121 10.07V19M3 19a2 2 0 002 2h14a2 2 0 002-2M3 19l6.75-4.5M21 19l-6.75-4.5M3 10l6.75 4.5M21 10l-6.75 4.5m0 0l-1.14.76a2 2 0 01-2.22 0l-1.14-.76" />
              </svg>
            </div>

            <h1 className="text-2xl font-bold text-neutral-900 mb-2">
              Check Your Email
            </h1>
            <p className="text-neutral-600 mb-6">
              We've sent a password reset link to <strong>{email}</strong>.
              Click the link in the email to reset your password.
            </p>

            <Link href="/auth/login">
              <Button variant="secondary" size="lg" fullWidth>
                Back to Login
              </Button>
            </Link>

            <p className="text-xs text-neutral-500 mt-4">
              Didn't receive the email? Check your spam folder or try again.
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-gray-50 to-gray-100 flex items-center justify-center px-6 py-12">
      <div className="w-full max-w-md">
        {/* Logo */}
        <Link href="/" className="flex items-center justify-center gap-2 mb-8">
          <div className="w-10 h-10 rounded-lg bg-brand flex items-center justify-center">
            <span className="text-white font-bold">PL</span>
          </div>
          <span className="text-2xl font-bold">Publisher Lens</span>
        </Link>

        {/* Forgot Password Card */}
        <div className="bg-white/40 backdrop-blur-xl rounded-3xl border border-white/80 p-8 shadow-2xl shadow-black/5">
          <h1 className="text-3xl font-bold text-center mb-2">Reset Password</h1>
          <p className="text-neutral-500 text-center mb-8">
            Enter your email address and we'll send you a link to reset your password
          </p>

          {error && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 mb-6">
              <p className="text-rose-800 text-sm">{error}</p>
            </div>
          )}

          <form onSubmit={handleResetRequest} className="space-y-6">
            {/* Email */}
            <div>
              <label className="block text-sm font-bold text-neutral-700 mb-2">
                Email Address
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                required
                className="w-full bg-white/60 border border-neutral-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-all"
              />
            </div>

            {/* Submit Button */}
            <Button
              type="submit"
              variant="secondary"
              size="lg"
              fullWidth
              isLoading={loading}
            >
              Send Reset Link
            </Button>
          </form>

          {/* Back to Login */}
          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-neutral-200"></div>
            </div>
            <div className="relative flex justify-center text-sm">
              <span className="px-4 bg-white/40 text-neutral-500">
                Remember your password?
              </span>
            </div>
          </div>

          <Link href="/auth/login">
            <Button variant="outline" size="lg" fullWidth>
              Back to Login
            </Button>
          </Link>
        </div>

        {/* Back to Home */}
        <div className="text-center mt-6">
          <Link
            href="/"
            className="text-sm text-neutral-500 hover:text-brand transition-colors"
          >
            ← Back to Homepage
          </Link>
        </div>
      </div>
    </div>
  )
}
