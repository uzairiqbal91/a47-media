/**
 * Editorial Guideline schema spec (U2).
 *
 * Single source-of-truth for the 15-section + 4-appendix structure of the
 * per-client editorial guideline. The Config Seeder (U4) targets this shape;
 * the validator (U3) enforces it; the structured editor (U6) renders it; the
 * markdown renderer (U3) consumes it.
 *
 * Section content is authored verbatim from `docs/editorial_guidelines_template.md`.
 * Control-kind choices are sanity-checked against `docs/editorial_guidelines_samples.md`
 * (e.g. signature quotes are paragraph-length → multi_line_text).
 *
 * Field keys use dot notation `section_<n>.<field_name>` so they are globally
 * unique and survive being flattened into a single Map for the merge dialog
 * (U6). The structural-uniqueness test in the U2 test suite asserts this.
 *
 * §1 is client-identity metadata seeded at creation but AM-editable (fields
 * are `single_line_text` so mistakes can be corrected by hand). §13 is the
 * NEEDS_TECH section — every field carries `alwaysMarker: 'NEEDS_TECH'` and
 * the control is disabled in the UI (R23). Appendices A–D carry only
 * read-only boilerplate.
 */
import type { StatusMarker } from './editorial-guideline-types'

// ────────────────────────────────────────────────────────────
// Control + marker primitives
// ────────────────────────────────────────────────────────────

export type FieldControlKind =
  | 'single_line_text'
  | 'multi_line_text'
  | 'multi_string_list'
  | 'number'
  | 'select'
  | 'multi_select'
  | 'free_text'
  | 'read_only_static'
  | 'needs_tech_only'

export interface FieldDescriptor {
  /** Globally unique within the spec. Format: `<sectionId>.<short_name>`. */
  key: string
  label: string
  control: FieldControlKind
  /** Optional UI hint rendered under the control. */
  helperText?: string
  /** Initial marker if the seeder leaves the field untouched. */
  defaultMarker?: StatusMarker
  /** Forces the marker regardless of edits — used for §13 NEEDS_TECH fields. */
  alwaysMarker?: StatusMarker
  /** Enum options for `select` / `multi_select` controls. */
  selectOptions?: ReadonlyArray<{ value: string; label: string }>
  /** Loose validation. Not blocking save; surfaced as a UI warning only. */
  validation?: { minItems?: number; maxLen?: number }
}

export interface SectionDescriptor {
  /** Stable id used as the key in `EditorialGuidelinePayload.sections`. */
  id: string
  /** Human-facing section number (e.g. '1', '2.3', 'A'). */
  number: string
  title: string
  /**
   * `editable` — normal AM-edited section.
   * `read_only_metadata` — §1; auto-populated from client_workspaces.
   * `needs_tech_section` — §13; every field is NEEDS_TECH sticky.
   * `appendix` — A–D; read-only boilerplate.
   */
  kind: 'editable' | 'read_only_metadata' | 'needs_tech_section' | 'appendix'
  fields: ReadonlyArray<FieldDescriptor>
}

// ────────────────────────────────────────────────────────────
// Marker transition rules
// ────────────────────────────────────────────────────────────

/**
 * Pure function: given a field's current marker and the source of the edit
 * (manual AM inline edit vs the Operational Transcript Extractor),
 * returns the marker the field should hold after the edit.
 *
 * Transition table (verbatim from plan U2):
 *
 *   current                          | am_inline                 | extractor
 *   ─────────────────────────────────┼───────────────────────────┼───────────────────────────
 *   INFERRED                         | confirmed by AM           | confirmed by interview
 *   INFERRED_NEEDS_VALIDATION        | confirmed by AM           | confirmed by interview
 *   DEFAULT_APPLIED                  | confirmed by AM           | confirmed by interview
 *   NEEDS_INTERVIEW                  | confirmed by AM           | confirmed by interview
 *   NEEDS_TECH                       | NEEDS_TECH (sticky)       | NEEDS_TECH (sticky)
 *   confirmed by interview           | confirmed by AM (override)| confirmed by interview (no-op)
 *   confirmed by AM                  | confirmed by AM (no-op)   | confirmed by interview (later wins)
 */
export function transitionMarkerOnEdit(
  currentMarker: StatusMarker,
  editSource: 'am_inline' | 'extractor',
): StatusMarker {
  // NEEDS_TECH is sticky under both sources — the §13 controls are disabled
  // in the UI and the extractor never targets them, but defensive code path.
  if (currentMarker === 'NEEDS_TECH') return 'NEEDS_TECH'

  return editSource === 'am_inline' ? 'confirmed by AM' : 'confirmed by interview'
}

// ────────────────────────────────────────────────────────────
// Section spec — 19 sections + 4 appendices = 23 entries. If you add or remove an entry,
// `__tests__/lib/clients/editorial-guideline-schema.test.ts` pins the spec's length (23), so that
// test is the other edit — and this comment is the third.
// ────────────────────────────────────────────────────────────

/**
 * §1 — Client identity. Seeded from `client_workspaces` at creation, but the
 * AM must be able to correct any field by hand (a seeded website / account
 * manager / time zone is often wrong or blank). So every field is an editable
 * `single_line_text` control and the section is `editable` — the values are
 * persisted in the payload and, once edited, are the source of truth for the
 * rendered markdown. Editing a field flips its marker to `confirmed by AM`.
 */
const SECTION_1: SectionDescriptor = {
  id: 'section_1',
  number: '1',
  title: 'Client identity',
  kind: 'editable',
  fields: [
    { key: 'section_1.publication_name', label: 'Publication name', control: 'single_line_text' },
    { key: 'section_1.client_id', label: 'Client ID', control: 'single_line_text' },
    { key: 'section_1.primary_website', label: 'Primary website', control: 'single_line_text' },
    {
      key: 'section_1.primary_editorial_contact',
      label: 'Primary editorial contact',
      control: 'single_line_text',
      helperText: 'Name, email, phone',
    },
    {
      key: 'section_1.editorial_owner',
      label: 'Editorial owner on client side',
      control: 'single_line_text',
      helperText: 'Final say on guideline updates',
    },
    { key: 'section_1.a47_account_manager', label: 'A47 account manager', control: 'single_line_text' },
    { key: 'section_1.onboarding_date', label: 'Onboarding date', control: 'single_line_text' },
    {
      key: 'section_1.newsroom_time_zone',
      label: 'Time zone of primary newsroom',
      control: 'single_line_text',
    },
  ],
}

/**
 * §2 — Lens onboarding audit trail. Tracks the state of the master house lens
 * lifecycle. Most fields auto-populate from the lens pipeline but the
 * signature quotes (§2.3) are manually captured during the lens interview.
 */
const SECTION_2: SectionDescriptor = {
  id: 'section_2',
  number: '2',
  title: 'Lens onboarding audit trail',
  kind: 'editable',
  fields: [
    // 2.1 — Reference samples (URLs + rationale + date submitted)
    {
      key: 'section_2.reference_samples',
      label: 'Reference samples',
      control: 'multi_line_text',
      helperText: 'One per line: URL or filename — why representative — date submitted',
      defaultMarker: 'INFERRED',
    },
    // 2.2 — Sample-based extraction
    {
      key: 'section_2.sample_extraction_generated_on',
      label: 'Sample extraction — generated on',
      control: 'single_line_text',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_2.sample_extraction_status',
      label: 'Sample extraction — status',
      control: 'select',
      selectOptions: [
        { value: 'draft', label: 'Draft' },
        { value: 'reviewed_by_client', label: 'Reviewed by client' },
        { value: 'superseded_by_master', label: 'Superseded by master' },
      ],
      defaultMarker: 'INFERRED',
    },
    // 2.3 — Onboarding interview
    {
      key: 'section_2.onboarding_interview_conducted_by',
      label: 'Onboarding interview — conducted by (A47 AM)',
      control: 'single_line_text',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_2.onboarding_interview_date',
      label: 'Onboarding interview — date',
      control: 'single_line_text',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_2.onboarding_interview_duration',
      label: 'Onboarding interview — duration',
      control: 'single_line_text',
      defaultMarker: 'INFERRED',
    },
    // Signature quotes — one per lens section, captured from wrap-up. Paragraph length.
    {
      key: 'section_2.signature_quote_brand_voice',
      label: 'Signature quote — Brand voice',
      control: 'multi_line_text',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_2.signature_quote_target_audience',
      label: 'Signature quote — Target audience',
      control: 'multi_line_text',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_2.signature_quote_topics',
      label: 'Signature quote — Topics',
      control: 'multi_line_text',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_2.signature_quote_tone',
      label: 'Signature quote — Tone',
      control: 'multi_line_text',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_2.signature_quote_editorial_perspective',
      label: 'Signature quote — Editorial perspective',
      control: 'multi_line_text',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_2.signature_quote_content_goals',
      label: 'Signature quote — Content goals',
      control: 'multi_line_text',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    // 2.4 — Interview-based synthesis
    {
      key: 'section_2.interview_synthesis_generated_on',
      label: 'Interview synthesis — generated on',
      control: 'single_line_text',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_2.interview_synthesis_status',
      label: 'Interview synthesis — status',
      control: 'select',
      selectOptions: [
        { value: 'draft', label: 'Draft' },
        { value: 'reviewed_by_client', label: 'Reviewed by client' },
        { value: 'superseded_by_master', label: 'Superseded by master' },
      ],
      defaultMarker: 'INFERRED',
    },
    // 2.5 — Master house lens
    {
      key: 'section_2.master_lens_generated_on',
      label: 'Master house lens — generated on',
      control: 'single_line_text',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_2.master_lens_definitive_on',
      label: 'Master house lens — marked Definitive by client on',
      control: 'single_line_text',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_2.master_lens_approver_name',
      label: 'Master house lens — approver name',
      control: 'single_line_text',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_2.master_lens_next_refresh',
      label: 'Master house lens — next scheduled refresh',
      control: 'single_line_text',
      helperText: 'Default: 6-12 months from Definitive date',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    // 2.6 — Refresh triggers (multi_select of fixed boilerplate triggers)
    {
      key: 'section_2.refresh_triggers',
      label: 'Refresh triggers',
      control: 'multi_select',
      selectOptions: [
        { value: 'editorial_pivot', label: 'Client publishes a substantial editorial pivot' },
        { value: 'samples_updated', label: 'Reference samples are updated' },
        { value: 'voice_drift', label: 'Spot-check feedback indicates persistent voice drift' },
        { value: 'scheduled_refresh', label: 'Scheduled refresh date arrives' },
        { value: 'owner_changed', label: 'Client editorial owner changes' },
      ],
      defaultMarker: 'DEFAULT_APPLIED',
    },
  ],
}

/**
 * §3 — Beats. Operational mix only; editorial framing of beats lives in the
 * master house lens. The Config Seeder infers all four beat lists from the
 * lens + samples; banned beats almost always need interview confirmation.
 */
const SECTION_3: SectionDescriptor = {
  id: 'section_3',
  number: '3',
  title: 'Beats — operational priorities',
  kind: 'editable',
  fields: [
    {
      key: 'section_3.primary_beats',
      label: 'Primary beats (~60% of output)',
      control: 'multi_string_list',
      helperText: 'One per line: beat name + 1-line scope',
      defaultMarker: 'INFERRED',
      validation: { minItems: 1 },
    },
    {
      key: 'section_3.secondary_beats',
      label: 'Secondary beats (~30% of output)',
      control: 'multi_string_list',
      helperText: 'One per line: beat name + 1-line scope',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_3.tertiary_beats',
      label: 'Tertiary beats (~10% of output)',
      control: 'multi_string_list',
      helperText: 'One per line: beat name + 1-line scope',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_3.banned_beats',
      label: 'Banned beats (never cover)',
      control: 'multi_string_list',
      helperText: 'One per line: beat name + reason. Almost always interview-confirmed.',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
  ],
}

/**
 * §4 — Geographic focus. REQUIRED. Lists are seeder-inferable; cross-border
 * framing rules need client input.
 */
const SECTION_4: SectionDescriptor = {
  id: 'section_4',
  number: '4',
  title: 'Geographic focus',
  kind: 'editable',
  fields: [
    {
      key: 'section_4.primary_regions',
      label: 'Primary regions',
      control: 'multi_string_list',
      helperText: 'Regions with the most coverage',
      defaultMarker: 'INFERRED',
      validation: { minItems: 1 },
    },
    {
      key: 'section_4.secondary_regions',
      label: 'Secondary regions',
      control: 'multi_string_list',
      helperText: 'Regions with regular coverage',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_4.ignore_regions',
      label: 'Ignore regions',
      control: 'multi_string_list',
      helperText: 'Skip stories from these regions unless globally relevant',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_4.cross_border_framing_rules',
      label: 'Diaspora / cross-border framing rules',
      control: 'free_text',
      helperText: 'How home-country news is framed for diaspora and vice versa',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
  ],
}

/**
 * §5 — Story format mix. REQUIRED. Free-text grid; the seeder proposes 3-6
 * formats from sample analysis. AM validates with the client during the
 * operational interview. Storing the grid as a multi-line text blob keeps
 * the structured-editor v1 simple — future enhancement: typed format rows.
 */
const SECTION_5: SectionDescriptor = {
  id: 'section_5',
  number: '5',
  title: 'Story format mix',
  kind: 'editable',
  fields: [
    {
      key: 'section_5.format_mix',
      label: 'Format mix',
      control: 'free_text',
      helperText:
        'One block per format: format name, what it is, target %, target word count, structural rules. Should sum to ~100%.',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
  ],
}

/**
 * §6 — Voice operational constraints. Mechanical/quantitative limits not
 * captured in the master lens. Headline word count and case are seeder-
 * inferable from sample analysis; structural labels often need interview
 * confirmation.
 */
const SECTION_6: SectionDescriptor = {
  id: 'section_6',
  number: '6',
  title: 'Voice operational constraints',
  kind: 'editable',
  fields: [
    {
      key: 'section_6.headline_word_count_target',
      label: 'Headline word count — target',
      control: 'single_line_text',
      helperText: 'e.g. "8-12"',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_6.headline_word_count_max',
      label: 'Headline word count — max',
      control: 'number',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_6.headline_case',
      label: 'Headline case',
      control: 'select',
      selectOptions: [
        { value: 'title_case', label: 'Title case' },
        { value: 'sentence_case', label: 'Sentence case' },
        { value: 'mixed', label: 'Mixed' },
      ],
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_6.max_sentence_length',
      label: 'Max sentence length (words)',
      control: 'number',
      helperText: 'Default: 30',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'section_6.max_paragraph_length',
      label: 'Max paragraph length (sentences)',
      control: 'number',
      helperText: 'Default: 4',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'section_6.structural_labels',
      label: 'Structural labels',
      control: 'multi_string_list',
      helperText: 'Recurring section labels the publication uses (e.g. "Why it matters")',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_6.global_llm_tic_ban_list',
      label: 'Global LLM-tic ban list',
      control: 'read_only_static',
      helperText:
        'Always enforced across all clients — not per-client. ("delve", "tapestry", "navigate the complexities", "in today\'s fast-paced world", "ever-evolving", "crucial", "robust", "leverage" (verb), "in conclusion", "it\'s worth noting", "moreover", "furthermore", "a testament to")',
      defaultMarker: 'DEFAULT_APPLIED',
    },
  ],
}

/**
 * §7 — Cadence & timing. Volume/timing fields. Most are seeder-inferable from
 * the public site's publishing pattern; weekend/holiday policies sometimes
 * need interview confirmation.
 */
const SECTION_7: SectionDescriptor = {
  id: 'section_7',
  number: '7',
  title: 'Cadence & timing',
  kind: 'editable',
  fields: [
    {
      key: 'section_7.stories_per_day_target',
      label: 'Stories per day (target)',
      control: 'number',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_7.stories_per_day_cap',
      label: 'Stories per day (cap)',
      control: 'number',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_7.peak_publishing_windows',
      label: 'Peak publishing windows',
      control: 'multi_line_text',
      helperText: "Reader's local time, e.g. '7-9am IST, 12-2pm IST, 6-8pm IST'",
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_7.weekend_policy',
      label: 'Weekend policy',
      control: 'select',
      selectOptions: [
        { value: 'same_volume', label: 'Same volume' },
        { value: 'reduced', label: 'Reduced (specify in notes)' },
        { value: 'off', label: 'Off' },
      ],
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_7.holiday_calendar',
      label: 'Holiday calendar',
      control: 'single_line_text',
      helperText: 'Country/region whose holidays are observed',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_7.embargo_handling',
      label: 'Embargo handling',
      control: 'select',
      selectOptions: [
        { value: 'wait_for_embargo', label: 'Wait for embargo' },
        { value: 'publish_at_embargo', label: 'Publish at embargo time' },
        { value: 'case_by_case', label: 'Case-by-case' },
      ],
      defaultMarker: 'DEFAULT_APPLIED',
    },
  ],
}

/**
 * §8 — Breaking news rules. Almost entirely interview-driven; the seeder
 * cannot reliably infer breaking-news posture from public-site samples.
 */
const SECTION_8: SectionDescriptor = {
  id: 'section_8',
  number: '8',
  title: 'Breaking news rules',
  kind: 'editable',
  fields: [
    {
      key: 'section_8.run_breaking_lane',
      label: 'Run a real-time breaking-news lane?',
      control: 'select',
      selectOptions: [
        { value: 'yes', label: 'Yes' },
        { value: 'no', label: 'No' },
      ],
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_8.breaking_news_triggers',
      label: 'Breaking-news triggers',
      control: 'multi_string_list',
      helperText: 'When the publish-fast lane activates (wire reports, social signals, entity mentions, custom)',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_8.time_to_publish_target',
      label: 'Time-to-publish target',
      control: 'single_line_text',
      helperText: 'e.g. "<30 min from signal"',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_8.breaking_min_sources',
      label: 'Breaking — minimum independent sources',
      control: 'number',
      helperText: 'Recommend 2',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'section_8.breaking_source_tier_required',
      label: 'Breaking — source tier required',
      control: 'select',
      selectOptions: [
        { value: 'tier1_only', label: 'Tier-1 only' },
        { value: 'tier1_or_tier2_with_corroboration', label: 'Tier-1 or tier-2 with corroboration' },
      ],
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_8.breaking_single_source_social_policy',
      label: 'Breaking — single-source social policy',
      control: 'select',
      selectOptions: [
        { value: 'hold', label: 'Hold' },
        { value: 'publish_with_attribution', label: 'Publish with explicit attribution' },
        { value: 'never_publish', label: 'Never publish' },
      ],
      defaultMarker: 'NEEDS_INTERVIEW',
    },
  ],
}

/**
 * §9 — Sourcing & verification standards. Region-specific tier-1 source list
 * is seeder-inferable from the lens; named-source rules and anonymous-source
 * policy usually need interview confirmation.
 */
const SECTION_9: SectionDescriptor = {
  id: 'section_9',
  number: '9',
  title: 'Sourcing & verification standards',
  kind: 'editable',
  fields: [
    {
      key: 'section_9.min_independent_sources',
      label: 'Minimum independent sources per story',
      control: 'number',
      helperText: 'Recommend 2',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'section_9.named_sources_required_for',
      label: 'Named sources required for',
      control: 'multi_select',
      selectOptions: [
        { value: 'all_quotes', label: 'All quotes' },
        { value: 'numerical_claims', label: 'Numerical claims' },
        { value: 'forward_looking_statements', label: 'Forward-looking statements' },
        { value: 'other', label: 'Other (note in attribution rules)' },
      ],
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_9.attribution_rules',
      label: 'Attribution rules',
      control: 'free_text',
      helperText: 'House style for linking + crediting the publication that broke the story',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_9.anonymous_source_policy',
      label: 'Anonymous source policy',
      control: 'free_text',
      helperText: 'Allowed? Under what conditions? Who approves?',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_9.correction_policy',
      label: 'Correction policy',
      control: 'free_text',
      helperText: 'Inline edit + log? Separate corrections page? Time window for silent fixes?',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_9.region_specific_tier1_sources',
      label: 'Region-specific tier-1 sources',
      control: 'multi_line_text',
      helperText: 'Publications the verification module should treat as tier-1 for this client',
      defaultMarker: 'INFERRED',
    },
  ],
}

/**
 * §10 — Commercial & political guardrails. Almost entirely interview-driven —
 * sponsors, political alignment, COI disclosures, banned framings.
 */
const SECTION_10: SectionDescriptor = {
  id: 'section_10',
  number: '10',
  title: 'Commercial & political guardrails',
  kind: 'editable',
  fields: [
    {
      key: 'section_10.sponsor_sensitive_topics',
      label: 'Sponsor-sensitive topics',
      control: 'multi_string_list',
      helperText: 'Topics where coverage may conflict with sponsors. System flags rather than skips.',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_10.political_alignment',
      label: 'Political alignment',
      control: 'select',
      selectOptions: [
        { value: 'none', label: 'None' },
        { value: 'left_of_center', label: 'Left-of-center' },
        { value: 'right_of_center', label: 'Right-of-center' },
        { value: 'explicitly_bipartisan', label: 'Explicitly bipartisan' },
        { value: 'other', label: 'Other (specify)' },
      ],
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_10.coi_disclosures',
      label: 'Conflict-of-interest disclosures',
      control: 'free_text',
      helperText: 'Topics requiring disclosure (e.g. parent company, investors, prior employment)',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_10.banned_framings',
      label: 'Banned framings',
      control: 'multi_string_list',
      helperText: 'Specific framings to never use (e.g. "never frame remittance flows as brain drain")',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
  ],
}

/**
 * §11 — Visual identity. Hero image style and palette are seeder-inferable
 * from existing samples; alt-text / caption rules sometimes need confirmation.
 */
const SECTION_11: SectionDescriptor = {
  id: 'section_11',
  number: '11',
  title: 'Visual identity',
  kind: 'editable',
  fields: [
    {
      key: 'section_11.hero_image_style',
      label: 'Hero image style',
      control: 'select',
      selectOptions: [
        { value: 'photorealistic', label: 'Photorealistic' },
        { value: 'illustration', label: 'Illustration' },
        { value: 'photo_overlay', label: 'Photo + overlay' },
        { value: 'stock_only', label: 'Stock-photo only' },
        { value: 'mixed', label: 'Mixed' },
      ],
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_11.image_source_preferences',
      label: 'Image source preferences',
      control: 'select',
      selectOptions: [
        { value: 'ai_ok', label: 'AI-generated OK' },
        { value: 'stock_only', label: 'Stock-only' },
        { value: 'licensed_only', label: 'Licensed only' },
        { value: 'mixed', label: 'Mixed' },
      ],
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_11.ai_image_visual_cues',
      label: 'Visual cues for AI-generated images',
      control: 'free_text',
      helperText: 'Brand palette, mood, style references',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_11.alt_text_rules',
      label: 'Alt-text rules',
      control: 'free_text',
      helperText: 'Required? Length? Descriptive vs. interpretive?',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_11.caption_rules',
      label: 'Caption rules',
      control: 'free_text',
      helperText: 'Required? Format? Attribution required?',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
  ],
}

/**
 * §12 — Translation. Target language list is seeder-inferable from public
 * site; per-language voice and timing usually need confirmation.
 */
const SECTION_12: SectionDescriptor = {
  id: 'section_12',
  number: '12',
  title: 'Translation',
  kind: 'editable',
  fields: [
    {
      key: 'section_12.target_languages',
      label: 'Target languages',
      control: 'multi_select',
      helperText: 'In priority order',
      selectOptions: [
        { value: 'english', label: 'English' },
        { value: 'arabic', label: 'Arabic' },
        { value: 'urdu', label: 'Urdu' },
        { value: 'hindi', label: 'Hindi' },
        { value: 'mandarin', label: 'Mandarin' },
        { value: 'other', label: 'Other (note below)' },
      ],
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_12.per_language_voice_notes',
      label: 'Per-language voice notes',
      control: 'free_text',
      helperText: 'If voice differs by language',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_12.translation_timing',
      label: 'Translation timing',
      control: 'select',
      selectOptions: [
        { value: 'all_simultaneous', label: 'All languages publish simultaneously' },
        { value: 'primary_first_delay', label: 'Primary first, others within X hours' },
      ],
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
  ],
}

/**
 * §13 — Distribution. EVERY field is permanently NEEDS_TECH (R23). CMS and
 * social credentials are handled offline by engineering with the client's
 * tech team via secure vault; only credential IDs appear in this file in
 * future versions. v1 ships this section as disabled placeholders.
 */
const SECTION_13: SectionDescriptor = {
  id: 'section_13',
  number: '13',
  title: 'Distribution',
  kind: 'needs_tech_section',
  fields: [
    {
      key: 'section_13.primary_destination',
      label: 'Primary destination',
      control: 'needs_tech_only',
      alwaysMarker: 'NEEDS_TECH',
      helperText: 'WordPress / Ghost / custom CMS / direct social / all — handled offline',
    },
    {
      key: 'section_13.cms_credential_id',
      label: 'CMS credential ID',
      control: 'needs_tech_only',
      alwaysMarker: 'NEEDS_TECH',
      helperText: 'References secure vault; not stored here',
    },
    {
      key: 'section_13.social_channels',
      label: 'Social channels',
      control: 'needs_tech_only',
      alwaysMarker: 'NEEDS_TECH',
      helperText: 'X/Twitter, LinkedIn, Instagram, other — handled offline',
    },
    {
      key: 'section_13.social_credential_id',
      label: 'Social credential ID',
      control: 'needs_tech_only',
      alwaysMarker: 'NEEDS_TECH',
      helperText: 'References secure vault; not stored here',
    },
    {
      key: 'section_13.scheduling_rules',
      label: 'Scheduling rules',
      control: 'needs_tech_only',
      alwaysMarker: 'NEEDS_TECH',
      helperText: 'Publish immediately / batch at peak windows / spaced X minutes — handled offline',
    },
  ],
}

/**
 * §14 — Escalation & human review. Default = fully autonomous. Override only
 * what needs a human gate. Escalation contact info almost always needs
 * interview confirmation.
 */
const SECTION_14: SectionDescriptor = {
  id: 'section_14',
  number: '14',
  title: 'Escalation & human review',
  kind: 'editable',
  fields: [
    {
      key: 'section_14.review_named_entities',
      label: 'Always review — named entities',
      control: 'multi_string_list',
      helperText: 'Stories about specific named entities that always require human review',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_14.review_keywords',
      label: 'Always review — keywords',
      control: 'multi_string_list',
      helperText: 'Stories with specific keywords (e.g. "investigation", "lawsuit", "fraud")',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_14.review_confidence_threshold',
      label: 'Always review — confidence threshold',
      control: 'number',
      helperText: 'Stories where confidence score falls below this value',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'section_14.review_beats',
      label: 'Always review — beats',
      control: 'multi_string_list',
      helperText: 'Beats where every story is routed to human review',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_14.review_other',
      label: 'Always review — other',
      control: 'free_text',
      helperText: 'Free-text escalation conditions',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_14.escalation_contact_name',
      label: 'Escalation contact — name',
      control: 'single_line_text',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_14.escalation_contact_email',
      label: 'Escalation contact — email',
      control: 'single_line_text',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_14.escalation_contact_slack_whatsapp',
      label: 'Escalation contact — Slack / WhatsApp',
      control: 'single_line_text',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_14.escalation_sla',
      label: 'Escalation SLA',
      control: 'single_line_text',
      helperText: 'Max time to respond',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
  ],
}

/**
 * §15 — Standing editorial guidance. The memory bootstrap. Operational dos /
 * don'ts captured at the interview wrap-up. Free-form prose blocks; the
 * seeder can prefill from the master lens but most content is interview-
 * driven.
 */
const SECTION_15: SectionDescriptor = {
  id: 'section_15',
  number: '15',
  title: 'Standing editorial guidance — memory bootstrap',
  kind: 'editable',
  fields: [
    {
      key: 'section_15.things_we_always_do',
      label: 'Things we always do',
      control: 'free_text',
      helperText: 'Operational dos — one per line or paragraph',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_15.things_we_never_do',
      label: 'Things we never do',
      control: 'free_text',
      helperText: 'Operational don\'ts — one per line or paragraph',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_15.recurring_operational_rules',
      label: 'Recurring operational rules',
      control: 'free_text',
      helperText: 'If-then operational rules (e.g. "if story mentions X, also mention Y")',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_15.red_lines',
      label: 'Red lines (will not cross even for traffic)',
      control: 'free_text',
      helperText: 'Hard editorial limits',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
  ],
}

// ────────────────────────────────────────────────────────────
// Appendices A–D — read-only boilerplate
// ────────────────────────────────────────────────────────────

const APPENDIX_A: SectionDescriptor = {
  id: 'appendix_a',
  number: 'A',
  title: 'What A47 commits to',
  kind: 'appendix',
  fields: [
    {
      key: 'appendix_a.story_production_sla',
      label: 'Story production SLA',
      control: 'read_only_static',
      helperText: '<X hours batch lane; <30 min breaking lane (if enabled)',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'appendix_a.voice_fidelity_target',
      label: 'Voice fidelity target',
      control: 'read_only_static',
      helperText: '95%+ alignment with master house lens; measured monthly',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'appendix_a.verification_commitment',
      label: 'Verification commitment',
      control: 'read_only_static',
      helperText: 'Zero unverified claims; multi-source corroboration on every published story',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'appendix_a.pipeline_uptime',
      label: 'Pipeline uptime',
      control: 'read_only_static',
      helperText: '99.5%',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'appendix_a.feedback_turnaround',
      label: 'Feedback turnaround',
      control: 'read_only_static',
      helperText: 'Standing guidance reflected in next-day output',
      defaultMarker: 'DEFAULT_APPLIED',
    },
  ],
}

const APPENDIX_B: SectionDescriptor = {
  id: 'appendix_b',
  number: 'B',
  title: 'Updating this document',
  kind: 'appendix',
  fields: [
    {
      key: 'appendix_b.substantive_updates_policy',
      label: 'Substantive operational updates',
      control: 'read_only_static',
      helperText:
        'Beats, banned topics, breaking-news rules — trigger a 24h refresh cycle. Submit at least 48h before live.',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'appendix_b.minor_updates_policy',
      label: 'Minor updates',
      control: 'read_only_static',
      helperText: 'Cadence, distribution endpoints, escalation contacts — hot-reloaded within the hour.',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'appendix_b.reference_sample_updates_policy',
      label: 'Reference sample updates',
      control: 'read_only_static',
      helperText: 'Trigger the full lens onboarding process again. Allow 1-2 weeks for completion.',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'appendix_b.how_to_submit_changes',
      label: 'How to submit changes',
      control: 'read_only_static',
      helperText: 'Edit in shared workspace / send updated version to your A47 contact / via dashboard when available.',
      defaultMarker: 'DEFAULT_APPLIED',
    },
  ],
}

const APPENDIX_C: SectionDescriptor = {
  id: 'appendix_c',
  number: 'C',
  title: 'How the master house lens is generated',
  kind: 'appendix',
  fields: [
    {
      key: 'appendix_c.process_summary',
      label: 'Process summary',
      control: 'read_only_static',
      helperText:
        '4-step onboarding: sample collection → sample-based extraction (House Lens Seeder) → onboarding interview (~55 min) → synthesis & master generation.',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'appendix_c.signoff_gate',
      label: 'Sign-off gate',
      control: 'read_only_static',
      helperText:
        "The Definitive marker is the autonomous-publish gate. Below the bar: writer output goes through human review. Above the bar: system publishes per Section 14 rules.",
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'appendix_c.refresh_cadence',
      label: 'Refresh cadence',
      control: 'read_only_static',
      helperText:
        'Default every 6-12 months. Triggered earlier by editorial pivots, sample refreshes, editorial owner changes, or persistent voice drift.',
      defaultMarker: 'DEFAULT_APPLIED',
    },
  ],
}

const APPENDIX_D: SectionDescriptor = {
  id: 'appendix_d',
  number: 'D',
  title: 'How this file itself is generated',
  kind: 'appendix',
  fields: [
    {
      key: 'appendix_d.step_1_config_seeder',
      label: 'Step 1 — Config Seeder',
      control: 'read_only_static',
      helperText:
        'Reads master house lens + samples + interview transcript + client metadata. Produces a draft with ~60-70% of fields populated from inference and defaults.',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'appendix_d.step_2_operational_interview',
      label: 'Step 2 — Operational onboarding interview (~45 min)',
      control: 'read_only_static',
      helperText:
        'Second structured interview scoped to business-rule sections the seeder cannot infer: banned beats, breaking news, commercial guardrails, sourcing standards beyond defaults, escalation rules.',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'appendix_d.step_3_tech_handoff',
      label: 'Step 3 — Tech handoff (parallel)',
      control: 'read_only_static',
      helperText:
        "Distribution credentials handled separately by engineering with the client's tech team via secure channel. Only credential IDs appear in this file.",
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'appendix_d.step_4_synthesis_signoff',
      label: 'Step 4 — Synthesis & sign-off',
      control: 'read_only_static',
      helperText:
        'AM merges seeder draft + interview answers + tech-confirmed integration details. Client reviews on a 15-min call and approves. Autonomous-publish eligibility activates per §14.',
      defaultMarker: 'DEFAULT_APPLIED',
    },
  ],
}


// ────────────────────────────────────────────────────────────
// §16–§19 — Brand research (U17)
//
// NO MIGRATION. The section spec is a ReadonlyArray in code and the payload is jsonb, so a new
// section is a code change and nothing else. That property is why the guideline was worth
// reviving rather than replacing.
//
// Everything the ingestion pipeline learns lands here with marker `INFERRED`, and
// `transitionMarkerOnEdit()` flips a field to `confirmed by AM` the instant an operator touches
// it. That is the whole "every AI-guessed field is marked and confirmable" requirement: not a
// separate provenance system, just the marker that was already there.
// ────────────────────────────────────────────────────────────

/** §16 — what the brand LOOKS like. Seeded from the vision extractor over mirrored images. */
const SECTION_16: SectionDescriptor = {
  id: 'section_16',
  number: '16',
  title: 'Visual identity',
  kind: 'editable',
  fields: [
    {
      key: 'section_16.palette',
      label: 'Palette',
      control: 'multi_string_list',
      helperText:
        'Hex colours, most prominent first. Seeded from the brand\'s own stylesheet where we could read it, and from vision analysis of their posts where we could not.',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_16.typography',
      label: 'Typography',
      control: 'multi_line_text',
      helperText: 'Typefaces and how they are used — weights, serif/sans, character.',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_16.composition',
      label: 'Composition',
      control: 'multi_line_text',
      helperText: 'Framing, spacing, how subjects sit in frame.',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_16.photography_style',
      label: 'Photography style',
      control: 'multi_line_text',
      helperText: 'Lighting, colour grade, depth of field.',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_16.mood',
      label: 'Mood',
      control: 'single_line_text',
      helperText: 'Warm / clinical / premium / playful.',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_16.recurring_subjects',
      label: 'Recurring subjects',
      control: 'multi_string_list',
      helperText: 'What appears again and again: people, product, environment.',
      defaultMarker: 'INFERRED',
    },
  ],
}

/** §17 — who else is in this space, and how this brand is not them. */
const SECTION_17: SectionDescriptor = {
  id: 'section_17',
  number: '17',
  title: 'Competitive landscape',
  kind: 'editable',
  fields: [
    {
      key: 'section_17.competitors',
      label: 'Competitors',
      control: 'multi_string_list',
      helperText: 'Who the client is measured against, whether or not they would say so.',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_17.differentiation',
      label: 'Differentiation',
      control: 'multi_line_text',
      helperText: 'What this brand does that the others do not. Confirm this one with the client.',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_17.category_conventions',
      label: 'Category conventions to avoid',
      control: 'multi_string_list',
      helperText: 'The clichés of the category — the things everyone in it says.',
      defaultMarker: 'INFERRED',
    },
  ],
}

/** §18 — who the content is actually for. */
const SECTION_18: SectionDescriptor = {
  id: 'section_18',
  number: '18',
  title: 'Audience research',
  kind: 'editable',
  fields: [
    {
      key: 'section_18.primary_audience',
      label: 'Primary audience',
      control: 'multi_line_text',
      helperText: 'Who the brand is talking to, in their own terms.',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_18.audience_signals',
      label: 'Observed audience signals',
      control: 'multi_string_list',
      helperText: 'What the engagement data and comments actually show — not what the brand hopes.',
      defaultMarker: 'INFERRED',
    },
    {
      key: 'section_18.platform_mix',
      label: 'Where the audience is',
      control: 'multi_string_list',
      helperText: 'Platforms, ranked by where this audience actually engages.',
      defaultMarker: 'INFERRED',
    },
  ],
}

/**
 * §19 — where all of this came from.
 *
 * Read-only. An operator reading §16 and asking "how do you know that?" should not have to ask
 * anyone. Research that cannot be traced is research that cannot be trusted, and this guideline
 * is loaded into an agent's system prompt as ground truth.
 */
const SECTION_19: SectionDescriptor = {
  id: 'section_19',
  number: '19',
  title: 'Source provenance',
  kind: 'editable',
  fields: [
    {
      key: 'section_19.sources',
      label: 'Sources ingested',
      control: 'multi_string_list',
      helperText: 'Every account, channel and URL this research was drawn from.',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'section_19.ingested_at',
      label: 'Ingested at',
      control: 'single_line_text',
      helperText: 'Brand accounts change. Research has a shelf life; this is when the clock started.',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'section_19.asset_count',
      label: 'Reference images mirrored',
      control: 'number',
      helperText:
        'Held in our own storage, not hotlinked — the origin CDN urls are signed and expire.',
      defaultMarker: 'DEFAULT_APPLIED',
    },
  ],
}

/**
 * Full spec — 19 sections + 4 appendices (23 entries, length pinned by
 * `editorial-guideline-schema.test.ts`), in render order. Consumed by the
 * structured editor (U6), the validator (U3), and the markdown renderer (U3).
 *
 * §16–§19 are the brand-research sections (U17). Adding them cost NO migration: the spec is a
 * ReadonlyArray in code and the payload is jsonb.
 */
export const EDITORIAL_GUIDELINE_SECTION_SPEC: ReadonlyArray<SectionDescriptor> = [
  SECTION_1,
  SECTION_2,
  SECTION_3,
  SECTION_4,
  SECTION_5,
  SECTION_6,
  SECTION_7,
  SECTION_8,
  SECTION_9,
  SECTION_10,
  SECTION_11,
  SECTION_12,
  SECTION_13,
  SECTION_14,
  SECTION_15,
  SECTION_16,
  SECTION_17,
  SECTION_18,
  SECTION_19,
  APPENDIX_A,
  APPENDIX_B,
  APPENDIX_C,
  APPENDIX_D,
]
