import Link from 'next/link'
import type { StyleRoundStartInfo } from '@/lib/brand/style-generation-contract'

/**
 * Why Paint is greyed out on the Start step. ENG-2510 — with no approved post yet, the reason links
 * to Approvals, where the owner approves one.
 */
export function StartBlockedNote({ info, approvalsHref, className, testId }: {
  info: StyleRoundStartInfo
  approvalsHref?: string
  className: string
  testId: string
}) {
  return (
    <span className={className} data-testid={testId}>
      {info.blocked}
      {info.needsApprovedPost && approvalsHref && (
        <>
          {' '}
          <Link href={approvalsHref} className="font-medium text-primary hover:underline" data-testid="start-approvals-link">Go to Approvals</Link>
        </>
      )}
    </span>
  )
}
