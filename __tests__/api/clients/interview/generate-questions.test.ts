/**
 * Route-boundary scaffolding for `POST /api/clients/[workspaceId]/interview/generate-questions` (U6).
 *
 * The route is a thin auth + staff gate around `generateInterviewQuestions`.
 * Helper behaviour is covered exhaustively in
 * `__tests__/lib/clients/interview-question-generator.test.ts`. We keep the
 * route boundary cases as it.todo placeholders so the test surface is
 * documented; live coverage would require a NextRequest harness which we
 * don't stand up for U6 (matching U4's pattern in
 * `__tests__/api/clients/sample-lens/generate.test.ts`).
 */
import { describe, it } from 'vitest'

describe('POST /api/clients/[workspaceId]/interview/generate-questions', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('400 when no Sample Lens exists for this workspace')
  it.todo('500 when callOpenRouter throws')
  it.todo('500 when AI output fails shape validation')
  it.todo('200 with question_set + interview_id on success')
})
