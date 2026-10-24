export const STUCK_CANCEL_LINE = 'This is taking too long. Cancel it?'

export function canCancel(status: string, src?: string): boolean {
  if (src) return false
  return status !== 'failed' && status !== 'cancelled' && status !== 'completed' && status !== 'ready'
}
