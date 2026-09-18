import type { createClient, createServiceClient } from '@/lib/supabase/server'

export type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>
export type SupabaseServiceClient = Awaited<ReturnType<typeof createServiceClient>>

/**
 * Shared dependencies threaded through every format-specific content generator.
 * Built once in the content route after auth, storyboard, concurrency, and credit
 * deduction have passed. The shapes of `run`/`news`/`format`/`storyboard` are the
 * loosely-typed rows returned by the joined Supabase query, so they stay `any` —
 * the route accessed them the same way before extraction.
 */
export interface ContentGenContext {
  runId: string
  supabase: SupabaseServerClient
  serviceClient: SupabaseServiceClient
  /** Authenticated owner (run.publisher_id === user.id is already verified) */
  user: { id: string }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  run: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  news: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  format: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  storyboard: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  storyboardArtifact: { id: string; content: any } | null
  lensMarkdown: string
  brandContext: string
  /** Optional aspect ratio override (carried for future single-picture formats) */
  aspectRatio?: string
  /** Content language (BCP-47-ish). Threaded like aspectRatio; v1.0 emits 'en'. */
  language?: string
  /** Refunds the already-deducted credits on any failure path */
  refundCredits: (reason: string) => Promise<void>
}
