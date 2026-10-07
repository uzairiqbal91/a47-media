import type { ActivityItem, ActivityMediaType } from './types'
import { formatLedgerAmount, isBeforeUsageSwitch } from '@/lib/usage/ledger-units'

type Row = Record<string, unknown>
const createdAt = (row: Row) => typeof row.created_at === 'string' ? row.created_at : new Date(0).toISOString()
// ENG-1142: `amount` is US cents of usage.
const usageDollars = (cents: number) => `$${(cents / 100).toFixed(2)}`

export function normalizeGenerationActivity(mediaType: ActivityMediaType, row: Row): ActivityItem {
  const status = row.status === 'failed' ? 'failed' : row.status === 'completed' ? 'completed' : 'processing'
  const label = mediaType[0].toUpperCase() + mediaType.slice(1)
  const refunded = row.credits_refunded === true
  const ready = status === 'completed'
  return {
    key: `${mediaType}:${row.id}`, kind: 'generation', mediaType, createdAt: createdAt(row),
    title: ready ? `Your ${mediaType} is ready` : status === 'failed' ? `${label} generation failed` : `${label} generation in progress`,
    message: refunded ? 'Usage returned' : ready ? 'Open it in Library' : 'We’ll let you know when it’s ready',
    actionLabel: ready ? 'Open creation' : 'Open Library', href: '/dashboard/library',
    tone: status === 'failed' ? 'destructive' : 'default',
    mediaUrl: typeof row.image_url === 'string' ? row.image_url : typeof row.video_url === 'string' ? row.video_url : null,
  }
}

/** `switchedAt`: when this database switched to cents (rows before it are old credits). */
export function normalizeCreditActivity(row: Row, switchedAt: string | null = null): ActivityItem {
  const amount = Math.abs(typeof row.amount === 'number' ? row.amount : 0)
  const type = typeof row.type === 'string' ? row.type.toLowerCase() : ''
  const refunded = type.includes('refund') || (typeof row.description === 'string' && row.description.toLowerCase().includes('refund'))
  const added = refunded || (typeof row.amount === 'number' && row.amount > 0)
  return {
    key: `credit:${row.id}`,
    kind: 'credit',
    createdAt: createdAt(row),
    title: isBeforeUsageSwitch(createdAt(row), switchedAt)
      ? `${formatLedgerAmount(amount, createdAt(row), switchedAt)} ${refunded ? 'returned' : added ? 'added' : 'used'}`
      : `${usageDollars(amount)} of usage ${refunded ? 'returned' : added ? 'added' : 'used'}`,
    message: typeof row.description === 'string' && row.description.trim() ? row.description : 'Usage updated',
    actionLabel: 'View usage',
    href: '/dashboard/settings?tab=usage',
    tone: added ? 'primary' : 'default',
  }
}

export function normalizeNotificationActivity(row: Row): ActivityItem {
  return { key: `notification:${row.id}`, kind: 'notification', createdAt: createdAt(row), title: String(row.title ?? 'Notification'), message: String(row.message ?? ''), actionLabel: 'Open notification', href: typeof row.related_run_id === 'string' ? `/dashboard/history/${row.related_run_id}` : '/dashboard/notifications', tone: row.type === 'automation_failed' ? 'destructive' : 'default', notificationId: String(row.id), unread: row.is_read !== true }
}

export function mergeActivityItems(items: ActivityItem[]): ActivityItem[] { return [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.key.localeCompare(b.key)).slice(0, 30) }
export function groupActivityByDay(items: ActivityItem[], now = new Date()): Array<{ label: 'Today' | 'Earlier'; items: ActivityItem[] }> {
  const today = now.toISOString().slice(0, 10)
  const current = items.filter(item => item.createdAt.slice(0, 10) === today)
  const earlier = items.filter(item => item.createdAt.slice(0, 10) !== today)
  return [{ label: 'Today', items: current }, { label: 'Earlier', items: earlier }].filter(group => group.items.length > 0) as Array<{ label: 'Today' | 'Earlier'; items: ActivityItem[] }>
}
