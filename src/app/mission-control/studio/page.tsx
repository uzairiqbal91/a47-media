import { Suspense } from 'react'
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { StudioShell } from '@/components/studio/StudioShell'
import { isStudioAdmin } from '@/lib/studio/auth'

export default async function StudioPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login?next=%2Fmission-control%2Fstudio')

  return (
    <Suspense fallback={null}>
      <StudioShell viewerId={user.id} isAdmin={isStudioAdmin(user.id)} />
    </Suspense>
  )
}
