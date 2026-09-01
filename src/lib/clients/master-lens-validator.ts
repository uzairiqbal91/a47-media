/**
 * Structural validator for the Master House Lens markdown produced by the
 * MASTER_LENS_SYNTHESIS_PROMPT.
 *
 * The master synthesizer is the most consequential artifact in the client
 * onboarding pipeline — it is the writer agent's voice anchor for autonomous
 * publishing. Before we persist a draft we verify that the AI output contains
 * every structural component required by `src/lib/ai/prompt-assets/master-lens.md`:
 *
 *   - One H1 with "Brand Voice & Editorial Profile" in the title
 *   - A `> **Card Summary**` blockquote
 *   - 6 H2 sections (Brand Voice & Personality, Target Audience, Topics Covered,
 *     Tone & Style, Editorial Perspective, Content Goals)
 *   - A `## Voice Fidelity Sample` H2
 *
 * The validator is BACKWARD-COMPATIBLE across the May 2026 format change:
 *   - `## Metadata` is no longer required (legacy lenses still have it; new
 *     prompt no longer emits it). Validator accepts both shapes.
 *   - `## Additional Context & Guardrails` is OPTIONAL — the new prompt emits
 *     it, legacy lenses lack it, both pass. A follow-up will tighten this once
 *     all definitive rows have regenerated under the new prompt.
 *
 * The validator returns the specific list of missing components on failure so
 * the API can surface a useful error to the AM instead of silently persisting
 * a malformed draft.
 */
export type ValidationResult =
  | { valid: true }
  | { valid: false; missing: string[] }

export const REQUIRED_H2_SECTIONS = [
  'Brand Voice & Personality',
  'Target Audience',
  'Topics Covered',
  'Tone & Style',
  'Editorial Perspective',
  'Content Goals',
] as const

/**
 * Validate that the master-synthesizer's output contains all structural
 * components defined in `src/lib/ai/prompt-assets/master-lens.md`.
 *
 * Pure function — no I/O, no throw. Returns the list of missing components
 * on failure so the API layer can map each missing item to a useful error.
 */
export function validateMasterLensStructure(markdown: string): ValidationResult {
  const missing: string[] = []

  // H1 with "Brand Voice & Editorial Profile" — the master sysprompt emits
  // `# {Publication Name} — Brand Voice & Editorial Profile`.
  if (!/^#[^#].*Brand Voice & Editorial Profile/m.test(markdown)) {
    missing.push('H1 header with "Brand Voice & Editorial Profile"')
  }

  // Card Summary blockquote: `> **Card Summary**`
  if (!/^>\s*\*\*Card Summary\*\*/m.test(markdown)) {
    missing.push('Card Summary blockquote (> **Card Summary**)')
  }

  // The 6 required H2 sections — exact section names per the sysprompt.
  for (const section of REQUIRED_H2_SECTIONS) {
    const escaped = section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`^##\\s+${escaped}\\s*$`, 'm')
    if (!re.test(markdown)) {
      missing.push(`## ${section}`)
    }
  }

  // Voice Fidelity Sample H2 — exact match (not a subsection). Still required.
  if (!/^##\s+Voice Fidelity Sample\s*$/m.test(markdown)) {
    missing.push('## Voice Fidelity Sample')
  }

  // NOTE: `## Metadata` is no longer required (May 2026 format change). Legacy
  // lenses still have it; new prompt no longer emits it. Both pass.
  //
  // NOTE: `## Additional Context & Guardrails` is OPTIONAL — the new prompt
  // emits it for backward-compatibility with legacy lenses generated under the
  // old prompt. A follow-up will require it once all definitive rows have
  // regenerated under the new prompt (see plan Deferred section).

  return missing.length === 0 ? { valid: true } : { valid: false, missing }
}
