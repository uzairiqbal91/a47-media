/**
 * ENG-1547 — when two style sets match a story's tags, a small model picks one.
 * A failure returns null; the caller then uses the default among the matches.
 */
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { SMALL_JOB_MODEL } from '@/lib/ai/text-models'

export async function breakStyleSetTie(
  story: { title: string; summary?: string | null },
  candidates: ReadonlyArray<{ id: string; name: string; tags: string[] }>,
  workspaceId: string | null = null,
): Promise<string | null> {
  if (candidates.length === 0) return null
  if (candidates.length === 1) return candidates[0].id
  try {
    const response = await callOpenRouter(
      'Pick the one style set that best fits the story. Return JSON only: {"id":"<one of the given ids>"}',
      [
        `Title: ${story.title}`,
        story.summary ? `Summary: ${story.summary}` : '',
        'Sets:',
        ...candidates.map((set) => `- ${set.id}: ${set.name} (tags: ${set.tags.join(', ') || 'none'})`),
      ].filter(Boolean).join('\n'),
      {
        model: SMALL_JOB_MODEL,
        temperature: 0,
        maxTokens: 80,
        timeout: 10_000,
        maxRetries: 1,
        tag: 'style-set.tie-break',
        workspaceId,
      },
    )
    const parsed = parseAIResponse(response) as { id?: unknown } | null
    const id = parsed && typeof parsed.id === 'string' ? parsed.id : null
    return id && candidates.some((set) => set.id === id) ? id : null
  } catch (error) {
    console.error('[style-set] tie break failed:', error instanceof Error ? error.message : error)
    return null
  }
}
