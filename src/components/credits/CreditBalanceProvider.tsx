'use client'

import {
  createContext,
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

type CreditBalanceContextValue = {
  balance: number | null
  refresh: () => Promise<void>
}

const CreditBalanceContext = createContext<CreditBalanceContextValue | null>(null)

const REFRESH_DEBOUNCE_MS = 500
const INITIAL_VALUE_FRESHNESS_MS = 2000

export function CreditBalanceProvider({
  userId,
  initialBalance,
  children,
}: {
  userId: string
  initialBalance: number | null
  children: React.ReactNode
}) {
  const [balance, setBalance] = useState<number | null>(initialBalance)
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
      const data = (await res.json()) as { balance?: number }
      if (typeof data.balance === 'number') setBalance(data.balance)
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
        (payload: RealtimePostgresUpdatePayload<Credits>) => {
          const next = payload.new.balance
          if (typeof next === 'number') setBalance(next)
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
        setBalance(null)
      }
    })

    return () => {
      supabase.removeChannel(channel)
      authSub.subscription.unsubscribe()
    }
  }, [userId, supabase, initialBalance, doRefresh])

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

  const value = useMemo(() => ({ balance, refresh }), [balance, refresh])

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
export function CreditBalanceSnapshotProvider({ balance, children }: { balance: number | null; children: React.ReactNode }) {
  const value = useMemo<CreditBalanceContextValue>(
    () => ({ balance, refresh: async () => {} }),
    [balance]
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
