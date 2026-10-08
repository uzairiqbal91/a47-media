import { cn } from '@/lib/utils'
import { CLIENT_STATUS, type ClientPostStatus } from './client-status'

export function StatusChip({ status, className }: { status: ClientPostStatus; className?: string }) {
  const { label, icon: Icon, chip } = CLIENT_STATUS[status]
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium',
        chip,
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {label}
    </span>
  )
}
