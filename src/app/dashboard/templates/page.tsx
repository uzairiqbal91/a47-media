import { redirect } from 'next/navigation'

/**
 * `/dashboard/templates` — RETIRED in the dashboard-consolidation refactor (Jul 2026, R8/R10).
 *  - The publisher-level Brand Kit tab was dropped in favour of the per-client workspace Brand Setup.
 *  - Cloned-voice management folded into the workspace Brand Setup (R8/R9); stock voices stay in the
 *    AI Videos / Avatars pickers.
 *  - The Video Templates catalog + Handbook moved to the staff-gated `/dashboard/handbook`.
 *
 * This route survives only as a redirect to the handbook so existing catalog bookmarks never 404.
 * The handbook itself enforces the `is_staff` gate (it hosts licensed `.aep` files).
 */
export default function TemplatesPage() {
  redirect('/dashboard/handbook')
}
