'use client'

import { useState, useTransition } from 'react'
import { ArrowUpRight, Check } from 'lucide-react'
import { submitInvestorInquiry } from './actions'

const FIELD =
  'w-full rounded-sm border border-editorial-rule bg-editorial-bg px-4 py-3 font-editorial-sans text-[15px] text-editorial-ink placeholder:text-editorial-muted focus-visible:border-editorial-rust focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-editorial-rust'
const LABEL = 'font-editorial-sans text-xs font-semibold uppercase tracking-[0.14em] text-editorial-muted'

export function InvestorInquiryForm() {
  const [pending, startTransition] = useTransition()
  const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle')
  const [error, setError] = useState('')

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const formData = new FormData(e.currentTarget)
    startTransition(async () => {
      const result = await submitInvestorInquiry(formData)
      if (result.ok) {
        setStatus('success')
      } else {
        setStatus('error')
        setError(result.error)
      }
    })
  }

  if (status === 'success') {
    return (
      <div className="flex flex-col items-start gap-4 rounded-sm border border-editorial-rule bg-editorial-callout p-8">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-editorial-teal text-white">
          <Check size={18} strokeWidth={3} aria-hidden />
        </span>
        <h3 className="font-editorial-serif text-2xl text-editorial-ink">Request received.</h3>
        <p className="max-w-md font-editorial-sans text-[15px] leading-relaxed text-editorial-ink/85">
          We share the deck and supporting materials directly. Ali will be in touch
          inside 12 hours on a working day.
        </p>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      {/* Honeypot — hidden from real users, catches bots. */}
      <div className="absolute left-[-9999px]" aria-hidden="true">
        <label>
          Company website
          <input type="text" name="company_website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <label className="flex flex-col gap-2">
          <span className={LABEL}>Name</span>
          <input name="name" type="text" required maxLength={120} autoComplete="name" className={FIELD} />
        </label>
        <label className="flex flex-col gap-2">
          <span className={LABEL}>Email</span>
          <input name="email" type="email" required maxLength={160} autoComplete="email" className={FIELD} />
        </label>
        <label className="flex flex-col gap-2">
          <span className={LABEL}>Firm</span>
          <input name="firm" type="text" maxLength={160} autoComplete="organization" className={FIELD} />
        </label>
        <label className="flex flex-col gap-2">
          <span className={LABEL}>Role</span>
          <input name="role" type="text" maxLength={120} className={FIELD} />
        </label>
      </div>
      <label className="flex flex-col gap-2">
        <span className={LABEL}>What would you like to know?</span>
        <textarea name="message" rows={4} maxLength={2000} className={FIELD} />
      </label>

      {status === 'error' && (
        <p className="font-editorial-sans text-sm text-editorial-rust" role="alert">
          {error}
        </p>
      )}

      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="group inline-flex items-center gap-2 rounded-sm bg-editorial-rust px-7 py-4 font-editorial-sans text-base font-medium text-white shadow-sm transition-colors duration-300 hover:bg-editorial-rust-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-editorial-rust focus-visible:ring-offset-2 focus-visible:ring-offset-editorial-bg disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending ? 'Sending…' : 'Request the deck'}
          <ArrowUpRight
            size={18}
            className="transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
            aria-hidden
          />
        </button>
        <span className="font-editorial-sans text-sm text-editorial-muted">
          Replies inside 12 hours, every working day.
        </span>
      </div>
    </form>
  )
}
