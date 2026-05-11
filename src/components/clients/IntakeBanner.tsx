'use client'

import { useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { WorkspaceRow } from '@/lib/workspace/workspace-types'

export interface IntakeBannerProps {
  workspace: WorkspaceRow
}

/**
 * Soft, dismissible-for-session amber banner that flags incomplete intake
 * metadata on the client detail page (U4).
 *
 * The hard gate for AM-required is enforced separately at the SQL
 * Definitive flip (U6). This banner is informational only.
 */
export function IntakeBanner({ workspace }: IntakeBannerProps) {
  // useRef (not useState) so the dismiss flag survives router.refresh() —
  // metadata saves call router.refresh(), which would reset useState and
  // make the dismissed banner reappear immediately.
  const dismissedRef = useRef(false)
  const [, forceRender] = useState({})

  const missing: string[] = []
  if (!workspace.am_user_id) missing.push('Account manager')
  if (!workspace.editorial_owner_name) missing.push('Editorial owner')
  if (!workspace.primary_beats?.length) missing.push('Primary beats')
  if (!workspace.next_refresh_due) missing.push('Next refresh due')

  if (dismissedRef.current) return null
  if (missing.length === 0) return null

  const dismiss = () => {
    dismissedRef.current = true
    forceRender({})
  }

  return (
    <div
      role="status"
      className="bg-amber-50 text-amber-700 border border-amber-200 rounded-lg p-4 flex items-start gap-4"
    >
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold">Complete intake</p>
        <p className="text-sm mt-1">
          Add the missing details to keep this client&apos;s record complete:{' '}
          {missing.map((field, idx) => (
            <span key={field}>
              <span className="font-semibold">{field}</span>
              {idx < missing.length - 1 ? ', ' : ''}
            </span>
          ))}
          .{' '}
          <a
            href="#metadata-header"
            className="font-semibold underline underline-offset-2 hover:text-amber-900"
          >
            Edit metadata
          </a>
        </p>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss for this session"
        className="flex-shrink-0 rounded-md p-1 hover:bg-amber-100 focus:outline-none focus:ring-2 focus:ring-amber-300"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  )
}
