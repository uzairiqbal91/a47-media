'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Loader2, ChevronDown, Bell, CheckCheck } from 'lucide-react'
import type { Notification } from '@/types/database'
import {
  NotificationIcon,
  notificationHref,
} from '@/components/notifications/notification-presentation'
import { PlainButton } from '@/components/ui/plain-button'

const PAGE_SIZE = 20

function formatTimeAgo(dateString: string) {
  const date = new Date(dateString)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMins / 60)
  const diffDays = Math.floor(diffHours / 24)

  if (diffMins < 1) return 'Just now'
  if (diffMins < 60) return `${diffMins}m ago`
  if (diffHours < 24) return `${diffHours}h ago`
  if (diffDays < 7) return `${diffDays}d ago`
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

/**
 * ENG-533 — the four routine types get their own badges rather than falling into "System".
 *
 * A morning card announced as a system message reads as maintenance, which is the one thing it is
 * not: it is the day's work waiting for two minutes of the client's attention.
 */
function getTypeBadge(type: string) {
  switch (type) {
    case 'automation_complete':
      return <Badge className="bg-success/[0.08] text-success hover:bg-success/[0.08] type-micro">Completed</Badge>
    case 'automation_failed':
      return <Badge className="bg-destructive/10 text-destructive hover:bg-destructive/10 type-micro">Failed</Badge>
    case 'morning_card_ready':
      return <Badge className="bg-warning/[0.08] text-warning hover:bg-warning/[0.08] type-micro">Today&rsquo;s card</Badge>
    case 'morning_card_confirmed':
      return <Badge className="bg-success/[0.08] text-success hover:bg-success/[0.08] type-micro">Confirmed</Badge>
    case 'morning_card_held':
      return <Badge className="bg-warning/[0.08] text-warning hover:bg-warning/[0.08] type-micro">Held</Badge>
    case 'weekly_review_ready':
      return <Badge className="bg-muted text-muted-foreground hover:bg-muted type-micro">Weekly review</Badge>
    default:
      return <Badge className="bg-muted text-muted-foreground hover:bg-muted type-micro">System</Badge>
  }
}

export default function NotificationsPage() {
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [totalCount, setTotalCount] = useState(0)
  const [unreadCount, setUnreadCount] = useState(0)
  const [markingAllRead, setMarkingAllRead] = useState(false)
  const [filter, setFilter] = useState<'all' | 'unread'>('all')

  const hasMore = notifications.length < totalCount

  const fetchNotifications = useCallback(async (offset: number, append: boolean) => {
    try {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(offset),
      })
      if (filter === 'unread') {
        params.set('unread_only', 'true')
      }

      const res = await fetch(`/api/notifications?${params}`)
      if (!res.ok) return

      const data = await res.json()
      if (append) {
        setNotifications(prev => [...prev, ...(data.notifications || [])])
      } else {
        setNotifications(data.notifications || [])
      }
      setTotalCount(data.total_count || 0)
      setUnreadCount(data.unread_count || 0)
    } catch (error) {
      console.error('Failed to fetch notifications:', error)
    }
  }, [filter])

  // Initial load + refetch on filter change
  useEffect(() => {
    setLoading(true)
    fetchNotifications(0, false).finally(() => setLoading(false))
  }, [fetchNotifications])

  const handleLoadMore = async () => {
    setLoadingMore(true)
    await fetchNotifications(notifications.length, true)
    setLoadingMore(false)
  }

  const handleToggleRead = async (id: string, currentlyRead: boolean) => {
    const newReadState = !currentlyRead
    try {
      await fetch(`/api/notifications/${id}/read`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ read: newReadState }),
      })
      setNotifications(prev =>
        prev.map(n => (n.id === id ? { ...n, is_read: newReadState } : n))
      )
      setUnreadCount(prev => newReadState ? Math.max(0, prev - 1) : prev + 1)
    } catch (error) {
      console.error('Failed to toggle notification read state:', error)
    }
  }

  const handleMarkAllRead = async () => {
    setMarkingAllRead(true)
    try {
      await fetch('/api/notifications/mark-all-read', { method: 'POST' })
      setNotifications(prev => prev.map(n => ({ ...n, is_read: true })))
      setUnreadCount(0)
    } catch (error) {
      console.error('Failed to mark all as read:', error)
    } finally {
      setMarkingAllRead(false)
    }
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-3xl lg:text-4xl font-heading font-bold text-foreground mb-1">
            Notifications
          </h1>
          <p className="text-sm text-muted-foreground">
            {unreadCount > 0
              ? `${unreadCount} unread notification${unreadCount !== 1 ? 's' : ''}`
              : 'All caught up'}
          </p>
        </div>
        {unreadCount > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={handleMarkAllRead}
            disabled={markingAllRead}
            className="gap-2"
          >
            {markingAllRead ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCheck className="w-3.5 h-3.5" />
            )}
            Mark all read
          </Button>
        )}
      </div>

      {/* Filter tabs */}
      <div className="flex gap-2">
        <Button
          variant={filter === 'all' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setFilter('all')}
          className={filter === 'all' ? 'bg-primary hover:bg-primary/85' : ''}
        >
          All
        </Button>
        <Button
          variant={filter === 'unread' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setFilter('unread')}
          className={filter === 'unread' ? 'bg-primary hover:bg-primary/85' : ''}
        >
          Unread
          {unreadCount > 0 && (
            <Badge variant="secondary" className="ml-1.5 h-5 px-1.5 type-micro">
              {unreadCount}
            </Badge>
          )}
        </Button>
      </div>

      {/* Loading state */}
      {loading ? (
        <div className="flex items-center justify-center h-64">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
        </div>
      ) : notifications.length === 0 ? (
        /* Empty state */
        <div className="py-16 text-center">
          <Bell className="w-12 h-12 text-muted-foreground/40 mx-auto mb-3" />
          <h3 className="text-lg font-heading font-bold text-foreground mb-2">
            {filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
          </h3>
          <p className="text-sm text-muted-foreground mb-6">
            {filter === 'unread'
              ? 'You\'re all caught up!'
              : 'Notifications from your automations will appear here'}
          </p>
          {filter === 'unread' && (
            <Button variant="outline" onClick={() => setFilter('all')}>
              View all notifications
            </Button>
          )}
        </div>
      ) : (
        /* Notification list */
        <div className="space-y-1">
          {notifications.map((notification) => (
            <div
              key={notification.id}
              className={`flex gap-4 p-4 rounded-lg border transition-colors ${
                !notification.is_read
                  ? 'bg-muted border-transparent'
                  : 'bg-card border-transparent'
              }`}
            >
              <NotificationIcon type={notification.type} size="lg" />

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                  <p className={`text-sm ${!notification.is_read ? 'font-semibold' : 'font-medium'} text-foreground`}>
                    {notification.title}
                  </p>
                  {!notification.is_read && (
                    <div className="w-2 h-2 bg-primary rounded-full flex-shrink-0" />
                  )}
                </div>
                <p className="text-sm text-muted-foreground line-clamp-2">
                  {notification.message}
                </p>
                {notification.preview_data?.article_title && (
                  <p className="text-xs text-muted-foreground mt-1 truncate">
                    &ldquo;{notification.preview_data.article_title}&rdquo;
                  </p>
                )}
                <div className="flex items-center gap-2 mt-2">
                  {getTypeBadge(notification.type)}
                  <span className="text-xs text-muted-foreground">
                    {formatTimeAgo(notification.created_at)}
                  </span>
                  {/*
                    ENG-533 — the SAME href the bell renders, from the same resolver. Two surfaces
                    reading `preview_data.href` two ways is how one of them silently stops linking.
                  */}
                  {notificationHref(notification) && (
                    <Link
                      href={notificationHref(notification) as string}
                      className="text-xs text-primary hover:underline"
                    >
                      Open
                    </Link>
                  )}
                  {notification.related_run_id && (
                    <Link
                      href={`/dashboard/history/${notification.related_run_id}`}
                      className="text-xs text-primary hover:underline"
                    >
                      View content
                    </Link>
                  )}
                  <PlainButton
                    onClick={() => handleToggleRead(notification.id, notification.is_read)}
                    className="text-xs text-muted-foreground hover:text-foreground ml-auto transition-colors"
                  >
                    {notification.is_read ? 'Mark unread' : 'Mark read'}
                  </PlainButton>
                </div>
              </div>
            </div>
          ))}

          {/* Load more */}
          {hasMore && (
            <div className="flex justify-center py-4">
              <Button
                variant="outline"
                onClick={handleLoadMore}
                disabled={loadingMore}
                className="gap-2"
              >
                {loadingMore ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
                Load More
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
