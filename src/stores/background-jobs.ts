import { create } from 'zustand'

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
  addJob: (runId: string, formatName: string) => boolean
  updateJob: (runId: string, updates: Partial<Pick<GenerationJob, 'status' | 'stage'>>) => void
  removeJob: (runId: string) => void
}

/** Standalone selectors for React subscriptions (triggers re-renders) */
export const selectActiveJobs = (state: BackgroundJobsState) =>
  state.jobs.filter(j => j.status === 'generating')

const MAX_CONCURRENT = 3

export const useBackgroundJobs = create<BackgroundJobsState>()(
  (set, get) => ({
    jobs: [],
    addJob: (runId, formatName) => {
      const active = get().jobs.filter(j => j.status === 'generating')
      if (active.length >= MAX_CONCURRENT) return false
      set(state => ({
        jobs: [...state.jobs, {
          runId, formatName, status: 'generating' as const, startedAt: Date.now()
        }]
      }))
      return true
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
  })
)
