'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { ArrowLeft, AlertTriangle } from 'lucide-react'

export default function ResetPasswordPage() {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [validSession, setValidSession] = useState(false)

  useEffect(() => {
    const checkSession = async () => {
      const supabase = createClient()
      const {
        data: { session },
      } = await supabase.auth.getSession()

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
          <div className="w-16 h-16 bg-rose-50 rounded-full flex items-center justify-center mx-auto mb-6">
            <AlertTriangle className="w-8 h-8 text-rose-500" strokeWidth={1.5} />
          </div>

          <h1 className="font-heading text-2xl font-semibold text-gray-900 mb-2">
            Invalid reset link
          </h1>
          <p className="text-gray-500 text-sm mb-6">{error}</p>

          <Link href="/auth/forgot-password">
            <button className="h-11 w-full rounded-lg bg-[#FF3C51] font-semibold text-white shadow-md shadow-[#FF3C51]/20 hover:bg-[#E7000B] transition-colors text-sm">
              Request New Reset Link
            </button>
          </Link>

          <Link href="/auth/login" className="block mt-3">
            <button className="h-11 w-full rounded-lg border border-gray-200 bg-white font-semibold text-gray-900 hover:bg-gray-50 transition-colors text-sm">
              Back to Login
            </button>
          </Link>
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

      {/* Reset Password Card */}
      <div className="w-full max-w-[440px] rounded-lg bg-white p-8 shadow-[0_2px_8px_rgba(0,0,0,0.04)] border border-gray-200 sm:p-10">
        <div className="mb-8 text-center space-y-2">
          <h1 className="font-heading text-2xl font-semibold text-gray-900">
            Create new password
          </h1>
          <p className="text-sm text-gray-500">Enter your new password below</p>
        </div>

        {error && validSession && (
          <div className="bg-rose-50 border border-rose-200 rounded-lg p-4 mb-6">
            <p className="text-rose-800 text-sm">{error}</p>
          </div>
        )}

        <form onSubmit={handleResetPassword} className="space-y-5">
          <div className="space-y-2">
            <label htmlFor="password" className="text-sm font-bold text-gray-900">
              New Password
            </label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter new password"
              required
              minLength={8}
              className="w-full h-11 rounded-lg border border-gray-200 bg-white px-4 text-sm placeholder:text-gray-400 focus:outline-none focus:border-[#FF3C51] focus:ring-2 focus:ring-[#FF3C51]/20 transition-all"
            />
            <p className="text-xs text-gray-400">Must be at least 8 characters long</p>
          </div>

          <div className="space-y-2">
            <label htmlFor="confirmPassword" className="text-sm font-bold text-gray-900">
              Confirm Password
            </label>
            <input
              id="confirmPassword"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Confirm new password"
              required
              minLength={8}
              className="w-full h-11 rounded-lg border border-gray-200 bg-white px-4 text-sm placeholder:text-gray-400 focus:outline-none focus:border-[#FF3C51] focus:ring-2 focus:ring-[#FF3C51]/20 transition-all"
            />
          </div>

          <button
            type="submit"
            disabled={loading || !validSession}
            className="h-11 w-full rounded-lg bg-[#FF3C51] font-semibold text-white shadow-md shadow-[#FF3C51]/20 hover:bg-[#E7000B] disabled:opacity-70 transition-colors text-sm"
          >
            {loading ? (
              <div className="flex items-center justify-center">
                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
              </div>
            ) : (
              'Reset Password'
            )}
          </button>
        </form>

        <div className="text-center mt-6">
          <Link
            href="/auth/login"
            className="inline-flex items-center gap-2 text-sm font-medium text-gray-500 transition-colors hover:text-gray-900"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Login
          </Link>
        </div>
      </div>
    </div>
  )
}
