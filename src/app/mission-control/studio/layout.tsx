import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { AppToaster } from '@/components/shell/AppToaster'
import { workbenchTitle } from '@/lib/workspace/workbench-title'

export const metadata = { title: workbenchTitle('Studio') }

/**
 * Studio (ENG-721) sits BESIDE the `(staff)` route group on purpose: it takes the whole screen
 * with its own look, so it must not inherit the sidebar/header chrome that layout renders. The
 * staff gate is the same one, copied rather than shared, so the two cannot drift apart silently.
 */
export default async function StudioLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login?next=%2Fmission-control%2Fstudio')

  const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', { uid: user.id })
  if (staffError) throw new Error('Unable to verify Studio access')
  if (!isStaff) redirect('/mission-control/preview')

  return (
    <div className="studio-theme h-dvh w-full overflow-hidden bg-[#F6F1E9] text-[#1A1714]">
      {children}
      <AppToaster />
    </div>
  )
}
