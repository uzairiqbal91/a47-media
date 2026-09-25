'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { StudioModel } from '@/lib/studio/models'
import type { StudioJobView, StudioOverview } from '@/lib/studio/types'
import { studioApi, type CatalogueEntry } from './api'

/** Poll faster while something is moving, slower when the studio is quiet. */
const BUSY_POLL_MS = 5_000
const IDLE_POLL_MS = 45_000

function isActive(job: StudioJobView): boolean {
  return job.status === 'waiting' || job.status === 'rendering' || job.status === 'saving'
}

/**
 * One fetcher for the whole Studio: models once, jobs and overview on a self-scheduling timer
 * (the codebase convention — no React Query in use). Ready-transitions raise a toast.
 */
export function useStudio(viewerId: string) {
  const [featured, setFeatured] = useState<StudioModel[]>([])
  const [catalogue, setCatalogue] = useState<CatalogueEntry[]>([])
  const [jobs, setJobs] = useState<StudioJobView[] | null>(null)
  const [overview, setOverview] = useState<StudioOverview | null>(null)
  const [error, setError] = useState<string | null>(null)

  const cancelledRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const fetchingRef = useRef(false)
  const knownStatusRef = useRef<Map<string, string>>(new Map())

  const refresh = useCallback(async () => {
    if (fetchingRef.current) return
    fetchingRef.current = true
    try {
      const [{ jobs: next }, ov] = await Promise.all([studioApi.jobs({ scope: 'all', limit: 80 }), studioApi.overview()])
      if (cancelledRef.current) return
      for (const job of next) {
        const before = knownStatusRef.current.get(job.id)
        if (before && before !== job.status && job.createdBy === viewerId) {
          if (job.status === 'ready') toast.success(`Your ${job.modelTitle} ${job.kind} is ready`, { description: job.prompt.slice(0, 80) })
          else if (job.status === 'failed') toast.error(`${job.modelTitle} could not finish`, { description: job.errorMessage ?? undefined })
          else if (job.status === 'unconfirmed') toast.warning(`Higgsfield never confirmed your ${job.modelTitle} ${job.kind}`, { description: job.errorMessage ?? undefined })
        }
        knownStatusRef.current.set(job.id, job.status)
      }
      setJobs(next)
      setOverview(ov)
      setError(null)
    } catch (err) {
      if (!cancelledRef.current) setError(err instanceof Error ? err.message : 'Could not load Studio.')
    } finally {
      fetchingRef.current = false
    }
  }, [viewerId])

  const schedule = useCallback(
    (busy: boolean) => {
      clearTimeout(timerRef.current)
      timerRef.current = setTimeout(async () => {
        await refresh()
        if (!cancelledRef.current) schedule((jobsRef.current ?? []).some(isActive))
      }, busy ? BUSY_POLL_MS : IDLE_POLL_MS)
    },
    [refresh],
  )

  const jobsRef = useRef<StudioJobView[] | null>(null)
  jobsRef.current = jobs

  useEffect(() => {
    cancelledRef.current = false
    studioApi
      .models()
      .then((m) => {
        if (cancelledRef.current) return
        setFeatured(m.featured)
        setCatalogue(m.catalogue)
      })
      .catch(() => undefined)
    refresh().then(() => {
      if (!cancelledRef.current) schedule((jobsRef.current ?? []).some(isActive))
    })
    return () => {
      cancelledRef.current = true
      clearTimeout(timerRef.current)
    }
  }, [refresh, schedule])

  /** Call after a submit or cancel so the timer tightens immediately. */
  const poke = useCallback(() => {
    refresh().then(() => {
      if (!cancelledRef.current) schedule(true)
    })
  }, [refresh, schedule])

  const upsertJob = useCallback((job: StudioJobView) => {
    knownStatusRef.current.set(job.id, job.status)
    setJobs((prev) => {
      const list = prev ?? []
      const idx = list.findIndex((j) => j.id === job.id)
      if (idx === -1) return [job, ...list]
      const next = list.slice()
      next[idx] = job
      return next
    })
  }, [])

  return { featured, catalogue, jobs, overview, error, refresh, poke, upsertJob }
}
