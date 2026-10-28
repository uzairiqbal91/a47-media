'use client'

import { useState, useTransition } from 'react'
import { PlainButton } from '@/components/ui/plain-button'
import { requestTalk, type TalkResult } from '@/app/(site)/about-us/actions'

// Closing box on /about-us: one email field and "Talk to us" (Fish, 15 Oct).
export function TalkForm() {
  const [pending, startTransition] = useTransition()
  const [result, setResult] = useState<TalkResult | null>(null)

  if (result?.ok) {
    return (
      <p className="talk-done" role="status">
        Thanks. Our team will get back to you soon.
      </p>
    )
  }

  return (
    <form
      className="talk"
      noValidate
      aria-busy={pending}
      onSubmit={(e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        startTransition(async () => setResult(await requestTalk(data)))
      }}
    >
      <label className="sr-only" htmlFor="talk-email">Work email</label>
      <input
        id="talk-email"
        type="email"
        name="email"
        required
        autoComplete="email"
        placeholder="you@company.com"
        aria-invalid={result && !result.ok ? true : undefined}
        aria-describedby={result && !result.ok ? 'talk-error' : undefined}
      />
      <input type="text" name="company_website" tabIndex={-1} autoComplete="off" className="hp" aria-hidden="true" />
      <PlainButton className="pill" type="submit" disabled={pending}>{pending ? 'Sending…' : 'Talk to us'}</PlainButton>
      {result && !result.ok && <p id="talk-error" className="talk-error" role="alert">{result.error}</p>}
    </form>
  )
}
