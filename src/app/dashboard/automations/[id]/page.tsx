import { redirect } from 'next/navigation'

/**
 * The dashboard automation detail/edit page — RETIRED (dashboard-consolidation, Jul 2026, R19).
 * Automations are now managed inside the client workspace's Automations tab. Redirect stub for old
 * bookmarks.
 */
export default function AutomationDetailPage() {
  redirect('/dashboard/ai-videos')
}
