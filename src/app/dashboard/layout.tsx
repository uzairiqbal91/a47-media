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
    <div className="min-h-screen bg-gradient-to-b from-gray-50 to-gray-100">
      {/* Sidebar Navigation */}
      <DashboardNav />

      {/* Main Content Area - adjusted for mobile and desktop sidebar */}
      <div className="md:pl-64 transition-all duration-300">
        {/* Header */}
        <DashboardHeader user={user} />

        {/* Page Content */}
        <main className="px-6 py-8">
          {children}
        </main>
      </div>
    </div>
  )
}