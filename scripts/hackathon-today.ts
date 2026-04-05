import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
config({ path: join(dirname(fileURLToPath(import.meta.url)), '..', '.env.local') })

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL as string,
  process.env.SUPABASE_SERVICE_ROLE_KEY as string
)

async function main() {
  const today = new Date().toISOString().split('T')[0]
  const { data, error } = await sb
    .from('ai_video_generations')
    .select('id, status, created_at, publisher_id')
    .gte('created_at', today)
    .order('created_at', { ascending: false })

  console.log(`Videos created today (${today}):`, data?.length || 0)
  if (data && data.length > 0) {
    const counts: Record<string, number> = {}
    const users = new Set<string>()
    for (const r of data) {
      counts[r.status] = (counts[r.status] || 0) + 1
      users.add(r.publisher_id)
    }
    console.log('Statuses:', counts)
    console.log('Unique users:', users.size)
    console.log('Latest:', data[0].created_at)
  } else {
    console.log('No videos today. Error?', error?.message)
  }
}

main()
