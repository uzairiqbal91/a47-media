/**
 * Tests for `src/lib/clients/master-lens-validator.ts` (U7).
 *
 * The validator is the structural gate between the master-synthesizer's AI
 * output and persistence. We assert:
 *   - a fully-shaped document passes
 *   - each missing structural component is reported back to the caller
 */
import { describe, it, expect } from 'vitest'
import { validateMasterLensStructure } from '@/lib/clients/master-lens-validator'

const VALID_MASTER_MD = `# Acme Daily — Brand Voice & Editorial Profile

> **Card Summary**
> - **Tone:** Sharp, plain
> - **Topics:** Business · Tech · Markets
> - **Audience:** Operators
> - **Editorial perspective:** Follow the money
> - **Primary success metric:** Forward to a colleague
> - **Summary:** Operator-grade business intelligence.

---

## Brand Voice & Personality

> "We don't bury the lede."
> — Sarah, onboarding interview

Body paragraph one. Body paragraph two.

---

## Target Audience

> "Mid-market operators."
> — Sarah, onboarding interview

Body.

---

## Topics Covered

> "Money, power, taste."
> — Sarah, onboarding interview

Body.

---

## Tone & Style

> "Sharp, plain English."
> — Sarah, onboarding interview

Body.

---

## Editorial Perspective

> "Follow the money."
> — Sarah, onboarding interview

Body.

---

## Content Goals

> "Forward to a colleague."
> — Sarah, onboarding interview

Body.

---

## Voice Fidelity Sample

> Consider a hypothetical scenario...

---

## Metadata

| Field | Value |
|---|---|
| Generated at | 2026-05-11T00:00:00Z |
| Conflicts resolved (samples won) | 4 |
`

describe('validateMasterLensStructure', () => {
  it('passes a fully-shaped document', () => {
    const result = validateMasterLensStructure(VALID_MASTER_MD)
    expect(result.valid).toBe(true)
  })

  it('reports missing H1', () => {
    const md = VALID_MASTER_MD.replace(
      '# Acme Daily — Brand Voice & Editorial Profile',
      '## Brand Voice & Editorial Profile' // demoted to H2
    )
    const result = validateMasterLensStructure(md)
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.missing).toContain(
        'H1 header with "Brand Voice & Editorial Profile"'
      )
    }
  })

  it('reports missing Card Summary', () => {
    const md = VALID_MASTER_MD.replace('> **Card Summary**', '> Card Summary')
    const result = validateMasterLensStructure(md)
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.missing).toContain(
        'Card Summary blockquote (> **Card Summary**)'
      )
    }
  })

  it('reports each missing H2 section by name', () => {
    const sections = [
      'Brand Voice & Personality',
      'Target Audience',
      'Topics Covered',
      'Tone & Style',
      'Editorial Perspective',
      'Content Goals',
    ]
    for (const section of sections) {
      const md = VALID_MASTER_MD.replace(`## ${section}`, `### ${section}`)
      const result = validateMasterLensStructure(md)
      expect(result.valid).toBe(false)
      if (!result.valid) {
        expect(result.missing).toContain(`## ${section}`)
      }
    }
  })

  it('reports missing Voice Fidelity Sample', () => {
    const md = VALID_MASTER_MD.replace(
      '## Voice Fidelity Sample',
      '## Fidelity Sample'
    )
    const result = validateMasterLensStructure(md)
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.missing).toContain('## Voice Fidelity Sample')
    }
  })

  it('accepts new-format lens without Metadata block (May 2026 format change)', () => {
    // Drop the entire `## Metadata` section and trailing table — new prompt no
    // longer emits it. Must validate.
    const md = VALID_MASTER_MD.replace(/## Metadata[\s\S]*$/, '')
    const result = validateMasterLensStructure(md)
    expect(result.valid).toBe(true)
  })

  it('accepts legacy-format lens WITH Metadata block (backward compat)', () => {
    // Existing definitive lenses generated under the old prompt still have
    // `## Metadata`. They must continue to validate.
    const result = validateMasterLensStructure(VALID_MASTER_MD)
    expect(result.valid).toBe(true)
  })

  it('accepts new-format lens WITH Additional Context & Guardrails (optional section)', () => {
    // New prompt emits this section; it is allowed but NOT required.
    const md = VALID_MASTER_MD.replace(
      '## Voice Fidelity Sample',
      '## Additional Context & Guardrails\n\n- Terminology: foo, bar\n- Avoid: jargon\n\n## Voice Fidelity Sample'
    )
    const result = validateMasterLensStructure(md)
    expect(result.valid).toBe(true)
  })

  it('accepts minimal-format lens (no Metadata, no Additional Context)', () => {
    // Legacy lenses lacking Additional Context AND with Metadata stripped must
    // still pass — backward-compat for the transition window.
    const md = VALID_MASTER_MD.replace(/## Metadata[\s\S]*$/, '')
    const result = validateMasterLensStructure(md)
    expect(result.valid).toBe(true)
  })

  it('returns multiple missing entries when many components are absent', () => {
    const result = validateMasterLensStructure('just a title')
    expect(result.valid).toBe(false)
    if (!result.valid) {
      // H1 + Card Summary + 6 H2 + Voice Fidelity = 9 required
      expect(result.missing.length).toBeGreaterThanOrEqual(9)
    }
  })
})
