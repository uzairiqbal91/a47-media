'use client'

import { useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'
import { useBackgroundJobs, selectActiveJobs } from '@/stores/background-jobs'
import { useAgenticHome } from '@/components/dashboard/AdHocCreateProvider'

const STALE_THRESHOLD_MS = 30 * 60 * 1000 // 30 minutes

/**
 * Polls Supabase for status updates on active background generation jobs.
 * Mount at dashboard layout level so polling persists across page navigations.
 *
 * Reads store via getState() inside the async poll callback to avoid
 * stale closures — the effect only re-mounts when the active-job count
 * transitions between zero and non-zero.
 */
export function useBackgroundJobPoller() {
  const hasActiveJobs = useBackgroundJobs(state => selectActiveJobs(state).length > 0)
  const router = useRouter()
  // Phase 1.5 (D2) — staff "View Details" lands in the agentic home; non-staff keep the wizard.
  const agenticHome = useAgenticHome()

  useEffect(() => {
    if (!hasActiveJobs) return

    let timeoutId: NodeJS.Timeout
    let isPolling = false

    const poll = async () => {
      if (document.hidden || isPolling) {
        timeoutId = setTimeout(poll, 5000)
        return
      }

      isPolling = true

      try {
        const { jobs, updateJob, removeJob } = useBackgroundJobs.getState()
        const activeJobs = jobs.filter(j => j.status === 'generating')

        if (activeJobs.length === 0) {
          isPolling = false
          return
        }

        const supabase = createClient()
        const runIds = activeJobs.map(j => j.runId)

        const { data } = await supabase
          .from('content_outputs')
          .select('run_id, status')
          .in('run_id', runIds)
          .eq('is_current', true)

        const foundRunIds = new Set(data?.map(r => r.run_id) || [])

        data?.forEach(row => {
          const toastId = `gen-${row.run_id}`
          if (row.status === 'final' || row.status === 'completed') {
            const job = activeJobs.find(j => j.runId === row.run_id)
            updateJob(row.run_id, { status: 'completed' })
            toast.dismiss(toastId)
            toast.success(`Your ${job?.formatName || 'content'} is ready!`, {
              id: toastId,
              action: {
                label: 'View Result',
                onClick: () => router.push(`/dashboard/history/${row.run_id}`),
              },
              duration: 8000,
            })
          } else if (row.status === 'failed') {
            const job = activeJobs.find(j => j.runId === row.run_id)
            updateJob(row.run_id, { status: 'failed' })
            toast.dismiss(toastId)
            toast.error(`${job?.formatName || 'Content'} generation failed`, {
              id: toastId,
              action: {
                label: 'View Details',
                onClick: () => router.push(agenticHome ?? `/dashboard/create?run=${row.run_id}`),
              },
              duration: Infinity,
            })
          }
        })

        // Clean up stale jobs with no content_output row (orphaned)
        for (const job of activeJobs) {
          if (!foundRunIds.has(job.runId) && Date.now() - job.startedAt > STALE_THRESHOLD_MS) {
            removeJob(job.runId)
          }
        }
      } catch {
        // Silent failure — next poll will retry
      } finally {
        isPolling = false
      }

      timeoutId = setTimeout(poll, 5000)
    }

    const handleVisibility = () => {
      if (!document.hidden && !isPolling) poll()
    }
    document.addEventListener('visibilitychange', handleVisibility)

    timeoutId = setTimeout(poll, 1000)

    return () => {
      clearTimeout(timeoutId)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [hasActiveJobs, router, agenticHome])
}
