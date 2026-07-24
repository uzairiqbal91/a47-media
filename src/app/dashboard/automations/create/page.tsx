import { redirect } from 'next/navigation'

/**
 * `/dashboard/automations/create` — RETIRED (dashboard-consolidation, Jul 2026, R19). Automations are
 * created inside the client workspace's Automations tab. Redirect stub for old bookmarks.
 */
export default function CreateAutomationPage() {
  redirect('/dashboard/ai-videos')
}
