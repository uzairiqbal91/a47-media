import { redirect } from 'next/navigation'

/**
 * The step-by-step content wizard was retired (#370), and the user-facing personal-workspace
 * agentic "Create" entry was retired in the dashboard-consolidation refactor (Jul 2026, R7).
 * Ad-hoc creative work now happens through the standalone Studio tools; anything agentic lives
 * inside a client workspace reached via Mission Control. This route survives only as a redirect
 * so old bookmarks never 404.
 */
export default function CreatePage() {
  redirect('/dashboard/ai-videos')
}
