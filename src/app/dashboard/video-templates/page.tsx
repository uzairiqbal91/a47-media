import { redirect } from 'next/navigation'

export const metadata = {
  title: 'Video Templates | A47 Media Workbench',
}

/**
 * Legacy route — video templates now live as a tab under /dashboard/templates.
 * Kept as a redirect so bookmarks and in-flight links resolve (listed in CLAUDE.md Key URLs).
 */
export default function VideoTemplatesRedirect() {
  redirect('/dashboard/templates?tab=video-templates')
}
