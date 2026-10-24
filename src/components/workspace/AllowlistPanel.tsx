'use client'

/**
 * ENG-1255 — staff pick the emails that may log in and see this client's Mission Control.
 * Search matches Who pays. Picking Who pays does not write this list.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { normalizeAllowlistAddress } from '@/lib/workspace/allowlist-email'

interface AccountRow {
  publisherId: string
  email: string | null
  displayName: string | null
  isStaff: boolean
}

interface AllowlistEntry {
  email: string
  createdAt: string | null
}

export function AllowlistPanel({ workspaceId }: { workspaceId: string }) {
  const [emails, setEmails] = useState<AllowlistEntry[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<AccountRow[]>([])
  const [searching, setSearching] = useState(false)
  const [saving, setSaving] = useState(false)
  const endpoint = `/api/clients/${workspaceId}/allowlist`
  const searchSeq = useRef(0)
  const selected = new Set((emails ?? []).map((row) => row.email))
  const typedEmail = normalizeAllowlistAddress(query)

  useEffect(() => {
    let cancelled = false
    fetch(endpoint)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status))
        return (await res.json()) as { emails: AllowlistEntry[] }
      })
      .then((data) => { if (!cancelled) setEmails(data.emails) })
      .catch(() => { if (!cancelled) setLoadError(true) })
    return () => { cancelled = true }
  }, [endpoint])

  useEffect(() => {
    const q = query.trim()
    if (q.length < 3) {
      setResults([])
      return
    }
    const seq = ++searchSeq.current
    const timer = setTimeout(() => {
      setSearching(true)
      fetch(`${endpoint}?q=${encodeURIComponent(q)}`)
        .then(async (res) => (res.ok ? ((await res.json()) as { accounts: AccountRow[] }).accounts : []))
        .then((accounts) => { if (seq === searchSeq.current) setResults(accounts) })
        .catch(() => { if (seq === searchSeq.current) setResults([]) })
        .finally(() => { if (seq === searchSeq.current) setSearching(false) })
    }, 300)
    return () => clearTimeout(timer)
  }, [query, endpoint])

  const add = useCallback(async (toAdd: string[]) => {
    setSaving(true)
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(toAdd.length === 1 ? { email: toAdd[0] } : { emails: toAdd }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(typeof body.error === 'string' ? body.error : 'Could not save — try again.')
        return
      }
      setEmails((body as { emails: AllowlistEntry[] }).emails)
      toast.success(toAdd.length > 1 ? 'Emails added' : 'Email added')
    } finally {
      setSaving(false)
    }
  }, [endpoint])

  const remove = useCallback(async (email: string) => {
    setSaving(true)
    try {
      const res = await fetch(`${endpoint}?email=${encodeURIComponent(email)}`, { method: 'DELETE' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(typeof body.error === 'string' ? body.error : 'Could not remove — try again.')
        return
      }
      setEmails((body as { emails: AllowlistEntry[] }).emails)
      toast.success('Email removed')
    } finally {
      setSaving(false)
    }
  }, [endpoint])

  const typedInResults = Boolean(
    typedEmail && results.some((row) => (row.email ?? '').trim().toLowerCase() === typedEmail),
  )
  const showTypedAdd = Boolean(typedEmail && !typedInResults)

  return (
    <section className="bg-card border rounded-lg p-5 mb-6" data-testid="client-allowlist-panel">
      <h2 className="font-display text-base font-semibold text-foreground mb-1">Who can review</h2>
      <p className="font-sans text-xs text-muted-foreground mb-4">
        These emails may log in and see this client&apos;s Mission Control — approve, reject,
        change-request. Staff always can. Who pays is separate: billing an account does not let it in.
      </p>

      {loadError && <p className="font-sans text-sm text-destructive">Could not load the allowlist.</p>}

      {emails && (
        <div className="mb-4">
          {emails.length === 0 ? (
            <p className="font-sans text-sm text-foreground">
              No one allowlisted except staff (who always bypass).
            </p>
          ) : (
            <ul className="divide-y rounded-md border" aria-label="Allowlisted emails">
              {emails.map((row) => (
                <li key={row.email} className="flex items-center justify-between gap-3 px-3 py-2">
                  <p className="truncate font-sans text-sm text-foreground">{row.email}</p>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground"
                    disabled={saving}
                    onClick={() => void remove(row.email)}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <label className="font-sans text-xs font-medium text-foreground" htmlFor="client-allowlist-search">
        Find an account, or type a full email
      </label>
      <Input
        id="client-allowlist-search"
        type="email"
        inputMode="email"
        autoComplete="off"
        placeholder="Type the start of their email"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || saving || !typedEmail || selected.has(typedEmail)) return
          e.preventDefault()
          void add([typedEmail])
        }}
        className="mt-1"
        disabled={saving}
      />
      {query.trim().length >= 3 && (
        <ul className="mt-2 divide-y rounded-md border" aria-label="Matching accounts">
          {searching && results.length === 0 && !showTypedAdd && (
            <li className="px-3 py-2 font-sans text-xs text-muted-foreground">Searching…</li>
          )}
          {!searching && results.length === 0 && !showTypedAdd && (
            <li className="px-3 py-2 font-sans text-xs text-muted-foreground">
              No account with that email. Type a full address to let them in when they sign up.
            </li>
          )}
          {results.map((row) => {
            const email = (row.email ?? '').trim().toLowerCase()
            const already = selected.has(email)
            return (
              <li key={row.publisherId} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate font-sans text-sm text-foreground">{row.email}</p>
                  {(row.displayName || row.isStaff) && (
                    <p className="truncate font-sans text-xs text-muted-foreground">
                      {row.displayName}{row.isStaff ? `${row.displayName ? ' · ' : ''}Staff — already bypass` : ''}
                    </p>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving || already || !email}
                  onClick={() => void add([email])}
                >
                  {already ? 'Added' : 'Allow this email'}
                </Button>
              </li>
            )
          })}
          {showTypedAdd && typedEmail && (
            <li className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="truncate font-sans text-sm text-foreground">{typedEmail}</p>
                <p className="truncate font-sans text-xs text-muted-foreground">
                  Not signed up yet — they can join later
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={saving || selected.has(typedEmail)}
                onClick={() => void add([typedEmail])}
              >
                {selected.has(typedEmail) ? 'Added' : 'Allow this email'}
              </Button>
            </li>
          )}
        </ul>
      )}
    </section>
  )
}
