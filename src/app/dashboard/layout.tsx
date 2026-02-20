import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { DashboardNav } from '@/components/dashboard/DashboardNav'
import { DashboardHeader } from '@/components/dashboard/DashboardHeader'

export default async function DashboardLayout({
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

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#F9FAFB]">
      {/* Sidebar Navigation */}
      <DashboardNav />

      {/* Main Content Area — 80px offset for collapsed sidebar */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden lg:pl-20 transition-all duration-300">
        {/* Header */}
        <DashboardHeader user={user} />

        {/* Page Content */}
        <main className="flex-1 overflow-y-auto px-4 lg:px-8 py-8">
          {children}
        </main>
      </div>
    </div>
  )
}
