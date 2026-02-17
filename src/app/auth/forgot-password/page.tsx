'use client'

import { useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { ArrowLeft, Mail } from 'lucide-react'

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
      const redirectUrl = `${window.location.origin}/auth/callback?next=/auth/reset-password`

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
      <div className="min-h-screen w-full flex flex-col items-center justify-center bg-gray-50 p-4">
        <Link
          href="/"
          className="mb-8 flex items-center gap-3 hover:opacity-80 transition-opacity"
        >
          <div className="flex h-10 w-10 items-center justify-center rounded bg-[#FF3C51]">
            <span className="font-heading text-base font-bold text-white">A47</span>
          </div>
          <span className="font-heading text-xl font-bold text-gray-900">Media Workbench</span>
        </Link>

        <div className="w-full max-w-[440px] rounded-lg bg-white p-8 shadow-[0_2px_8px_rgba(0,0,0,0.04)] border border-gray-200 sm:p-10 text-center">
          <div className="w-16 h-16 bg-emerald-50 rounded-full flex items-center justify-center mx-auto mb-6">
            <Mail className="w-8 h-8 text-emerald-500" strokeWidth={1.5} />
          </div>

          <h1 className="font-heading text-2xl font-semibold text-gray-900 mb-2">
            Check your email
          </h1>
          <p className="text-gray-500 text-sm mb-6">
            We&apos;ve sent a password reset link to <strong className="text-gray-900">{email}</strong>.
            Click the link in the email to reset your password.
          </p>

          <Link href="/auth/login">
            <button className="h-11 w-full rounded-lg bg-[#FF3C51] font-semibold text-white shadow-md shadow-[#FF3C51]/20 hover:bg-[#E7000B] transition-colors text-sm">
              Back to Login
            </button>
          </Link>

          <p className="text-xs text-gray-400 mt-4">
            Didn&apos;t receive the email? Check your spam folder or try again.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center bg-gray-50 p-4">
      {/* Logo */}
      <Link
        href="/"
        className="mb-8 flex items-center gap-3 hover:opacity-80 transition-opacity"
      >
        <div className="flex h-10 w-10 items-center justify-center rounded bg-[#FF3C51]">
          <span className="font-heading text-base font-bold text-white">A47</span>
        </div>
        <span className="font-heading text-xl font-bold text-gray-900">Media Workbench</span>
      </Link>

      {/* Forgot Password Card */}
      <div className="w-full max-w-[440px] rounded-lg bg-white p-8 shadow-[0_2px_8px_rgba(0,0,0,0.04)] border border-gray-200 sm:p-10">
        <div className="mb-8 text-center space-y-2">
          <h1 className="font-heading text-2xl font-semibold text-gray-900">Reset password</h1>
          <p className="text-sm text-gray-500">
            Enter your email and we&apos;ll send you a reset link
          </p>
        </div>

        {error && (
          <div className="bg-rose-50 border border-rose-200 rounded-lg p-4 mb-6">
            <p className="text-rose-800 text-sm">{error}</p>
          </div>
        )}

        <form onSubmit={handleResetRequest} className="space-y-5">
          <div className="space-y-2">
            <label htmlFor="email" className="text-sm font-bold text-gray-900">
              Email Address
            </label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              required
              className="w-full h-11 rounded-lg border border-gray-200 bg-white px-4 text-sm placeholder:text-gray-400 focus:outline-none focus:border-[#FF3C51] focus:ring-2 focus:ring-[#FF3C51]/20 transition-all"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="h-11 w-full rounded-lg bg-[#FF3C51] font-semibold text-white shadow-md shadow-[#FF3C51]/20 hover:bg-[#E7000B] disabled:opacity-70 transition-colors text-sm"
          >
            {loading ? (
              <div className="flex items-center justify-center">
                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
              </div>
            ) : (
              'Send Reset Link'
            )}
          </button>
        </form>

        <div className="my-6 flex items-center gap-4">
          <div className="h-px flex-1 bg-gray-200" />
          <span className="text-xs text-gray-500">Remember your password?</span>
          <div className="h-px flex-1 bg-gray-200" />
        </div>

        <Link href="/auth/login">
          <button className="h-11 w-full rounded-lg border border-gray-200 bg-white font-semibold text-gray-900 hover:bg-gray-50 transition-colors text-sm">
            Back to Login
          </button>
        </Link>
      </div>

      <Link
        href="/"
        className="mt-8 flex items-center gap-2 text-sm font-medium text-gray-500 transition-colors hover:text-gray-900"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Homepage
      </Link>
    </div>
  )
}
