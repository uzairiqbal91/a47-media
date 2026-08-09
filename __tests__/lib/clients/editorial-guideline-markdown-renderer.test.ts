/**
 * Tests for `src/lib/clients/editorial-guideline-markdown-renderer.ts` (U3).
 *
 * Pure function — pass in a payload + spec, get markdown out. We assert:
 *   - Section headings carry `## §N Title` and `## Appendix X: Title`
 *   - Bulleted fields with inline values render correctly
 *   - Multi-string-list fields render as nested bullets
 *   - §13 needs_tech_only fields are omitted
 *   - Sections with no rendered fields are omitted
 *   - Status markers do NOT appear in the output
 *   - Empty read_only_static fields are skipped
 *   - Select / multi_select render the option label, not the raw enum value
 */
import { describe, it, expect } from 'vitest'
import { renderGuidelineMarkdown } from '@/lib/clients/editorial-guideline-markdown-renderer'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import type { SectionDescriptor } from '@/lib/clients/editorial-guideline-schema'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

const TINY_SPEC: ReadonlyArray<SectionDescriptor> = [
  {
    id: 'section_demo',
    number: '3',
    title: 'Beats',
    kind: 'editable',
    fields: [
      {
        key: 'section_demo.text',
        label: 'Headline',
        control: 'single_line_text',
      },
      {
        key: 'section_demo.list',
        label: 'Primary beats',
        control: 'multi_string_list',
      },
      {
        key: 'section_demo.pick',
        label: 'Posture',
        control: 'select',
        selectOptions: [
          { value: 'a', label: 'Aggressive' },
          { value: 'b', label: 'Cautious' },
        ],
      },
    ],
  },
  {
    // ENG-241 deleted §13, the canonical spec's only `needs_tech_only` section. The renderer STILL
    // skips such fields, so the behaviour is proven here against an injected spec rather than
    // against a section that no longer exists (where the assertion could only pass vacuously).
    id: 'section_offline_demo',
    number: '98',
    title: 'Offline-handled demo',
    kind: 'needs_tech_section',
    fields: [
      {
        key: 'section_offline_demo.credential',
        label: 'CMS credential ID',
        control: 'needs_tech_only',
        alwaysMarker: 'NEEDS_TECH',
      },
    ],
  },
  {
    id: 'appendix_demo',
    number: 'A',
    title: 'Appendix demo',
    kind: 'appendix',
    fields: [
      {
        key: 'appendix_demo.about',
        label: 'About',
        control: 'read_only_static',
      },
    ],
  },
]

function payloadFor(values: Record<string, unknown>): EditorialGuidelinePayload {
  return {
    schema_version: 1,
    sections: {
      section_demo: {
        fields: Object.fromEntries(
          Object.entries(values).map(([k, v]) => [k, { value: v, marker: 'INFERRED' as const }]),
        ),
      },
    },
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
  } as EditorialGuidelinePayload
}

describe('renderGuidelineMarkdown', () => {
  it('renders a section heading with §N prefix', () => {
    const md = renderGuidelineMarkdown(
      payloadFor({ 'section_demo.text': 'Hello' }),
      TINY_SPEC,
    )
    expect(md).toContain('## §3 Beats')
  })

  it('renders an appendix heading with "Appendix X: " prefix', () => {
    const md = renderGuidelineMarkdown(
      {
        schema_version: 1,
        sections: {
          appendix_demo: {
            fields: {
              'appendix_demo.about': {
                value: 'Boilerplate text',
                marker: 'DEFAULT_APPLIED',
              },
            },
          },
        },
        question_set: null,
        transcript_draft: null,
        last_extraction_at: null,
      } as EditorialGuidelinePayload,
      TINY_SPEC,
    )
    expect(md).toContain('## Appendix A: Appendix demo')
  })

  it('renders inline-value fields as `- **Label:** value`', () => {
    const md = renderGuidelineMarkdown(
      payloadFor({ 'section_demo.text': 'Plain, sharp' }),
      TINY_SPEC,
    )
    expect(md).toContain('- **Headline:** Plain, sharp')
  })

  it('renders multi_string_list values as nested bullets', () => {
    const md = renderGuidelineMarkdown(
      payloadFor({ 'section_demo.list': ['India business', 'NRI finance'] }),
      TINY_SPEC,
    )
    expect(md).toContain('- **Primary beats:**')
    expect(md).toContain('  - India business')
    expect(md).toContain('  - NRI finance')
  })

  it('renders select values using their option label rather than the raw enum', () => {
    const md = renderGuidelineMarkdown(
      payloadFor({ 'section_demo.pick': 'a' }),
      TINY_SPEC,
    )
    expect(md).toContain('- **Posture:** Aggressive')
    expect(md).not.toContain('- **Posture:** a')
  })

  it('omits status markers from the output', () => {
    const md = renderGuidelineMarkdown(
      payloadFor({ 'section_demo.text': 'Plain' }),
      TINY_SPEC,
    )
    expect(md).not.toContain('INFERRED')
    expect(md).not.toContain('NEEDS_INTERVIEW')
    expect(md).not.toContain('NEEDS_TECH')
  })

  it('skips empty fields rather than emitting a label with no body', () => {
    const md = renderGuidelineMarkdown(
      payloadFor({ 'section_demo.text': '', 'section_demo.list': [] }),
      TINY_SPEC,
    )
    expect(md).not.toContain('- **Headline:**')
    expect(md).not.toContain('- **Primary beats:**')
  })

  it('skips needs_tech_only fields and the section they are alone in', () => {
    // Distribution credentials are handled offline; emitting an empty placeholder would tell the
    // downstream newsroom a field exists that it must never fill in.
    const md = renderGuidelineMarkdown(
      {
        schema_version: 1,
        sections: {
          section_offline_demo: {
            fields: {
              'section_offline_demo.credential': {
                value: 'vault://saaha',
                marker: 'NEEDS_TECH',
              },
            },
          },
        },
        question_set: null,
        transcript_draft: null,
        last_extraction_at: null,
      },
      TINY_SPEC,
    )
    expect(md).not.toContain('## §98')
    expect(md).not.toContain('CMS credential ID')
    expect(md).not.toContain('vault://saaha')
  })

  it('omits a section entirely when every field would be skipped', () => {
    const md = renderGuidelineMarkdown(
      payloadFor({ 'section_demo.text': '' }),
      TINY_SPEC,
    )
    expect(md).not.toContain('## §3 Beats')
  })

  describe('with the canonical spec', () => {
    // ENG-241 deleted §13 and §3's primary/secondary/tertiary beats, so the fixtures below use
    // fields the spec still declares. The `needs_tech_only` SKIP is still real renderer
    // behaviour — it just has no canonical field left to demonstrate it, so it is proven against
    // the injected TINY_SPEC above rather than pretending §13 is still there.
    it('renders §3 banned_beats as a nested-bullet list using the canonical spec', () => {
      const payload: EditorialGuidelinePayload = {
        schema_version: 1,
        sections: {
          section_3: {
            fields: {
              'section_3.banned_beats': {
                value: ['Beat one', 'Beat two'],
                marker: 'INFERRED',
              },
            },
          },
        },
        question_set: null,
        transcript_draft: null,
        last_extraction_at: null,
      }
      const md = renderGuidelineMarkdown(payload, EDITORIAL_GUIDELINE_SECTION_SPEC)
      expect(md).toContain('## §3 Beats — operational priorities')
      expect(md).toContain('- **Banned beats (never cover):**')
      expect(md).toContain('  - Beat one')
      expect(md).toContain('  - Beat two')
    })

    it('snapshot: renders a small canonical fixture matching the samples doc style', () => {
      const payload: EditorialGuidelinePayload = {
        schema_version: 1,
        sections: {
          section_3: {
            fields: {
              'section_3.banned_beats': {
                value: ['Bollywood gossip'],
                marker: 'confirmed by interview',
              },
            },
          },
          section_4: {
            fields: {
              'section_4.ignore_regions': {
                value: ['India', 'UAE'],
                marker: 'INFERRED',
              },
            },
          },
        },
        question_set: null,
        transcript_draft: null,
        last_extraction_at: null,
      }
      const md = renderGuidelineMarkdown(payload, EDITORIAL_GUIDELINE_SECTION_SPEC)
      // Snapshot-style assertions on the key invariants instead of a raw
      // string snapshot (which would be brittle to label tweaks).
      expect(md).toMatch(/## §3 Beats — operational priorities\n/)
      expect(md).toMatch(/## §4 Geographic focus\n/)
      expect(md).toMatch(/- \*\*Ignore regions:\*\*\n  - India\n  - UAE\n/)
    })
  })
})
