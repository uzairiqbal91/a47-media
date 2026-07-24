import { redirect } from 'next/navigation'

/**
 * `/dashboard/automations` — RETIRED in the dashboard-consolidation refactor (Jul 2026, R12/R19).
 * Automations are now created and managed inside each client workspace's Automations tab (agent-driven
 * instruction + schedule); there is no dashboard-level automations surface. This route survives only as
 * a redirect so old bookmarks never 404.
 */
export default function AutomationsPage() {
  redirect('/dashboard/ai-videos')
}
