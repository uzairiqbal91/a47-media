import type { ActivityItem, ActivityMediaType } from './types'

type Row = Record<string, unknown>
const createdAt = (row: Row) => typeof row.created_at === 'string' ? row.created_at : new Date(0).toISOString()
const pluralCredits = (amount: number) => `${amount.toLocaleString()} credit${amount === 1 ? '' : 's'}`

export function normalizeGenerationActivity(mediaType: ActivityMediaType, row: Row): ActivityItem {
  const status = row.status === 'failed' ? 'failed' : row.status === 'completed' ? 'completed' : 'processing'
  const label = mediaType[0].toUpperCase() + mediaType.slice(1)
  const refunded = row.credits_refunded === true
  const ready = status === 'completed'
  return {
    key: `${mediaType}:${row.id}`, kind: 'generation', mediaType, createdAt: createdAt(row),
    title: ready ? `Your ${mediaType} is ready` : status === 'failed' ? `${label} generation failed` : `${label} generation in progress`,
    message: refunded ? 'Credits refunded' : ready ? 'Open it in Library' : 'We’ll let you know when it’s ready',
    actionLabel: ready ? 'Open creation' : 'Open Library', href: '/dashboard/library',
    tone: status === 'failed' ? 'destructive' : 'default',
    mediaUrl: typeof row.image_url === 'string' ? row.image_url : typeof row.video_url === 'string' ? row.video_url : null,
  }
}

export function normalizeCreditActivity(row: Row): ActivityItem {
  const amount = Math.abs(typeof row.amount === 'number' ? row.amount : 0)
  const type = typeof row.type === 'string' ? row.type.toLowerCase() : ''
  const refunded = type.includes('refund') || (typeof row.description === 'string' && row.description.toLowerCase().includes('refund'))
  const added = refunded || (typeof row.amount === 'number' && row.amount > 0)
  return {
    key: `credit:${row.id}`,
    kind: 'credit',
    createdAt: createdAt(row),
    title: `${pluralCredits(amount)} ${refunded ? 'refunded' : added ? 'added' : 'used'}`,
    message: typeof row.description === 'string' && row.description.trim() ? row.description : 'Credit balance updated',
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
