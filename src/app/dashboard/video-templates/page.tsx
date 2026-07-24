import { redirect } from 'next/navigation'

export const metadata = {
  title: 'Video Templates | A47 Media Workbench',
}

/**
 * Legacy route — the Video Templates catalog now lives on the staff-gated `/dashboard/handbook`
 * (dashboard-consolidation, Jul 2026 — R10). Kept as a redirect so old bookmarks resolve; the
 * handbook enforces the `is_staff` gate.
 */
export default function VideoTemplatesRedirect() {
  redirect('/dashboard/handbook')
}
