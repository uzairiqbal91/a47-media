'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { ArrowLeft, Eye, EyeOff, Check } from 'lucide-react'

export default function SignUpPage() {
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

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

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

    try {
      const supabase = createClient()
      const { data, error: signUpError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            display_name: displayName,
          },
        },
      })

      if (signUpError) {
        setError(signUpError.message)
        setLoading(false)
        return
      }

      if (data.user) {
        if (data.user.identities && data.user.identities.length === 0) {
          setError('An account with this email already exists')
          setLoading(false)
          return
        }

        setSuccess(true)
        setLoading(false)

        if (data.session) {
          setTimeout(() => {
            router.push('/dashboard')
            router.refresh()
          }, 2000)
        }
      }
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
            <Check className="w-8 h-8 text-emerald-500" strokeWidth={2} />
          </div>
          <h1 className="font-heading text-2xl font-semibold text-gray-900 mb-2">
            Account created
          </h1>
          <p className="text-gray-500 text-sm mb-6">
            Check your email to confirm your account, or you&apos;ll be redirected to the dashboard
            shortly.
          </p>
          <Link href="/auth/login">
            <button className="h-11 w-full rounded-lg bg-[#FF3C51] font-semibold text-white shadow-md shadow-[#FF3C51]/20 hover:bg-[#E7000B] transition-colors text-sm">
              Go to Login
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

      {/* Sign Up Card */}
      <div className="w-full max-w-[440px] rounded-lg bg-white p-8 shadow-[0_2px_8px_rgba(0,0,0,0.04)] border border-gray-200 sm:p-10">
        <div className="mb-8 text-center space-y-2">
          <h1 className="font-heading text-2xl font-semibold text-gray-900">
            Create your account
          </h1>
          <p className="text-sm text-gray-500">Start transforming news into your content</p>
        </div>

        {error && (
          <div className="bg-rose-50 border border-rose-200 rounded-lg p-4 mb-6">
            <p className="text-rose-800 text-sm">{error}</p>
          </div>
        )}

        <form onSubmit={handleSignUp} className="space-y-5">
          <div className="space-y-2">
            <label htmlFor="displayName" className="text-sm font-bold text-gray-900">
              Display Name
            </label>
            <input
              id="displayName"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Your name"
              required
              className="w-full h-11 rounded-lg border border-gray-200 bg-white px-4 text-sm placeholder:text-gray-400 focus:outline-none focus:border-[#FF3C51] focus:ring-2 focus:ring-[#FF3C51]/20 transition-all"
            />
          </div>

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

          <div className="space-y-2">
            <label htmlFor="password" className="text-sm font-bold text-gray-900">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                required
                className="w-full h-11 rounded-lg border border-gray-200 bg-white px-4 pr-11 text-sm placeholder:text-gray-400 focus:outline-none focus:border-[#FF3C51] focus:ring-2 focus:ring-[#FF3C51]/20 transition-all"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                tabIndex={-1}
              >
                {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="confirmPassword" className="text-sm font-bold text-gray-900">
              Confirm Password
            </label>
            <div className="relative">
              <input
                id="confirmPassword"
                type={showConfirmPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                required
                className="w-full h-11 rounded-lg border border-gray-200 bg-white px-4 pr-11 text-sm placeholder:text-gray-400 focus:outline-none focus:border-[#FF3C51] focus:ring-2 focus:ring-[#FF3C51]/20 transition-all"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                tabIndex={-1}
              >
                {showConfirmPassword ? (
                  <EyeOff className="w-5 h-5" />
                ) : (
                  <Eye className="w-5 h-5" />
                )}
              </button>
            </div>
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
              'Create Account'
            )}
          </button>
        </form>

        <div className="my-6 flex items-center gap-4">
          <div className="h-px flex-1 bg-gray-200" />
          <span className="text-xs text-gray-500">Already have an account?</span>
          <div className="h-px flex-1 bg-gray-200" />
        </div>

        <Link href="/auth/login">
          <button className="h-11 w-full rounded-lg border border-gray-200 bg-white font-semibold text-gray-900 hover:bg-gray-50 transition-colors text-sm">
            Sign In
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
