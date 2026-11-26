'use client'

/**
 * ENG-1986 — Settings › API & MCP › Connected apps. The apps (Claude, ChatGPT, Cursor…) a person
 * connected to their A47 account by signing in, with a Disconnect button for each.
 *
 *   GET    /api/connected-apps             → { apps }
 *   DELETE /api/connected-apps/:clientId   → { disconnected: true }
 *
 * The name shown is where the app sends people back, never the name it gave itself; that one is shown
 * small, as unverified. Disconnect ends the app's sign-in; an access pass it already has runs out
 * within the hour, which the copy says.
 *
 * ENG-2103: Mission Control › Connected apps reuses this list for staff, with `staff` set: the apps
 * come in `staff.initialApps` from the staff lookup and Disconnect calls the staff route.
 */

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type ConnectedAppView = {
  clientId: string
  label: string
  claimedName: string
  connectedAt: string
  lastSignInAt: string
}

const formatDate = (value: string) => new Date(value).toLocaleDateString('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

/** Staff acting on another person's account (ENG-2103). */
export type StaffConnectedAppsTarget = {
  publisherId: string
  email: string
  initialApps: ConnectedAppView[]
}

export function ConnectedApps({ staff }: { staff?: StaffConnectedAppsTarget } = {}) {
  const [apps, setApps] = useState<ConnectedAppView[]>(staff?.initialApps ?? [])
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>(staff ? 'ready' : 'loading')
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<{ id: string; message: string } | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const load = useCallback(async () => {
    setLoadState('loading')
    try {
      const response = await fetch(staff ? `/api/mission-control/connected-apps?email=${encodeURIComponent(staff.email)}` : '/api/connected-apps')
      if (!response.ok) throw new Error('load failed')
      const body = await response.json() as { apps?: ConnectedAppView[] }
      setApps(Array.isArray(body.apps) ? body.apps : [])
      setLoadState('ready')
    } catch {
      setLoadState('error')
    }
  }, [staff])

  useEffect(() => { if (!staff) void load() }, [load, staff])

  const disconnect = async (app: ConnectedAppView) => {
    if (busyId) return
    setBusyId(app.clientId)
    setError(null)
    try {
      const response = await fetch(
        staff ? `/api/mission-control/connected-apps/${staff.publisherId}/${app.clientId}` : `/api/connected-apps/${app.clientId}`,
        { method: 'DELETE' },
      )
      if (!response.ok && response.status !== 404) {
        setError({ id: app.clientId, message: 'We couldn’t disconnect this app. Please try again.' })
        return
      }
      setApps((current) => current.filter((item) => item.clientId !== app.clientId))
      setConfirmingId(null)
      setAnnouncement(`${app.label} disconnected. It stops working within an hour.`)
    } catch {
      setError({ id: app.clientId, message: 'We couldn’t disconnect this app. Please try again.' })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section aria-labelledby="connected-apps-heading" className="flex flex-col gap-4">
      <div>
        <h3 id="connected-apps-heading" className="type-title-lg break-words text-foreground">
          {staff ? `Connected apps for ${staff.email}` : 'Connected apps'}
        </h3>
        <p className="type-body-sm mt-1 text-muted-foreground">
          {staff
            ? 'Apps this person signed in to with their A47 account. Disconnect one to stop it using their account.'
            : 'Apps you signed in to with your A47 account, like Claude or ChatGPT. Disconnect one to stop it using your account.'}
        </p>
      </div>
      <p role="status" aria-live="polite" className="sr-only">{announcement}</p>

      {loadState === 'loading' && (
        <p role="status" className="type-body-sm rounded-card border border-border bg-card px-5 py-6 text-muted-foreground">Loading connected apps…</p>
      )}
      {loadState === 'error' && (
        <div className="flex flex-wrap items-center gap-3 rounded-card border border-border bg-card px-5 py-4">
          <p role="alert" className="type-body-sm min-w-0 flex-1 text-destructive">{staff ? 'We couldn’t load this person’s connected apps.' : 'We couldn’t load your connected apps.'}</p>
          <Button type="button" variant="outline" className="a47-press min-h-10 rounded-control" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      )}
      {loadState === 'ready' && apps.length === 0 && (
        <p className="type-body-sm rounded-card border border-border bg-card px-5 py-6 text-muted-foreground">
          {staff
            ? 'This person has no connected apps.'
            : 'No apps are connected. When you sign in to A47 from Claude, ChatGPT or Cursor, it shows here.'}
        </p>
      )}
      {loadState === 'ready' && apps.length > 0 && (
        <ul className="divide-y divide-border rounded-card border border-border bg-card">
          {apps.map((app) => {
            const confirming = confirmingId === app.clientId
            const warningId = `disconnect-warning-${app.clientId}`
            return (
              <li key={app.clientId} className={cn('px-5 py-4', confirming && 'bg-background')}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="type-title-md break-words text-foreground">{app.label}</p>
                    {app.claimedName && app.claimedName.toLowerCase() !== app.label.toLowerCase() && (
                      <p className="type-caption break-words text-muted-foreground">Calls itself “{app.claimedName}”. Not checked by A47.</p>
                    )}
                    <p className="type-body-sm mt-0.5 text-muted-foreground">
                      Connected {formatDate(app.connectedAt)} · Last signed in {formatDate(app.lastSignInAt)}
                    </p>
                  </div>
                  {!confirming && (
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={`Disconnect ${app.label}`}
                      className="a47-press min-h-10 rounded-control"
                      onClick={() => { setError(null); setConfirmingId(app.clientId) }}
                    >
                      Disconnect
                    </Button>
                  )}
                </div>
                {confirming && (
                  <div className="mt-3 flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-center">
                    <p id={warningId} className="type-body-sm min-w-0 flex-1 text-foreground">
                      {staff
                        ? `${app.label} stops working with this person’s account within an hour. They can connect it again by signing in.`
                        : `${app.label} stops working with your account within an hour. To use it again, connect it again.`}
                    </p>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        className="a47-press min-h-10 rounded-control text-foreground"
                        onClick={() => setConfirmingId(null)}
                      >
                        Keep connected
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        aria-describedby={warningId}
                        disabled={busyId === app.clientId}
                        className="a47-press min-h-10 rounded-control"
                        onClick={() => void disconnect(app)}
                      >
                        {busyId === app.clientId ? 'Disconnecting…' : 'Disconnect app'}
                      </Button>
                    </div>
                  </div>
                )}
                {error?.id === app.clientId && <p role="alert" className="type-body-sm mt-2 text-destructive">{error.message}</p>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
