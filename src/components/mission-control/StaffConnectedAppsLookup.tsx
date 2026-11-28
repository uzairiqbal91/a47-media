'use client'

/**
 * ENG-2103 — Mission Control › Connected apps: staff type a person's email and get that person's
 * Settings › Connected apps list, with Disconnect. The list is the person's own component
 * (`ConnectedApps`) in staff mode; the server re-checks staff on every call.
 */

import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ConnectedApps, type ConnectedAppView, type StaffConnectedAppsTarget } from '@/components/settings/ConnectedApps'

export function StaffConnectedAppsLookup() {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [target, setTarget] = useState<StaffConnectedAppsTarget | null>(null)
  const [lookupCount, setLookupCount] = useState(0)

  const lookUp = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      const response = await fetch(`/api/mission-control/connected-apps?email=${encodeURIComponent(email.trim())}`)
      const body = await response.json().catch(() => ({})) as {
        error?: string
        person?: { id: string; email: string }
        apps?: ConnectedAppView[]
      }
      if (!response.ok || !body.person) {
        setTarget(null)
        setMessage(body.error ?? 'We couldn’t look that person up. Please try again.')
        return
      }
      setTarget({ publisherId: body.person.id, email: body.person.email, initialApps: Array.isArray(body.apps) ? body.apps : [] })
      setLookupCount((count) => count + 1)
    } catch {
      setTarget(null)
      setMessage('We couldn’t look that person up. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={(event) => void lookUp(event)} className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <label className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="text-sm font-medium text-foreground">Person&apos;s email</span>
          <Input
            type="email"
            required
            autoComplete="off"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@example.com"
            className="min-h-10"
          />
        </label>
        <Button type="submit" disabled={busy || !email.trim()} className="a47-press min-h-10 rounded-control">
          {busy ? 'Looking up…' : 'Look up'}
        </Button>
      </form>
      {message && <p role="alert" className="type-body-sm text-destructive">{message}</p>}
      {target && <ConnectedApps key={`${target.publisherId}-${lookupCount}`} staff={target} />}
    </div>
  )
}
