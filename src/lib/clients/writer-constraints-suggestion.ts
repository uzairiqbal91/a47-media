import type { SupabaseClient } from '@supabase/supabase-js'
import { getCurrentGuidelineVersion } from '@/lib/clients/editorial-guideline-persistence'
import { countableLimitsFromGuideline } from '@/lib/clients/guideline-countable-limits'
import { getCurrentLensVersion, getMasterLensMarkdown } from '@/lib/clients/lens-persistence'
import { prefillFromExtraction, type WriterConstraintValues } from '@/lib/clients/lens-writer-constraints'
import { deriveConstraintsFromLens } from '@/lib/lens/writer-constraints'

/**
 * The writing limits A47 suggests: the client's own stated limits in its rules (§15) first, then what
 * the voice guide implies, then house defaults (`prefillFromExtraction`). Pure, so it suggests from
 * exactly the voice and rules the caller read.
 */
export function suggestFromSources(sources: { voicePayload: unknown; rulesMarkdown: string | null }): WriterConstraintValues {
  const markdown = sources.voicePayload ? getMasterLensMarkdown({ lens_type: 'master', json_payload: sources.voicePayload }) : null
  const statedLimits = sources.rulesMarkdown != null ? countableLimitsFromGuideline(sources.rulesMarkdown) : null
  return prefillFromExtraction(markdown ? deriveConstraintsFromLens(markdown) : null, statedLimits)
}

/**
 * The suggestion for a workspace's current voice and rules, derived on the server and never posted:
 * whoever agrees to it agrees to what they were shown. Used by the onboarding receipt, right after a
 * promotion, when the current voice is the one in force. Chat reads the voice in force itself and
 * calls {@link suggestFromSources} (ENG-2149).
 */
export async function suggestWriterConstraints(
  client: SupabaseClient,
  workspaceId: string,
): Promise<WriterConstraintValues> {
  const [version, guideline] = await Promise.all([
    getCurrentLensVersion(client, { workspaceId, lensType: 'master' }),
    getCurrentGuidelineVersion(client, { workspaceId }),
  ])
  return suggestFromSources({
    voicePayload: version?.jsonPayload ?? null,
    rulesMarkdown: guideline ? (guideline as { rendered_markdown?: string | null }).rendered_markdown ?? '' : null,
  })
}
