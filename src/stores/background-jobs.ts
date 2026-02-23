import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface GenerationJob {
  runId: string
  formatName: string
  status: 'generating' | 'completed' | 'failed'
  stage?: 'script' | 'tts' | 'images' | 'video'
  startedAt: number
  completedAt?: number
}

interface BackgroundJobsState {
  jobs: GenerationJob[]
  addJob: (runId: string, formatName: string) => void
  updateJob: (runId: string, updates: Partial<Pick<GenerationJob, 'status' | 'stage'>>) => void
  removeJob: (runId: string) => void
}

/** Standalone selectors for React subscriptions (triggers re-renders) */
export const selectActiveJobs = (state: BackgroundJobsState) =>
  state.jobs.filter(j => j.status === 'generating')
export const selectCanStartNew = (state: BackgroundJobsState) =>
  state.jobs.filter(j => j.status === 'generating').length < 3

export const useBackgroundJobs = create<BackgroundJobsState>()(
  persist(
    (set, get) => ({
      jobs: [],
      addJob: (runId, formatName) => {
        if (!selectCanStartNew(get())) return
        set(state => ({
          jobs: [...state.jobs, {
            runId, formatName, status: 'generating' as const, startedAt: Date.now()
          }]
        }))
      },
      updateJob: (runId, updates) =>
        set(state => ({
          jobs: state.jobs.map(j =>
            j.runId === runId
              ? {
                  ...j,
                  ...updates,
                  ...(updates.status && updates.status !== 'generating' ? { completedAt: Date.now() } : {}),
                }
              : j
          )
        })),
      removeJob: (runId) =>
        set(state => ({ jobs: state.jobs.filter(j => j.runId !== runId) })),
    }),
    {
      name: 'a47-background-jobs',
      partialize: (state) => ({
        jobs: state.jobs.filter(j =>
          j.status === 'generating' ||
          (j.completedAt && Date.now() - j.completedAt < 86400000)
        )
      }),
    }
  )
)
