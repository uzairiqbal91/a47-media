'use client'

import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { RealtimePostgresUpdatePayload } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import type { Credits } from '@/types/database'
import {
  balanceForUsage,
  rolledUsage,
  usageSnapshotFromResponse,
  type UsageSnapshot,
} from '@/lib/usage/usage-snapshot'
import { CreditBalanceContext, type CreditBalanceContextValue } from './credit-balance-context'

export { useOptionalCreditBalance } from './credit-balance-context'

/**
 * ENG-1142: `balance` is the usage LEFT, in US cents (this week's allowance left + extra usage),
 * so every studio's `balance >= cost` gate compares cents with cents. Staff get
 * `STAFF_UNLIMITED_BALANCE` (never blocked); chips read `usage.isStaff` and say so.
 */

const REFRESH_DEBOUNCE_MS = 500
const INITIAL_VALUE_FRESHNESS_MS = 2000

function initialSnapshot(value: UsageSnapshot | number | null | undefined): UsageSnapshot | null {
  return value && typeof value === 'object' ? value : null
}

export function CreditBalanceProvider({
  userId,
  initialUsage,
  children,
}: {
  userId: string
  /** From `getCreditsWithAutoInit` (the `usage_summary` RPC). */
  initialUsage: UsageSnapshot | null
  children: React.ReactNode
}) {
  const [fetchedUsage, setUsage] = useState<UsageSnapshot | null>(() => initialSnapshot(initialUsage))
  // ENG-1142 (b): the clock the weekly roll is judged by. Null until mount (server and browser
  // render the same thing), then set on mount and again when the week resets.
  const [clock, setClock] = useState<number | null>(null)
  const usage = useMemo(() => rolledUsage(fetchedUsage, clock), [fetchedUsage, clock])
  const balance = balanceForUsage(usage)
  const initialBalance = initialSnapshot(initialUsage)
  const supabase = useMemo(() => createClient(), [])
  const mountedAtRef = useRef(Date.now())
  const fetchingRef = useRef(false)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const doRefresh = useCallback(async () => {
    if (fetchingRef.current) return
    fetchingRef.current = true
    try {
      const res = await fetch('/api/credits', { cache: 'no-store' })
      if (res.status === 401) return
      if (!res.ok) return
      const next = usageSnapshotFromResponse(await res.json())
      if (next) setUsage(next)
    } catch {
      // Silent — next Realtime event or visibility change will reconcile
    } finally {
      fetchingRef.current = false
    }
  }, [])

  const refresh = useCallback(async () => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
    return new Promise<void>((resolve) => {
      debounceTimerRef.current = setTimeout(async () => {
        await doRefresh()
        resolve()
      }, REFRESH_DEBOUNCE_MS)
    })
  }, [doRefresh])

  useEffect(() => {
    const channel = supabase
      .channel(`credits:${userId}`)
      .on<Credits>(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'credits',
          filter: `publisher_id=eq.${userId}`,
        },
        // Every usage RPC touches this row, but the row holds only EXTRA usage — the weekly
        // allowance lives elsewhere — so an update is a cue to re-read the whole picture.
        (_payload: RealtimePostgresUpdatePayload<Credits>) => {
          void refresh()
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          const isStale =
            initialBalance === null ||
            Date.now() - mountedAtRef.current > INITIAL_VALUE_FRESHNESS_MS
          if (isStale) void doRefresh()
        }
      })

    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED' && session?.access_token) {
        supabase.realtime.setAuth(session.access_token)
      } else if (event === 'SIGNED_OUT') {
        supabase.removeChannel(channel)
        setUsage(null)
      }
    })

    return () => {
      supabase.removeChannel(channel)
      authSub.subscription.unsubscribe()
    }
  }, [userId, supabase, initialBalance, doRefresh, refresh])

  // ENG-1142 (b): at the weekly reset, the bar and every `balance >= cost` gate would otherwise keep
  // last week's numbers until something else triggered a refresh. Roll locally at resetsAt (the
  // clock), then re-read the server's numbers.
  const resetsAt = fetchedUsage?.resetsAt ?? null
  useEffect(() => {
    setClock(Date.now())
    if (!resetsAt) return
    const at = Date.parse(resetsAt)
    if (!Number.isFinite(at)) return
    const delay = at - Date.now()
    if (delay <= 0) {
      void refresh()
      return
    }
    // setTimeout overflows above ~24.8 days; a week is well under, but clamp anyway.
    const timer = setTimeout(() => {
      setClock(Date.now())
      void refresh()
    }, Math.min(delay + 1_000, 2_147_000_000))
    return () => clearTimeout(timer)
  }, [resetsAt, refresh])

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
    }
  }, [refresh])

  const value = useMemo(() => ({ balance, usage, refresh }), [balance, usage, refresh])

  return (
    <CreditBalanceContext.Provider value={value}>
      {children}
    </CreditBalanceContext.Provider>
  )
}

export function useCreditBalance(): CreditBalanceContextValue {
  const ctx = useContext(CreditBalanceContext)
  if (!ctx) {
    throw new Error('useCreditBalance must be used within CreditBalanceProvider')
  }
  return ctx
}

/** Read-only account snapshot; never subscribes or calls the provisioning credits endpoint. */
export function CreditBalanceSnapshotProvider({
  balance,
  usage = null,
  children,
}: {
  balance: number | null
  usage?: UsageSnapshot | null
  children: React.ReactNode
}) {
  const value = useMemo<CreditBalanceContextValue>(
    () => ({ balance: usage ? balanceForUsage(usage) : balance, usage, refresh: async () => {} }),
    [balance, usage]
  )
  return (
    <CreditBalanceContext.Provider value={value}>
      {children}
    </CreditBalanceContext.Provider>
  )
}

export function CreditBalanceFallbackProvider({ children }: { children: React.ReactNode }) {
  return <CreditBalanceSnapshotProvider balance={null}>{children}</CreditBalanceSnapshotProvider>
}
