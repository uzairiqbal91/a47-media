import { redirect } from 'next/navigation'

/**
 * The dashboard news "home" (the personalized "Trending Sources" feed + onboarding
 * checklist) was retired in the dashboard-consolidation refactor (Jul 2026). Every
 * user now lands on the AI Videos creator tool. This route survives only as a redirect
 * so old bookmarks never 404.
 */
export default function DashboardPage() {
  redirect('/dashboard/ai-videos')
}
