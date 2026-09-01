'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import { ActivitySheet } from '@/components/dashboard/ActivitySheet'
import { createClient } from '@/lib/supabase/client'

interface NotificationBellProps {
  userId: string
}

/** The closed header only reads the inexpensive unread count; the aggregate feed
 * is fetched by ActivitySheet after a person opens it. */
export function NotificationBell({ userId }: NotificationBellProps) {
  const [open, setOpen] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  const supabase = useMemo(() => createClient(), [])
  const activeUser = useRef<string | null>(null)
  const controller = useRef<AbortController | null>(null)
  const fetching = useRef(false)
  const refreshQueued = useRef(false)
  const refreshScheduled = useRef(false)
  const hasJoined = useRef(false)

  const loadUnread = useCallback(async () => {
    const requestUserId = activeUser.current
    if (!requestUserId) return
    if (fetching.current) {
      refreshQueued.current = true
      return
    }

    fetching.current = true
    const nextController = new AbortController()
    controller.current = nextController
    try {
      const response = await fetch('/api/notifications?limit=10', { signal: nextController.signal })
      const data = await response.json() as { unread_count?: number }
      if (response.ok && !nextController.signal.aborted && activeUser.current === requestUserId) {
        setUnreadCount(data.unread_count ?? 0)
      }
    } catch (error) {
      if ((error as Error).name === 'AbortError') return
      // A later Realtime or browser recovery event retries this background refresh.
    } finally {
      if (controller.current === nextController) {
        controller.current = null
        fetching.current = false
        if (refreshQueued.current && !nextController.signal.aborted) {
          refreshQueued.current = false
          void loadUnread()
        }
      }
    }
  }, [])

  const scheduleRefresh = useCallback(() => {
    if (refreshScheduled.current) return
    refreshScheduled.current = true
    queueMicrotask(() => {
      refreshScheduled.current = false
      void loadUnread()
    })
  }, [loadUnread])

  useEffect(() => {
    activeUser.current = userId
    hasJoined.current = false
    setUnreadCount(0)

    const channel = supabase
      .channel(`notifications:${userId}`)
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'notifications', filter: `publisher_id=eq.${userId}`,
      }, scheduleRefresh)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'notifications', filter: `publisher_id=eq.${userId}`,
      }, scheduleRefresh)
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED') return
        if (!hasJoined.current) {
          hasJoined.current = true
          return
        }
        scheduleRefresh()
      })

    const { data: authSubscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED' && session?.access_token) {
        supabase.realtime.setAuth(session.access_token)
      } else if (event === 'SIGNED_OUT') {
        controller.current?.abort()
        activeUser.current = null
        fetching.current = false
        refreshQueued.current = false
        supabase.removeChannel(channel)
        setUnreadCount(0)
      }
    })

    void loadUnread()
    return () => {
      controller.current?.abort()
      activeUser.current = null
      fetching.current = false
      refreshQueued.current = false
      supabase.removeChannel(channel)
      authSubscription.subscription.unsubscribe()
    }
  }, [loadUnread, scheduleRefresh, supabase, userId])

  useEffect(() => {
    const recover = () => {
      if (document.visibilityState === 'visible') scheduleRefresh()
    }
    document.addEventListener('visibilitychange', recover)
    window.addEventListener('focus', recover)
    return () => {
      document.removeEventListener('visibilitychange', recover)
      window.removeEventListener('focus', recover)
    }
  }, [scheduleRefresh])

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={unreadCount ? `Open Activity, ${unreadCount} unread notifications` : 'Open Activity'}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="relative inline-flex h-11 w-11 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute right-0 top-0 inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-xs font-bold text-destructive-foreground">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>
      <ActivitySheet open={open} onOpenChange={setOpen} />
    </>
  )
}
