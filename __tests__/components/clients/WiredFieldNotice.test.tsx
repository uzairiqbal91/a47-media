/**
 * Tests for `<WiredFieldNotice>` (ENG-466).
 *
 * The failure this component exists to prevent is a reviewer being told the WRONG thing about what
 * a field does, so the assertions check rendered words against the exported copy table rather than
 * a paraphrase — a paraphrase test passes while the UI says something else.
 *
 * The load-bearing case is the marker gate: `research_ranking` and `confirmed_facts` read a
 * confirmed value and skip an unconfirmed one, so a populated-but-inferred field is doing nothing.
 * Saying "in effect" there would be a lie the ranker contradicts.
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import {
  WiredFieldNotice,
  WIRED_FIELD_NOTICE_COPY,
} from '@/components/clients/WiredFieldNotice'
import { WIRED_FIELD_EVIDENCE } from '@/lib/clients/editorial-guideline-schema'
import type { StatusMarker } from '@/lib/clients/editorial-guideline-types'

const TIER1 = 'section_9.region_specific_tier1_sources'
const GENERATION_VIEW_FIELD = 'section_15.red_lines'
const HUMAN_REVIEW_FIELD = 'section_17.competitor_patterns'
const CONFIRMED_FACTS_FIELD = 'section_20.products'

const UNCONFIRMED: StatusMarker[] = [
  'INFERRED',
  'INFERRED_NEEDS_VALIDATION',
  'DEFAULT_APPLIED',
  'NEEDS_INTERVIEW',
  'NEEDS_TECH',
]
const CONFIRMED: StatusMarker[] = ['confirmed by AM', 'confirmed by interview']

describe('<WiredFieldNotice>', () => {
  it('renders nothing for a field with no recorded downstream read', () => {
    const { container } = render(
      <WiredFieldNotice fieldKey="section_1.not_a_wired_field" marker="INFERRED" />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  // ─── The marker gate — the whole reason this component exists ───

  it.each(UNCONFIRMED)(
    'says the tier-1 list is NOT in effect while the marker is %s',
    marker => {
      render(<WiredFieldNotice fieldKey={TIER1} marker={marker} />)
      const el = screen.getByTestId(`wired-field-notice-${TIER1}`)
      expect(el).toHaveAttribute('data-in-effect', 'false')
      expect(el).toHaveTextContent(WIRED_FIELD_NOTICE_COPY.research_ranking!.notYet!.text)
    },
  )

  it.each(CONFIRMED)('says the tier-1 list IS in effect once %s', marker => {
    render(<WiredFieldNotice fieldKey={TIER1} marker={marker} />)
    const el = screen.getByTestId(`wired-field-notice-${TIER1}`)
    expect(el).toHaveAttribute('data-in-effect', 'true')
    expect(el).toHaveTextContent(WIRED_FIELD_NOTICE_COPY.research_ranking!.inEffect.text)
  })

  it('gates a confirmed_facts field on the marker too', () => {
    render(<WiredFieldNotice fieldKey={CONFIRMED_FACTS_FIELD} marker="INFERRED" />)
    expect(
      screen.getByTestId(`wired-field-notice-${CONFIRMED_FACTS_FIELD}`),
    ).toHaveAttribute('data-in-effect', 'false')
  })

  // ─── The ungated kinds must NOT be told they are switched off ───
  //
  // `generation_view` is marker-blind: it reaches the writer whatever the marker says. Rendering
  // the "not yet" copy there would tell a reviewer to confirm a field to switch on something that
  // is already on — the mirror-image lie of the case above.

  it('never claims an ungated field is switched off, whatever the marker', () => {
    for (const marker of [...UNCONFIRMED, ...CONFIRMED]) {
      const { unmount } = render(
        <WiredFieldNotice fieldKey={GENERATION_VIEW_FIELD} marker={marker} />,
      )
      const el = screen.getByTestId(`wired-field-notice-${GENERATION_VIEW_FIELD}`)
      expect(el).toHaveAttribute('data-in-effect', 'true')
      expect(el).toHaveTextContent(WIRED_FIELD_NOTICE_COPY.generation_view!.inEffect.text)
      unmount()
    }
  })

  it('tells the reviewer a human_review field never reaches the writer', () => {
    render(<WiredFieldNotice fieldKey={HUMAN_REVIEW_FIELD} marker="INFERRED" />)
    expect(screen.getByTestId(`wired-field-notice-${HUMAN_REVIEW_FIELD}`)).toHaveTextContent(
      WIRED_FIELD_NOTICE_COPY.human_review!.inEffect.text,
    )
  })

  // ─── Anti-rot ───
  //
  // A new `via` kind added to the schema with no copy here would render NOTHING — the component
  // returns null on an unknown kind, so the field would silently go back to looking like a note.
  // That is the exact failure ENG-466 is about, so it fails the suite instead.

  it('has copy for every `via` kind present in WIRED_FIELD_EVIDENCE', () => {
    const kinds = new Set(Object.values(WIRED_FIELD_EVIDENCE).map(e => e.via))
    for (const kind of kinds) {
      expect(
        WIRED_FIELD_NOTICE_COPY[kind],
        `WIRED_FIELD_EVIDENCE uses via '${kind}' but WiredFieldNotice has no copy for it — ` +
          'the field would render no notice at all.',
      ).toBeDefined()
    }
  })

  it('gives every marker-gated kind a distinct "not yet" line', () => {
    for (const kind of ['research_ranking', 'confirmed_facts']) {
      const copy = WIRED_FIELD_NOTICE_COPY[kind]
      expect(copy?.notYet, `${kind} is marker-gated and needs a "not yet" line`).toBeDefined()
      expect(copy!.notYet!.text).not.toBe(copy!.inEffect.text)
    }
  })
})
