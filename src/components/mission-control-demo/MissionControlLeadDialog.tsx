'use client'

import { useEffect, useId, useRef, useState, useTransition } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { track } from '@vercel/analytics'
import { PlainButton } from '@/components/ui/plain-button'
import { getMissionControlViewer, submitMissionControlLead } from '@/app/mission-control/demo/actions'
import {
  DEFAULT_LEAD_DIAL,
  LEAD_COUNTRIES,
  LEAD_PHONE_MESSAGES,
  leadReturnPath,
  splitE164,
  toE164,
  type LeadPlacement,
  type LeadViewer,
} from './mission-control-demo-lead'

// The "Do this with my company" popup (Figma "MC / 08a–08g", 5–6 Oct 2026). Interest is kept on the
// visitor's account (ENG-1074), so the popup first asks who is looking:
//   signed out → "Create a free account" / "Log in", which bring them back here with the popup open;
//   signed in  → one phone number (prefilled from their profile) → "You're in!".
// It renders into the .mc-demo root so the page's scoped styles reach it. Radix keeps focus inside and
// closes on Esc and the ×; focus goes back to the page button that opened it.

interface Props {
  open: boolean
  placement: LeadPlacement
  container: HTMLElement | null
  /** The page button that opened the popup; focus goes back to it on close. */
  returnFocusTo: React.RefObject<HTMLElement | null>
  onOpenChange: (open: boolean) => void
}

/** Local review only (with MC_DEMO_LEADS_PREVIEW=1): ?preview=member shows the signed-in popup. */
function previewAs(): string | undefined {
  return new URLSearchParams(window.location.search).get('preview') ?? undefined
}

export function MissionControlLeadDialog({ open, placement, container, returnFocusTo, onOpenChange }: Props) {
  const [viewer, setViewer] = useState<LeadViewer | null>(null)
  const [dial, setDial] = useState<string>(DEFAULT_LEAD_DIAL)
  const [phone, setPhone] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [pending, startTransition] = useTransition()
  const inputRef = useRef<HTMLInputElement>(null)
  const ids = { body: useId(), phone: useId(), error: useId(), hint: useId() }

  // Ask who is looking each time the popup opens (they may have signed in since).
  useEffect(() => {
    if (!open || done) return
    let live = true
    setViewer(null)
    void getMissionControlViewer(previewAs()).then((v) => {
      if (!live) return
      setViewer(v)
      if (v.signedIn && v.phone) {
        const saved = splitE164(v.phone)
        setDial(saved.dial)
        setPhone(saved.national)
      }
    })
    return () => { live = false }
  }, [open, done])

  // Once the signed-in form shows, put the cursor in the number.
  useEffect(() => {
    if (open && viewer?.signedIn && !done) inputRef.current?.focus()
  }, [open, viewer, done])

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const checked = toE164(dial, phone)
    if (!checked.ok) {
      setError(LEAD_PHONE_MESSAGES[checked.error])
      inputRef.current?.focus()
      return
    }
    const data = new FormData(e.currentTarget)
    data.set('placement', placement)
    setError(null)
    startTransition(async () => {
      const result = await submitMissionControlLead(data)
      if (result.ok) {
        setDone(true)
        track('mc_demo_lead_submitted', { placement })
      } else if (result.signIn) {
        setViewer({ signedIn: false })
      } else {
        setError(result.error)
        inputRef.current?.focus()
      }
    })
  }

  // Sign-up / log-in come back to the demo with this popup open. In local preview the round trip is
  // simulated: straight back, as a signed-in member.
  const back = leadReturnPath(placement)
  const signUpHref = viewer?.preview ? `${back}&preview=member` : `/auth/sign-up?next=${encodeURIComponent(back)}`
  const logInHref = viewer?.preview ? `${back}&preview=member` : `/auth/login?next=${encodeURIComponent(back)}`

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="lead-scrim" />
        <Dialog.Content
          className={`lead ${done ? 'done' : ''}`}
          aria-describedby={ids.body}
          aria-busy={viewer === null || undefined}
          onOpenAutoFocus={(e) => {
            // The signed-in form focuses the number itself (above); otherwise Radix picks the first control.
            if (viewer?.signedIn && !done) e.preventDefault()
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            returnFocusTo.current?.focus()
          }}
        >
          <div className="lead-top">
            {done ? <span /> : <span className="lead-eyebrow">Mission Control</span>}
            <Dialog.Close className="lead-x" aria-label="Close">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </Dialog.Close>
          </div>

          {done ? (
            <div className="lead-done">
              <span className="lead-burst" aria-hidden="true">
                {Array.from({ length: 8 }, (_, i) => <i key={i} />)}
                <b>
                  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                </b>
              </span>
              <Dialog.Title className="lead-yes">You’re in!</Dialog.Title>
              <p id={ids.body} className="lead-body">
                Thank you for your interest.
                <br />
                We will get in touch with you soon!
              </p>
              <Dialog.Close className="btn ghost">Back to the demo</Dialog.Close>
            </div>
          ) : viewer === null ? (
            <div className="lead-form">
              <Dialog.Title className="lead-title">Let’s do this with your company</Dialog.Title>
              <p id={ids.body} className="lead-body lead-wait" role="status">One moment…</p>
            </div>
          ) : !viewer.signedIn ? (
            <div className="lead-form">
              <Dialog.Title className="lead-title">Let’s do this with your company</Dialog.Title>
              <p id={ids.body} className="lead-body">
                Make a free A47 account first. Then leave your number, and we will get in touch to set up your first week.
              </p>
              <a className="btn rust lead-submit" href={signUpHref} onClick={() => track('mc_demo_signup_click', { placement })}>
                Create a free account
              </a>
              <p className="lead-login">
                Already have an account? <a href={logInHref}>Log in</a>
              </p>
              <p className="lead-small lead-center">You’ll come straight back here to leave your number.</p>
            </div>
          ) : (
            <form className="lead-form" onSubmit={submit} noValidate>
              <Dialog.Title className="lead-title">Let’s do this with your company</Dialog.Title>
              <p id={ids.body} className="lead-body">
                We will get in touch with you to set up your first week soon!
              </p>
              <label className="lead-label" htmlFor={ids.phone}>Phone number</label>
              <div className={`lead-phone ${error ? 'bad' : ''}`}>
                <select name="dial" aria-label="Country code" value={dial} onChange={(e) => setDial(e.target.value)}>
                  {LEAD_COUNTRIES.map((c) => (
                    <option key={c.dial + c.label} value={c.dial}>
                      {c.flag} +{c.dial}
                    </option>
                  ))}
                </select>
                <input
                  ref={inputRef}
                  id={ids.phone}
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel-national"
                  placeholder="50 123 4567"
                  value={phone}
                  onChange={(e) => { setPhone(e.target.value); if (error) setError(null) }}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? `${ids.error} ${ids.hint}` : ids.hint}
                  maxLength={24}
                />
              </div>
              {error && (
                <p id={ids.error} className="lead-error" role="alert">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 7.5v5.5M12 16.5h.01" />
                  </svg>
                  {error}
                </p>
              )}
              <p id={ids.hint} className="lead-hint">
                {viewer.phone ? 'From your A47 profile. Change it here and we’ll update your profile too.' : 'We’ll also save it to your A47 profile.'}
              </p>
              {/* Honeypot: hidden from people and screen readers; bots fill it. */}
              <input className="lead-hp" type="text" name="company_website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
              <PlainButton className="btn rust lead-submit" type="submit" disabled={pending}>
                {pending ? 'Sending…' : 'Submit'}
              </PlainButton>
              <p className="lead-small">
                {viewer.email ? <>Signed in as {viewer.email}. </> : null}
                We only use it to talk to you about Mission Control. See our <a href="/privacy-policy">privacy policy</a>.
              </p>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
