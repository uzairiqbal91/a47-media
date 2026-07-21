import { redirect } from 'next/navigation'

/**
 * The dashboard automation wizard — RETIRED (dashboard-consolidation, Jul 2026, R19). Automations are
 * now created inside the client workspace's Automations tab. Redirect stub for old bookmarks.
 */
export default function AutomationWizardPage() {
  redirect('/dashboard/ai-videos')
}
