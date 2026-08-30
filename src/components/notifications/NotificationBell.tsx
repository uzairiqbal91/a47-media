'use client'

import { useEffect, useState } from 'react'
import { Bell } from 'lucide-react'
import { ActivitySheet } from '@/components/dashboard/ActivitySheet'

/** The closed header only reads the inexpensive unread count; the aggregate feed
 * is fetched by ActivitySheet after a person opens it. */
export function NotificationBell() {
  const [open, setOpen] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const loadUnread = async () => {
      try {
        const response = await fetch('/api/notifications?limit=1', { signal: controller.signal })
        if (!response.ok) return
        const data = await response.json() as { unread_count?: number }
        setUnreadCount(data.unread_count ?? 0)
      } catch (error) {
        if ((error as Error).name !== 'AbortError') console.error('Failed to fetch notification unread count:', error)
      }
    }
    void loadUnread()
    const refresh = () => { if (document.visibilityState === 'visible') void loadUnread() }
    const interval = window.setInterval(refresh, 60000)
    document.addEventListener('visibilitychange', refresh)
    return () => { controller.abort(); window.clearInterval(interval); document.removeEventListener('visibilitychange', refresh) }
  }, [])
  return <><button type="button" onClick={() => setOpen(true)} aria-label={unreadCount ? `Open Activity, ${unreadCount} unread notifications` : 'Open Activity'} aria-haspopup="dialog" aria-expanded={open} className="relative inline-flex h-11 w-11 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Bell className="h-5 w-5" aria-hidden="true" />{unreadCount > 0 && <span className="absolute right-0 top-0 inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-xs font-bold text-destructive-foreground">{unreadCount > 9 ? '9+' : unreadCount}</span>}</button><ActivitySheet open={open} onOpenChange={setOpen} /></>
}
