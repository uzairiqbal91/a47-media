import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/Button'

export default async function DashboardPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  const handleSignOut = async () => {
    'use server'
    const supabase = await createClient()
    await supabase.auth.signOut()
    redirect('/')
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-gray-50 to-gray-100">
      {/* Temporary Navigation */}
      <nav className="bg-white border-b border-neutral-200 px-6 py-4">
        <div className="max-w-[1400px] mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-brand flex items-center justify-center">
              <span className="text-white font-bold text-sm">PL</span>
            </div>
            <span className="font-bold text-lg">Publisher Lens</span>
          </div>
          <div className="flex items-center gap-4">
            <span className="text-sm text-neutral-600">
              {user.email}
            </span>
            <form action={handleSignOut}>
              <Button variant="ghost" size="sm" type="submit">
                Sign Out
              </Button>
            </form>
          </div>
        </div>
      </nav>

      {/* Dashboard Content */}
      <div className="max-w-[1400px] mx-auto px-6 py-12">
        <div className="text-center py-24">
          <div className="w-20 h-20 bg-brand/10 rounded-full flex items-center justify-center mx-auto mb-6">
            <svg className="w-10 h-10 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h1 className="text-4xl font-bold mb-4">
            Welcome to Publisher Lens!
          </h1>
          <p className="text-xl text-neutral-500 mb-8 max-w-2xl mx-auto">
            You're successfully logged in. We're building your complete dashboard with articles, lens management, and content creation tools.
          </p>

          <div className="flex items-center justify-center gap-4">
            <Link href="/">
              <Button variant="outline" size="lg">
                Back to Home
              </Button>
            </Link>
            <Button variant="secondary" size="lg" disabled>
              Coming Soon: Create Content
            </Button>
          </div>

          {/* User Info Card */}
          <div className="mt-16 max-w-2xl mx-auto">
            <div className="bg-white/40 backdrop-blur-xl rounded-3xl border border-white/80 p-8 shadow-xl shadow-black/5 text-left">
              <h2 className="text-xl font-bold mb-4">Your Account</h2>
              <div className="space-y-3">
                <div className="flex justify-between">
                  <span className="text-neutral-600">Email:</span>
                  <span className="font-semibold">{user.email}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-600">User ID:</span>
                  <span className="font-mono text-sm">{user.id.slice(0, 20)}...</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-600">Account Created:</span>
                  <span className="font-semibold">
                    {new Date(user.created_at || '').toLocaleDateString()}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}