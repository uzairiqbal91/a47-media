'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Bell, ChevronRight, CircleAlert, Image as ImageIcon, Settings, Video, Volume2, Zap } from 'lucide-react'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { groupActivityByDay } from '@/lib/activity/normalize'
import type { ActivityItem, ActivityResponse } from '@/lib/activity/types'

interface ActivitySheetProps { open: boolean; onOpenChange: (open: boolean) => void }

function Icon({ item }: { item: ActivityItem }) {
  const classes = cn('h-5 w-5', item.tone === 'destructive' ? 'text-destructive' : item.tone === 'primary' ? 'text-primary' : 'text-muted-foreground')
  if (item.kind === 'credit') return <Zap className={classes} aria-hidden="true" />
  if (item.kind === 'notification') return item.tone === 'destructive' ? <CircleAlert className={classes} aria-hidden="true" /> : <Bell className={classes} aria-hidden="true" />
  if (item.mediaType === 'video') return <Video className={classes} aria-hidden="true" />
  if (item.mediaType === 'voice') return <Volume2 className={classes} aria-hidden="true" />
  return <ImageIcon className={classes} aria-hidden="true" />
}

function relativeTime(value: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60); if (hours < 24) return `${hours} hr ago`
  return `${Math.floor(hours / 24)} days ago`
}

export function ActivitySheet({ open, onOpenChange }: ActivitySheetProps) {
  const [items, setItems] = useState<ActivityItem[]>([]), [unreadCount, setUnreadCount] = useState(0), [loading, setLoading] = useState(false), [error, setError] = useState<string | null>(null)
  const loadController = useRef<AbortController | null>(null)
  const markReadController = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    loadController.current?.abort()
    const controller = new AbortController()
    loadController.current = controller
    const signal = controller.signal
    setLoading(true); setError(null)
    try {
      const response = await fetch('/api/activity', { signal })
      const data = await response.json() as ActivityResponse | { error?: string }
      if (!response.ok || !('items' in data) || !('unreadCount' in data)) throw new Error('error' in data ? data.error : 'Could not load activity.')
      if (loadController.current !== controller || signal.aborted) return
      setItems(data.items); setUnreadCount(data.unreadCount)
    } catch (reason) {
      if (loadController.current === controller && !signal.aborted && (reason as Error).name !== 'AbortError') setError(reason instanceof Error ? reason.message : 'Could not load activity.')
    } finally {
      if (loadController.current === controller && !signal.aborted) setLoading(false)
    }
  }, [])
  useEffect(() => {
    if (!open) return
    void load()
    const refresh = () => { if (document.visibilityState === 'visible') void load() }
    const interval = window.setInterval(refresh, 60000)
    document.addEventListener('visibilitychange', refresh)
    return () => { loadController.current?.abort(); markReadController.current?.abort(); window.clearInterval(interval); document.removeEventListener('visibilitychange', refresh) }
  }, [open, load])
  const markAllRead = async () => {
    markReadController.current?.abort()
    const controller = new AbortController(); markReadController.current = controller
    try {
      const response = await fetch('/api/notifications/mark-all-read', { method: 'POST', signal: controller.signal })
      if (!response.ok) throw new Error('Could not mark notifications as read.')
      if (markReadController.current !== controller || controller.signal.aborted) return
      setItems(current => current.map(item => item.notificationId ? { ...item, unread: false } : item)); setUnreadCount(0); setError(null)
    } catch (reason) {
      if (markReadController.current === controller && !controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not mark notifications as read.')
    }
  }
  const groups = groupActivityByDay(items)
  return <Sheet open={open} onOpenChange={onOpenChange}><SheetContent side="right" className="inset-0 flex h-dvh w-full max-w-none flex-col gap-0 border-0 p-0 lg:inset-y-0 lg:right-0 lg:h-full lg:w-[28rem] lg:border-l lg:border-border">
    <div className="flex items-center justify-between border-b border-border px-6 py-5 pr-16"><div><SheetTitle className="font-display text-4xl font-medium">Activity</SheetTitle><SheetDescription className="sr-only">Recent creation, credit, and notification activity.</SheetDescription></div>{unreadCount > 0 && <button type="button" onClick={() => void markAllRead()} className="min-h-11 text-sm font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Mark all read</button>}</div>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">{loading && !items.length ? <p className="text-sm text-muted-foreground">Loading activity…</p> : error && !items.length ? <div role="alert" className="space-y-3 text-sm text-destructive"><p>{error}</p><button type="button" onClick={() => void load()} className="min-h-11 border border-border px-3 font-medium text-foreground">Try again</button></div> : <>{error && <div role="alert" className="mb-4 flex items-center justify-between gap-3 border border-destructive/20 px-3 py-2 text-sm text-destructive"><span>{error}</span><button type="button" onClick={() => void load()} className="min-h-11 shrink-0 border border-border px-3 font-medium text-foreground">Try again</button></div>}{groups.length ? groups.map(group => <section key={group.label} aria-labelledby={`activity-${group.label.toLowerCase()}`} className="mb-7"><h3 id={`activity-${group.label.toLowerCase()}`} className="mb-3 text-xl font-medium text-muted-foreground">{group.label}</h3><ul className="border-y border-border">{group.items.map(item => <li key={item.key} className="border-b border-border last:border-b-0"><Link href={item.href} onClick={() => onOpenChange(false)} className="flex min-h-24 items-center gap-4 py-3 text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="flex h-12 w-12 shrink-0 items-center justify-center border border-border bg-secondary"><Icon item={item} /></span><span className="min-w-0 flex-1"><span className="flex items-center gap-2 text-base font-medium">{item.title}{item.unread && <span className="h-2 w-2 rounded-full bg-primary" aria-label="Unread" />}</span>{item.message && <span className="mt-1 block text-sm text-muted-foreground">{item.message}</span>}<span className="mt-1 block text-sm text-muted-foreground">{relativeTime(item.createdAt)}</span></span><ChevronRight className="h-5 w-5 shrink-0" aria-hidden="true" /></Link></li>)}</ul></section>) : <p className="py-12 text-center text-sm text-muted-foreground">No recent activity yet.</p>}</>}</div>
    <div className="border-t border-border px-6 py-3 safe-bottom-inset"><Link href="/dashboard/settings?tab=preferences" onClick={() => onOpenChange(false)} className="flex min-h-11 items-center gap-3 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Settings className="h-5 w-5" aria-hidden="true" />Notification preferences<ChevronRight className="ml-auto h-5 w-5" aria-hidden="true" /></Link></div>
  </SheetContent></Sheet>
}
