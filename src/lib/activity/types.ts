export type ActivityMediaType = 'image' | 'video' | 'voice'
export type ActivityKind = 'notification' | 'generation' | 'credit'
export type ActivityTone = 'default' | 'primary' | 'destructive'

export interface ActivityItem {
  key: string
  kind: ActivityKind
  createdAt: string
  title: string
  message: string
  actionLabel: string
  href: string
  tone: ActivityTone
  mediaType?: ActivityMediaType
  mediaUrl?: string | null
  notificationId?: string
  unread?: boolean
}

export interface ActivityResponse { items: ActivityItem[]; unreadCount: number }
