'use client'

/**
 * ENG-1144 — staff pick the client account that pays for this workspace. Search by email, pick an
 * existing account, done: no client acceptance step. Picking an account does NOT let it into the
 * workspace.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { clientUsageHeadline, type ClientUsageDisplay } from '@/lib/usage/client-usage-display'

interface AccountRow {
  publisherId: string
  email: string | null
  displayName: string | null
  isStaff: boolean
}

interface PanelState {
  account: (AccountRow & { setAt: string | null }) | null
  usage: ClientUsageDisplay | null
}

export function BillingAccountPanel({ workspaceId }: { workspaceId: string }) {
  const [state, setState] = useState<PanelState | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<AccountRow[]>([])
  const [searching, setSearching] = useState(false)
  const [saving, setSaving] = useState(false)
  const endpoint = `/api/clients/${workspaceId}/billing-account`
  const searchSeq = useRef(0)

  useEffect(() => {
    let cancelled = false
    fetch(endpoint)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status))
        return (await res.json()) as PanelState
      })
      .then((data) => { if (!cancelled) setState(data) })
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

  const save = useCallback(async (publisherId: string | null) => {
    setSaving(true)
    try {
      const res = await fetch(endpoint, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publisherId }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(typeof body.error === 'string' ? body.error : 'Could not save — try again.')
        return
      }
      setState(body as PanelState)
      setQuery('')
      setResults([])
      toast.success(publisherId ? 'Billing account saved' : 'A47 pays for this workspace again')
    } finally {
      setSaving(false)
    }
  }, [endpoint])

  return (
    <section className="bg-card border rounded-lg p-5 mb-6" data-testid="billing-account-panel">
      <h2 className="font-display text-base font-semibold text-foreground mb-1">Who pays</h2>
      <p className="font-sans text-xs text-muted-foreground mb-4">
        Everything this workspace does uses this account&apos;s weekly usage, then its extra usage.
        Until you pick one, A47 pays. Picking an account does not give it access to this workspace.
      </p>

      {loadError && <p className="font-sans text-sm text-destructive">Could not load the billing account.</p>}

      {state && (
        <div className="mb-4 space-y-1">
          {state.account ? (
            <p className="font-sans text-sm text-foreground">
              Billed to <strong>{state.account.email ?? state.account.displayName ?? 'an account'}</strong>
              {state.account.isStaff && <span className="text-muted-foreground"> (a staff account — A47 pays)</span>}
            </p>
          ) : (
            <p className="font-sans text-sm text-foreground">No client account picked — A47 pays.</p>
          )}
          {state.usage && state.usage.state === 'client' && (
            <p className="font-sans text-xs text-muted-foreground">{clientUsageHeadline(state.usage)}</p>
          )}
        </div>
      )}

      <label className="font-sans text-xs font-medium text-foreground" htmlFor="billing-account-search">
        {state?.account ? 'Change the account' : 'Find the client’s account'}
      </label>
      <Input
        id="billing-account-search"
        type="email"
        inputMode="email"
        autoComplete="off"
        placeholder="Type the start of their email"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="mt-1"
        disabled={saving}
      />
      {query.trim().length >= 3 && (
        <ul className="mt-2 divide-y rounded-md border" aria-label="Matching accounts">
          {searching && results.length === 0 && (
            <li className="px-3 py-2 font-sans text-xs text-muted-foreground">Searching…</li>
          )}
          {!searching && results.length === 0 && (
            <li className="px-3 py-2 font-sans text-xs text-muted-foreground">
              No account with that email. The client needs to sign up first.
            </li>
          )}
          {results.map((row) => (
            <li key={row.publisherId} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="truncate font-sans text-sm text-foreground">{row.email}</p>
                {(row.displayName || row.isStaff) && (
                  <p className="truncate font-sans text-xs text-muted-foreground">
                    {row.displayName}{row.isStaff ? `${row.displayName ? ' · ' : ''}Staff — A47 would pay` : ''}
                  </p>
                )}
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={saving || row.publisherId === state?.account?.publisherId}
                onClick={() => void save(row.publisherId)}
              >
                {row.publisherId === state?.account?.publisherId ? 'Current' : 'Bill this account'}
              </Button>
            </li>
          ))}
        </ul>
      )}

      {state?.account && (
        <Button
          size="sm"
          variant="ghost"
          className="mt-3 px-0 text-muted-foreground"
          disabled={saving}
          onClick={() => void save(null)}
        >
          Stop billing this account (A47 pays)
        </Button>
      )}
    </section>
  )
}
