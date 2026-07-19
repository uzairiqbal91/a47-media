import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { resolveAgenticCreateHrefForUser } from '@/lib/workspace/ad-hoc-create'

/**
 * The step-by-step content wizard was retired (#370, Transformation Phase 4). Content is now
 * agent-native: staff create in their personal workspace's `/w/` agentic chat; everyone else lands
 * on the dashboard (the standalone Studio tools remain their create surface). This route survives
 * ONLY as a redirect so old bookmarks and any stray links never 404.
 */
export default async function CreatePage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  const agenticHref = await resolveAgenticCreateHrefForUser(user.id)
  redirect(agenticHref ?? '/dashboard')
}
