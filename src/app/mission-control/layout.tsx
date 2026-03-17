import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { Toaster } from 'sonner'
import { WorkspaceSidebar } from '@/components/workspace/WorkspaceSidebar'
import { MissionControlHeader } from '@/components/mission-control/MissionControlHeader'
import { DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'
import { createServiceClient } from '@/lib/supabase/server'

export default async function MissionControlLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  // Fetch workspaces + credits in parallel
  const [workspacesResult, creditsResult] = await Promise.all([
    supabase
      .from('client_workspaces')
      .select('id, name, slug')
      .is('archived_at', null)
      .order('created_at', { ascending: false }),
    supabase
      .from('credits')
      .select('balance')
      .eq('publisher_id', user.id)
      .single(),
  ])

  // Auto-initialize credits (same pattern as dashboard layout)
  let creditBalance = creditsResult.data?.balance ?? null
  if (creditsResult.error?.code === 'PGRST116') {
    try {
      const serviceClient = await createServiceClient()
      const { data: newCredits } = await serviceClient
        .from('credits')
        .upsert(
          { publisher_id: user.id, balance: DEFAULT_CREDIT_BALANCE },
          { onConflict: 'publisher_id', ignoreDuplicates: true }
        )
        .select('balance')
        .single()
      if (newCredits) creditBalance = newCredits.balance
    } catch {
      // Silently fail
    }
  }

  const workspaces = (workspacesResult.data ?? []).map((ws) => ({
    ...ws,
    status: 'idle' as const,
  }))

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#F5F6FC]">
      <WorkspaceSidebar workspaces={workspaces} />

      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        <MissionControlHeader
          user={user}
          creditBalance={creditBalance}
        />

        <main className="flex-1 overflow-y-auto">
          {children}
        </main>
      </div>

      <Toaster position="bottom-right" richColors closeButton />
    </div>
  )
}
