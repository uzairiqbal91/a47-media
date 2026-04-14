import { redirect } from 'next/navigation'

export const metadata = {
  title: 'Video Templates | A47 Media Workbench',
}

/**
 * Legacy route — video templates now live as a tab under /dashboard/templates.
 * Kept for one release to catch bookmarks and any in-flight links.
 */
export default function VideoTemplatesRedirect() {
  redirect('/dashboard/templates?tab=video-templates')
}
