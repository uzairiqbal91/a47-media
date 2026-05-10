/**
 * Route-boundary scaffolding for `POST /api/clients/[workspaceId]/interview/extract-from-transcript` (U6).
 *
 * Helper behaviour (sanitization, wrap, persistence) is covered in
 * `__tests__/lib/clients/transcript-extractor.test.ts` and
 * `__tests__/lib/clients/sanitize-transcript.test.ts`. The route only adds
 * the auth gate, body validation, and discriminator-to-HTTP mapping.
 */
import { describe, it, expect } from 'vitest'

describe('POST /api/clients/[workspaceId]/interview/extract-from-transcript', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('400 when body.transcript is missing or empty')
  it.todo('400 when body.interview_id is missing')
  it.todo('400 when interview row does not match workspace')
  it.todo('413 when cleaned transcript exceeds the token cap')
  it.todo('500 on AI error')
  it.todo('500 on AI parse error')
  it.todo('200 with extracted_answers + additional_notes + transcript_token_estimate on success')

  it('exports maxDuration = 300 for the long-running extraction', async () => {
    // Smoke test for the Vercel maxDuration export. The extraction prompt
    // can sit at the 60-90s mark on long transcripts; 300 is required.
    const mod = await import(
      '@/app/api/clients/[workspaceId]/interview/extract-from-transcript/route'
    )
    expect(mod.maxDuration).toBe(300)
  })
})
