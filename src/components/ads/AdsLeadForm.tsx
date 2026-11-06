'use client'

import { useState, useTransition } from 'react'
import { PlainButton } from '@/components/ui/plain-button'
import { sendContactForm } from '@/app/(site)/contact/actions'
import { trackEvent } from '@/lib/analytics/gtag'
import {
  LEAD_TO_EMAIL,
  PLATFORM_OPTIONS,
  SPEND_OPTIONS,
  leadContactFields,
  leadProblem,
  storeDomain,
  type LeadField,
} from './ads-content'

// ENG-1811: the "5 free sample ads" form. It reuses the /contact server action (Andre, 1 Nov: "use the
// existing contact us page form and repurpose it"), so a lead arrives as an email to the team inbox
// with the visitor as Reply-To. The four fields are folded into the contact form's About + message.
export function AdsLeadForm() {
  const [pending, startTransition] = useTransition()
  const [problem, setProblem] = useState<{ field?: LeadField | 'message'; error: string } | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const input = {
      email: String(form.get('email') ?? ''),
      store: String(form.get('store_url') ?? ''),
      spend: String(form.get('spend') ?? ''),
      platform: String(form.get('platform') ?? ''),
    }
    const local = leadProblem(input)
    if (local) {
      setProblem(local)
      return
    }
    const fields = leadContactFields(input)
    const data = new FormData()
    data.set('email', fields.email)
    data.set('about', fields.about)
    data.set('message', fields.message)
    data.set('company_website', String(form.get('company_website') ?? ''))
    setProblem(null)
    startTransition(async () => {
      const res = await sendContactForm(data)
      if (res.ok) {
        trackEvent('contact_request', { method: 'ads_samples_form' })
        setSentTo(storeDomain(input.store))
      } else {
        setProblem({ field: res.field, error: res.error })
      }
    })
  }

  if (sentTo) {
    return (
      <div className="ats-form sent" role="status">
        <h3>On it.</h3>
        <p>We’ll make 5 ads for {sentTo} and email them within two working days. They come from {LEAD_TO_EMAIL}; reply to that email with anything you want us to know.</p>
      </div>
    )
  }

  const bad = (f: LeadField) => problem?.field === f || undefined
  return (
    <form className="ats-form" onSubmit={onSubmit} noValidate aria-busy={pending} aria-labelledby="ats-form-title">
      <h3 id="ats-form-title">Get 5 free sample ads</h3>
      <p className="ats-form-sub">Made for your store, in two working days.</p>

      <label className="fld" data-invalid={bad('email')}>
        <span>Work email</span>
        <input type="email" name="email" autoComplete="email" placeholder="you@yourbrand.com" maxLength={160} aria-invalid={bad('email')} aria-describedby="ats-form-note" />
      </label>
      <label className="fld" data-invalid={bad('store')}>
        <span>Store or app link</span>
        <input type="text" name="store_url" inputMode="url" autoComplete="url" placeholder="yourbrand.com" maxLength={200} aria-invalid={bad('store')} aria-describedby="ats-form-note" />
      </label>
      <label className="fld" data-invalid={bad('spend')}>
        <span>Monthly ad spend</span>
        <select name="spend" defaultValue="" aria-invalid={bad('spend')} aria-describedby="ats-form-note">
          <option value="" disabled>Choose a range</option>
          {SPEND_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      </label>
      <fieldset className="fld" data-invalid={bad('platform')}>
        <legend>Where you advertise most</legend>
        <div className="chips">
          {PLATFORM_OPTIONS.map((o) => (
            <label className="chip" key={o}>
              <input type="radio" name="platform" value={o} aria-invalid={bad('platform')} />
              <span>{o}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {/* Honeypot from the contact form: hidden from people and assistive tech, filled only by bots. */}
      <div className="hp" aria-hidden="true">
        <label>Company website<input type="text" name="company_website" tabIndex={-1} autoComplete="off" /></label>
      </div>

      <PlainButton type="submit" className="pill block" disabled={pending}>
        {pending ? 'Sending…' : <>Send me 5 ads <span aria-hidden="true">→</span></>}
      </PlainButton>
      <p className="ats-form-note" id="ats-form-note" aria-live="polite">
        {problem ? <span className="error">{problem.error}</span> : 'No call, no card. We reply from a real inbox.'}
      </p>
    </form>
  )
}
