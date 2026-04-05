import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
config({ path: join(dirname(fileURLToPath(import.meta.url)), '..', '.env.local') })

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL as string,
  process.env.SUPABASE_SERVICE_ROLE_KEY as string
)

async function poll() {
  const { data } = await sb.from('ai_video_generations').select('status, created_at, completed_at')
  const counts: Record<string, number> = {}
  let totalWait = 0, waitCount = 0
  for (const r of data || []) {
    counts[r.status] = (counts[r.status] || 0) + 1
    if (r.status === 'completed' && r.completed_at) {
      totalWait += (new Date(r.completed_at).getTime() - new Date(r.created_at).getTime()) / 1000
      waitCount++
    }
  }
  console.clear()
  console.log(new Date().toLocaleTimeString(), '— HACKATHON LIVE MONITOR')
  console.log('─'.repeat(40))
  console.log(counts)
  console.log('Avg completion time:', waitCount ? (totalWait / waitCount).toFixed(1) + 's' : 'n/a')
  console.log('Total videos:', (data || []).length)
  console.log('─'.repeat(40))
  console.log('Refreshing every 5s... Ctrl+C to stop')
}

poll()
setInterval(poll, 5000)
