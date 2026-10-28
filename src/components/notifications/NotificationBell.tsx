'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import type { Notification } from '@/types/database'
import { NotificationIcon, notificationHref } from './notification-presentation'
import { PlainButton } from '@/components/ui/plain-button'

type NotificationBellProps = {
  userId: string
}

type NotificationResponse = {
  notifications?: Notification[]
  unread_count?: number
}

export function NotificationBell({ userId }: NotificationBellProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [isLoading, setIsLoading] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const supabase = useMemo(() => createClient(), [])
  const fetchControllerRef = useRef<AbortController | null>(null)
  const activeUserRef = useRef<string | null>(null)
  const isFetchingRef = useRef(false)
  const refreshQueuedRef = useRef(false)
  const refreshScheduledRef = useRef(false)
  const hasJoinedRef = useRef(false)

  const refreshNotifications = useCallback(async () => {
    const requestUserId = activeUserRef.current
    if (!requestUserId) return

    if (isFetchingRef.current) {
      refreshQueuedRef.current = true
      return
    }

    isFetchingRef.current = true
    const controller = new AbortController()
    fetchControllerRef.current = controller

    try {
      const response = await fetch('/api/notifications?limit=10', { signal: controller.signal })
      const data = await response.json() as NotificationResponse
      if (!controller.signal.aborted && activeUserRef.current === requestUserId && response.ok) {
        setNotifications(data.notifications || [])
        setUnreadCount(data.unread_count || 0)
      }
    } catch (error) {
      if ((error as Error).name === 'AbortError') return
      // This is a background refresh. A later Realtime event or recovery event retries it.
    } finally {
      if (fetchControllerRef.current === controller) {
        fetchControllerRef.current = null
        isFetchingRef.current = false
        if (refreshQueuedRef.current && !controller.signal.aborted) {
          refreshQueuedRef.current = false
          void refreshNotifications()
        }
      }
    }
  }, [])

  const scheduleRefresh = useCallback(() => {
    if (refreshScheduledRef.current) return
    refreshScheduledRef.current = true
    queueMicrotask(() => {
      refreshScheduledRef.current = false
      void refreshNotifications()
    })
  }, [refreshNotifications])

  useEffect(() => {
    activeUserRef.current = userId
    hasJoinedRef.current = false
    setNotifications([])
    setUnreadCount(0)

    const channel = supabase
      .channel(`notifications:${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `publisher_id=eq.${userId}`,
        },
        scheduleRefresh,
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'notifications',
          filter: `publisher_id=eq.${userId}`,
        },
        scheduleRefresh,
      )
      .subscribe((status) => {
        // A REJOIN has to reconcile, because nothing else will.
        //
        // `postgres_changes` does not replay events that happened while the socket was down, and
        // the 60s poll this replaces was what used to cover that gap. The recovery listeners below
        // only fire if the operator leaves the page and comes back — someone who simply keeps the
        // dashboard open through a reconnect (a laptop waking, a proxy timeout, a dropped wifi
        // frame) would never learn the notification existed at all.
        //
        // The FIRST SUBSCRIBED is the initial join, whose fetch is issued below; refreshing on it
        // too would double every mount.
        if (status !== 'SUBSCRIBED') return
        if (!hasJoinedRef.current) {
          hasJoinedRef.current = true
          return
        }
        scheduleRefresh()
      })

    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED' && session?.access_token) {
        supabase.realtime.setAuth(session.access_token)
      } else if (event === 'SIGNED_OUT') {
        fetchControllerRef.current?.abort()
        fetchControllerRef.current = null
        activeUserRef.current = null
        isFetchingRef.current = false
        refreshQueuedRef.current = false
        supabase.removeChannel(channel)
        setNotifications([])
        setUnreadCount(0)
      }
    })

    void refreshNotifications()

    return () => {
      fetchControllerRef.current?.abort()
      fetchControllerRef.current = null
      activeUserRef.current = null
      isFetchingRef.current = false
      refreshQueuedRef.current = false
      supabase.removeChannel(channel)
      authSub.subscription.unsubscribe()
    }
  }, [scheduleRefresh, supabase, userId, refreshNotifications])

  useEffect(() => {
    const handleRecovery = () => {
      if (document.visibilityState === 'visible') scheduleRefresh()
    }

    document.addEventListener('visibilitychange', handleRecovery)
    window.addEventListener('focus', handleRecovery)
    return () => {
      document.removeEventListener('visibilitychange', handleRecovery)
      window.removeEventListener('focus', handleRecovery)
    }
  }, [scheduleRefresh])

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const handleToggleRead = async (id: string, currentlyRead: boolean) => {
    const newReadState = !currentlyRead
    try {
      const response = await fetch(`/api/notifications/${id}/read`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ read: newReadState }),
      })
      if (!response.ok) throw new Error('Failed to update notification')
      setNotifications(prev => prev.map(n => (n.id === id ? { ...n, is_read: newReadState } : n)))
      setUnreadCount(prev => newReadState ? Math.max(0, prev - 1) : prev + 1)
    } catch (error) {
      console.error('Failed to toggle notification read state:', error)
    }
  }

  const handleMarkAllRead = async () => {
    setIsLoading(true)
    try {
      const response = await fetch('/api/notifications/mark-all-read', { method: 'POST' })
      if (!response.ok) throw new Error('Failed to mark notifications as read')
      setNotifications(prev => prev.map(n => ({ ...n, is_read: true })))
      setUnreadCount(0)
    } catch (error) {
      console.error('Failed to mark all notifications as read:', error)
    } finally {
      setIsLoading(false)
    }
  }

  const getTimeAgo = (dateString: string) => {
    const date = new Date(dateString)
    const now = new Date()
    const diffMs = now.getTime() - date.getTime()
    const diffMins = Math.floor(diffMs / 60000)
    const diffHours = Math.floor(diffMins / 60)
    const diffDays = Math.floor(diffHours / 24)

    if (diffMins < 1) return 'Just now'
    if (diffMins < 60) return `${diffMins}m ago`
    if (diffHours < 24) return `${diffHours}h ago`
    return `${diffDays}d ago`
  }

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Bell Button */}
      <PlainButton
        onClick={() => setIsOpen(!isOpen)}
        className="relative p-2 rounded-lg hover:bg-muted transition-colors"
      >
        <svg className="w-6 h-6 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
        </svg>

        {/* Badge */}
        {unreadCount > 0 && (
          <span className="absolute top-0 right-0 inline-flex items-center justify-center w-5 h-5 text-xs font-bold text-destructive-foreground bg-destructive rounded-full">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </PlainButton>

      {/* Dropdown */}
      {isOpen && (
        <div className="absolute right-0 mt-2 w-80 bg-card rounded-xl shadow-xl border border z-50 overflow-hidden">
          <div className="px-4 py-3 bg-muted/50 border-b border flex items-center justify-between">
            <h3 className="font-semibold text-foreground">Notifications</h3>
            {unreadCount > 0 && (
              <PlainButton
                onClick={handleMarkAllRead}
                disabled={isLoading}
                className="text-xs text-primary hover:underline disabled:opacity-50"
              >
                Mark all read
              </PlainButton>
            )}
          </div>

          {/* Notifications List */}
          <div className="max-h-96 overflow-y-auto">
            {notifications.length === 0 ? (
              <div className="py-8 text-center">
                <svg className="w-12 h-12 mx-auto text-muted-foreground/40 mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
                </svg>
                <p className="text-muted-foreground text-sm">No notifications yet</p>
              </div>
            ) : (
              notifications.map((notification) => (
                <div
                  key={notification.id}
                  className={`px-4 py-3 border-b border-border/50 last:border-b-0 hover:bg-muted/50 transition-colors ${
                    !notification.is_read ? 'bg-muted' : ''
                  }`}
                >
                  <div className="flex gap-3">
                    <NotificationIcon type={notification.type} />
                    <div className="flex-1 min-w-0">
                      {/*
                        ENG-533 — the whole notification body is the LINK when the row carries an
                        href. The morning card's only delivery channel is this bell (D7: no
                        WhatsApp, no email), so a card announced here with nothing to tap is a card
                        nobody opens. A row with no href renders exactly as it always has.
                      */}
                      <NotificationBody
                        href={notificationHref(notification)}
                        onNavigate={() => setIsOpen(false)}
                      >
                        <p className={`text-sm ${!notification.is_read ? 'font-semibold' : 'font-medium'} text-foreground`}>
                          {notification.title}
                        </p>
                        <p className="text-sm text-muted-foreground line-clamp-2">
                          {notification.message}
                        </p>
                        {notification.preview_data?.article_title && (
                          <p className="text-xs text-muted-foreground mt-1 truncate">
                            &ldquo;{notification.preview_data.article_title}&rdquo;
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground/60 mt-1">
                          {getTimeAgo(notification.created_at)}
                        </p>
                      </NotificationBody>
                    </div>
                    <PlainButton
                      onClick={() => handleToggleRead(notification.id, notification.is_read)}
                      className="flex-shrink-0 mt-1 p-1 rounded-full hover:bg-muted transition-colors group/btn"
                      title={notification.is_read ? 'Mark as unread' : 'Mark as read'}
                    >
                      {notification.is_read ? (
                        <div className="w-3 h-3 rounded-full border-2 border-muted-foreground/30 group-hover/btn:border-primary transition-colors" />
                      ) : (
                        <div className="w-3 h-3 rounded-full bg-primary group-hover/btn:bg-primary/70 transition-colors" />
                      )}
                    </PlainButton>
                  </div>
                </div>
              ))
            )}
          </div>

          {notifications.length > 0 && (
            <div className="px-4 py-3 bg-muted/50 border-t border">
              <Link
                href="/dashboard/notifications"
                className="text-sm text-primary hover:underline"
                onClick={() => setIsOpen(false)}
              >
                View all notifications
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * The notification's text, as a link when there is somewhere to go and as a plain block when there
 * is not.
 *
 * Wrapping the whole body rather than appending a "View" affordance: on a phone the tap target for
 * a notification is the notification, and a 12px link beside it is the control nobody hits. The
 * dropdown closes on navigation, or the client returns to a menu still hanging over the page they
 * asked for.
 */
function NotificationBody({
  href,
  onNavigate,
  children,
}: {
  href: string | null
  onNavigate: () => void
  children: React.ReactNode
}) {
  if (!href) return <>{children}</>
  return (
    <Link href={href} onClick={onNavigate} className="block">
      {children}
    </Link>
  )
}
