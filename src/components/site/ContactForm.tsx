'use client'

import { useRef, useState, useTransition } from 'react'
import { PlainButton } from '@/components/ui/plain-button'
import { sendContactForm, type ContactResult } from '@/app/(site)/contact/actions'

const TO_NAME = 'Andre at A47'
const TO_EMAIL = 'andre@a47.ae'

// The contact page's mail window (Fish's pick E, 11 Oct): To is fixed, the visitor fills From,
// About and the message, and Send posts to the server action, which emails the team.
export function ContactForm() {
  const formRef = useRef<HTMLFormElement>(null)
  const [pending, startTransition] = useTransition()
  const [result, setResult] = useState<ContactResult | null>(null)

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    startTransition(async () => {
      const res = await sendContactForm(data)
      setResult(res)
      if (res.ok) formRef.current?.reset()
    })
  }

  if (result?.ok) {
    return (
      <div className="composer sent" role="status">
        <h2>Message sent</h2>
        <p>Thanks for writing in. Replies come from {TO_EMAIL}.</p>
        <PlainButton type="button" className="textlink" onClick={() => setResult(null)}>Write another</PlainButton>
      </div>
    )
  }

  const err = result && !result.ok ? result : null
  return (
    <form ref={formRef} className="composer" onSubmit={onSubmit} noValidate aria-busy={pending}>
      <div className="row">
        <span className="label">To</span>
        <span className="to">{TO_NAME} <span>{TO_EMAIL}</span></span>
      </div>
      <label className={`row${err?.field === 'email' ? ' invalid' : ''}`}>
        <span className="label">From</span>
        <input
          className="field"
          type="email"
          name="email"
          required
          autoComplete="email"
          placeholder="example@gmail.com"
          aria-invalid={err?.field === 'email' || undefined}
          aria-describedby={err ? 'contact-error' : undefined}
        />
      </label>
      <label className="row">
        <span className="label">About</span>
        <input className="field" type="text" name="about" placeholder="What’s it about?" maxLength={160} />
      </label>
      <label className="body">
        <span className="sr-only">Message</span>
        <textarea
          className="field"
          name="message"
          rows={9}
          required
          placeholder="Hi Andre,"
          maxLength={4000}
          aria-invalid={err?.field === 'message' || undefined}
          aria-describedby={err ? 'contact-error' : undefined}
        />
      </label>
      {/* Honeypot: hidden from people and assistive tech, filled only by bots. */}
      <div className="hp" aria-hidden="true">
        <label>Company website<input type="text" name="company_website" tabIndex={-1} autoComplete="off" /></label>
      </div>
      <div className="bar">
        <p className="note" id="contact-error" aria-live="polite">
          {err ? <span className="error">{err.error}</span> : `Replies come from ${TO_EMAIL}.`}
        </p>
        <PlainButton type="submit" className="pill" disabled={pending}>
          {pending ? 'Sending…' : <>Send <span aria-hidden="true">→</span></>}
        </PlainButton>
      </div>
    </form>
  )
}
