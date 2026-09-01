/**
 * Editorial Guideline schema spec (U2, reduced to the wired set by ENG-241).
 *
 * Single source-of-truth for the structure of the per-client editorial guideline. The Config
 * Seeder (U4) targets this shape; the validator (U3) enforces it; the structured editor (U6)
 * renders it; the markdown renderer (U3) consumes it.
 *
 * ENG-241 — WHY THIS FILE IS 15 FIELDS AND NOT 122
 * ------------------------------------------------
 * The spec used to carry 23 sections and ~122 fields, authored verbatim from
 * `src/lib/clients/editorial-guideline-schema.ts`. An operator filled in a form that long once per client.
 * Of those ~122 fields, only a handful were read by anything — the rest were written, stored,
 * rendered, and never consulted by a prompt or a gate. They are deleted here, and the operator
 * form shrinks to the fields that change what the system does.
 *
 * THE RULE, AS OF 2026-08-10: EVERY FIELD HERE REACHES THE AGENT
 * --------------------------------------------------------------
 * Andre's decision, and it is stronger than "delete what nothing reads": a field survives ONLY if
 * the writer agent is given it as context. So this spec and `GENERATION_VIEW_FIELD_KEYS` carry
 * exactly the same keys, and `editorial-guideline-schema.test.ts` pins that equality — a field
 * added to one and not the other turns a test red.
 *
 * The two lists stay SEPARATE rather than one deriving from the other, because
 * `buildGenerationViewSpec`'s filter is the only thing that could hold back a future field that
 * must not reach the agent (§6's voice constraints were exactly that). Keeping the mechanism while
 * pinning the lists equal means such an exception is possible but never accidental.
 *
 * Every surviving field carries its read site in `WIRED_FIELD_EVIDENCE` below. That map is the
 * audit: a field with no evidence entry does not belong in this spec, and a spec key with no
 * evidence (or evidence with no spec key) turns `editorial-guideline-schema.test.ts` red in both
 * directions. Adding a field back is legitimate — but it means naming the code that reads it.
 *
 * THE ADMISSION TEST IS A LIVE CALL PATH, NOT A READ SITE
 * -------------------------------------------------------
 * §16 (visual identity) was very nearly kept, because `resolveApprovedVisualSystem` reads it out
 * of `json_payload` and THROWS without it. It was cut once someone checked who calls that
 * function: nothing does. The whole ENG-194 "resolved visual system" cluster
 * (`resolved-visual-system.ts`, `load-resolved-visual-system.ts`) has no production caller, so a
 * read inside it is not evidence of wiring — it is unshipped code reading a field.
 *
 * The live visual path never touched this document. `brand_kits.visual_identity` is written by
 * `store-visual-identity.ts` and read by `client-image-branding.ts` and `brand-brief.ts`; §16 was
 * a SECOND copy of the same vision-pass output, in a place nothing read. The brand kit owns
 * visual identity; the guideline owns business rules.
 *
 * Whoever finally wires ENG-194: point it at `brand_kits.visual_identity`, not at a §16 that no
 * longer exists.
 *
 * WHAT WAS DELETED AND WHAT IT COST
 * ---------------------------------
 * Gone entirely: §1 client identity, §2 lens audit trail, §5 format mix, §6 voice operational
 * constraints, §7 cadence, §8 breaking news, §11 and §16 visual identity, §12 translation, §13
 * distribution (NEEDS_TECH), §18 audience research, §19 source provenance, and appendices A–D.
 * Partially reduced: §3, §4, §9, §10, §14, §17. **§15 is retained in full** — see its comment.
 *
 * The cost was taken deliberately (ENG-241, Andre, 2026-08-09: "wired only, strictly"). The
 * commercial, legal and escalation-policy fields — escalation contacts and SLA, banned framings,
 * attribution rules, correction-adjacent standards, the audience and provenance research — were
 * things a HUMAN needed even though no prompt read them. Operators lose the place they recorded
 * those. That is the known price of the shorter form, not an oversight.
 *
 * SECTION NUMBERS HAVE GAPS ON PURPOSE
 * ------------------------------------
 * §3, §4, §9, §10, §14, §15, §17 — the numbering is NOT compacted to 1–7. Section ids are
 * embedded in every stored `json_payload` and in every field key (`section_9.correction_policy`),
 * so renumbering would orphan every guideline in the database. The gaps are the honest record of
 * what was removed.
 *
 * Field keys use dot notation `section_<n>.<field_name>` so they are globally unique and survive
 * being flattened into a single Map for the merge dialog (U6). The structural-uniqueness test in
 * the U2 test suite asserts this.
 *
 * FORWARD-COMPATIBILITY IS UNCHANGED, AND IT IS WHY DELETION IS SAFE
 * ------------------------------------------------------------------
 * The payload is jsonb and the validator reports unknown keys as non-blocking `extra`. A stored
 * guideline written before this reduction still validates and still renders — its deleted keys sit
 * in the JSON as inert data, and the saver merges rather than rebuilds, so `json_payload` keeps
 * every deleted value byte-for-byte through any number of later saves.
 * `editorial-guideline-legacy-payload.test.ts` is the pin on that.
 *
 * `json_payload` IS THE SURVIVOR. `rendered_markdown` IS NOT — SAY SO PLAINLY
 * ---------------------------------------------------------------------------
 * "Nothing is destroyed" is true of the payload and FALSE of the rendered artifact, and the
 * distinction is worth being exact about because the rendered document is what humans read.
 * `rendered_markdown` is a DERIVED, PERSISTED column: the renderer walks this spec, so a section
 * with no descriptor can never appear in it. The next save of a legacy draft
 * (`saveGuidelineInPlace`) or the next re-approval of a legacy approved row rewrites that column
 * from the 7-section spec, and the previously stored full document — §1 identity, §5–§8, §11–§13,
 * §14 escalation contacts, appendices A–D — is gone from THAT ROW. The values behind it are not:
 * they are still in `json_payload`, and re-deriving the old document means rendering them against a
 * spec that no longer describes them.
 *
 * So the deleted content survives as DATA and stops existing as a DOCUMENT. That is the accepted
 * price of the reduction, not an oversight — but it is a one-way step, so migrate before it is
 * taken on a client whose signed-off document matters:
 * `scripts/evidence/2026-08-09-eng241-guideline-migration-table.md`.
 */
import type { StatusMarker } from './editorial-guideline-types'

// ────────────────────────────────────────────────────────────
// Control + marker primitives
// ────────────────────────────────────────────────────────────

/**
 * `multi_select`, `read_only_static` and `needs_tech_only` have NO field in the reduced spec —
 * they were the controls for §12 target languages, the appendices, and §13 distribution. They are
 * kept because the renderer, validator, saver and field control all switch exhaustively over this
 * union: keeping them means a future field is a spec-only edit (the property that made §16–§19
 * cost no migration), while removing them would make re-adding one a six-file change.
 */
export type FieldControlKind =
  | 'single_line_text'
  | 'multi_line_text'
  | 'multi_string_list'
  | 'number'
  | 'select'
  | 'multi_select'
  | 'free_text'
  | 'read_only_static'
  /**
   * ENG-404 U10 — a list of individually addressable FACTS, each with its own citation and its own
   * status marker (`CompanyFact`). Distinct from `multi_string_list`, which carries ONE marker for
   * the whole field: confirming two of five researched names must not confirm the other three, and
   * a single-marker control forces exactly that.
   */
  | 'fact_list'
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
  /**
   * Forces the marker regardless of edits. No field uses it since §13 was deleted (ENG-241); the
   * validator's stickiness gate still honours it, so a future offline-handled field needs no new
   * mechanism.
   */
  alwaysMarker?: StatusMarker
  /** Enum options for `select` / `multi_select` controls. */
  selectOptions?: ReadonlyArray<{ value: string; label: string }>
  /** Loose validation. Not blocking save; surfaced as a UI warning only. */
  validation?: { minItems?: number; maxLen?: number }
}

export interface SectionDescriptor {
  /**
   * ENG-404 U10 — this section was added AFTER guidelines already existed, so a stored payload that
   * predates it is valid without it.
   *
   * The validator otherwise requires every spec section to be present, which is a good rule: it is
   * what stops a payload quietly losing one. But a new section cannot retroactively appear in
   * documents written before it, and without this flag adding one would make every existing
   * guideline invalid and un-saveable the moment it deployed — 13 live clients, in this case. The
   * seeder test caught it.
   *
   * A DECLARED property rather than a hardcoded exception inside the validator, so the next person
   * adding a section has to decide this consciously. Omitting it keeps the strict rule: a payload
   * that has LOST §3 is still invalid.
   */
  optionalInLegacyPayloads?: true
  /** Stable id used as the key in `EditorialGuidelinePayload.sections`. */
  id: string
  /** Human-facing section number (e.g. '3', '16'). Gapped — see the file header. */
  number: string
  title: string
  /**
   * `editable` — normal AM-edited section; every surviving section is one.
   * `read_only_metadata` / `needs_tech_section` / `appendix` — kept for the same reason as the
   * unused control kinds: the consumers switch on this and a future section may need them.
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
  // NEEDS_TECH is sticky under both sources. Since ENG-241 deleted §13 no spec field carries it,
  // and this arm has NO production trigger: a stored pre-reduction payload still holds §13 markers,
  // but every §13 key is now unknown to the spec, so the saver drops it as an extra key before any
  // marker transition runs — and `isNeedsTechField` returns false for unknown keys, which is why the
  // saver's `needs_tech_immutable` 400 is likewise unreachable today. Both are kept deliberately:
  // re-admitting an offline-handled field is then a one-line `alwaysMarker` edit rather than a
  // multi-file change, and the tests exercise both against injected specs so neither can rot into
  // passing for the wrong reason.
  if (currentMarker === 'NEEDS_TECH') return 'NEEDS_TECH'

  return editSource === 'am_inline' ? 'confirmed by AM' : 'confirmed by interview'
}

// ────────────────────────────────────────────────────────────
// Section spec — 7 sections, 15 fields. Every field is read by the code named in
// `WIRED_FIELD_EVIDENCE`; `editorial-guideline-schema.test.ts` pins the spec's shape and asserts
// the spec and that evidence map name exactly the same keys.
// ────────────────────────────────────────────────────────────

/**
 * §3 — Beats. Only the BANNED list survives: it is the one beat field the agent's brand document
 * asserts. The primary/secondary/tertiary mix was never read — the workspace's own
 * `client_workspaces.primary_beats` column feeds the lens pipeline, not this section.
 */
const SECTION_3: SectionDescriptor = {
  id: 'section_3',
  number: '3',
  title: 'Beats — operational priorities',
  kind: 'editable',
  fields: [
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
 * §4 — Geographic focus. Only the IGNORE list survives, for the same reason as §3: a prohibition
 * is an asserted rule, a preference is not.
 */
const SECTION_4: SectionDescriptor = {
  id: 'section_4',
  number: '4',
  title: 'Geographic focus',
  kind: 'editable',
  fields: [
    {
      key: 'section_4.ignore_regions',
      label: 'Ignore regions',
      control: 'multi_string_list',
      helperText: 'Skip stories from these regions unless globally relevant',
      defaultMarker: 'INFERRED',
    },
  ],
}

/**
 * §9 — Sourcing & verification standards. These are standards the agent is told to hold itself to.
 *
 * Attribution rules and named-source requirements remain deleted: nothing reads them. The
 * region-specific tier-1 list was deleted alongside them by ENG-241 and is RESTORED below, because
 * the condition that justified deleting it no longer holds — see its own docblock.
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
    /**
     * ENG-339 — RESTORED 2026-08-31, having been removed by ENG-241.
     *
     * ENG-241's rule was "delete every field no prompt or gate reads", and this one qualified: it
     * "was never consulted by the verification module [it was] written for". That deletion was
     * correct at the time. **ENG-339 is the reader that did not exist then** — `authorityScore`
     * now raises a source's ranking when the client's own confirmed list names its outlet.
     *
     * Restoring it is therefore not a reversal of that judgement, it is the same judgement applied
     * to changed facts. The field must be back in the SCHEMA specifically, because
     * `EditorialGuidelineEditor` renders `section.fields` — the schema's list, not the payload's
     * keys. While it was absent, 12 clients carried a seeder-written value that no human could
     * see, edit or confirm, and ENG-339's marker gate therefore refused all twelve. It was
     * unreachable, not merely unconfirmed.
     *
     * ── WHY THE HELPER TEXT IS PHRASED AS A WARNING ──
     *
     * Those 12 drafted lists are dense with Reuters, Bloomberg, AP, WSJ and the NYT. Saving one
     * unread stamps `confirmed by AM` on a Western wire list and produces exactly the outcome
     * ENG-335 R8/KD3 forbids — global mastheads quietly outranking the Gulf, Malaysian and
     * Pakistani outlets that actually own our clients' stories. The draft is a starting point to
     * cut down, never a suggestion to accept, and the control has to say so at the point of use.
     */
    {
      key: 'section_9.region_specific_tier1_sources',
      label: 'Tier-1 sources for this client’s region',
      control: 'free_text',
      helperText:
        'Outlets this publication treats as authoritative, by region. These RAISE a source’s '
        + 'ranking in research, so list only what the client actually trusts. If a draft is '
        + 'pre-filled, CUT what does not belong before saving — saving it confirms it.',
      defaultMarker: 'INFERRED',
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
  ],
}

/**
 * §10 — Commercial & political guardrails. Three of four survive. `banned_framings` was the
 * casualty: it reads like a red line but no prompt carried it, and §15 red lines (which does
 * reach the agent) is where a framing prohibition now has to go.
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
  ],
}

/**
 * §14 — Escalation & human review. The two "always review" triggers survive because the agent is
 * told about them. The escalation CONTACT fields (name, email, Slack, SLA) and the confidence
 * threshold do not: nothing routes to a human on this signal today, so the contact details were a
 * record with no reader. Deleting them is the sharpest edge of "wired only, strictly" — an
 * operator who needs to record who to call now has nowhere in this document to do it.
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
  ],
}

/**
 * §15 — Standing editorial guidance. RETAINED IN FULL (Andre, 2026-08-10).
 *
 * The first cut of ENG-241 kept only `red_lines` and deleted the other three as unread. Andre
 * caught it smoke-testing the PR: `things_we_always_do` on Daman Markets carries
 * "every factual claim must be followed by a superscript citation marker… every article opens
 * with a 3-point summary… backlink to existing Daman Markets articles" — a real, specific
 * production standard, and it had never reached the writer.
 *
 * That is true on every live client, and none of it is voice:
 *   A47 News      — caption ends on a question + ⇩; hard facts only from Gulf News / Khaleej
 *                   Times / The National / WAM; two-person verification on visa and labour law
 *   berita ks     — direct quotes; full titles for senior figures; quote officials verbatim
 *                   without adding opinion
 *   Daman Markets — superscript citations; 3-point opening summary; every global event tied to
 *                   Gulf relevance; body opens on mechanism, never scene-setting
 *   Myco Sports   — 4–5 question FAQ to close; dramatic opening hook; mid-article streaming promo
 *   South Era Net — multi-source by default; single-sourcing stated in copy; distress warnings
 *   takaful emarat— plain language, no jargon; headers and bullets; FAQ before the CTA
 *
 * WHY THIS IS NOT A DUPLICATE OF THE HOUSE LENS
 * --------------------------------------------
 * Both reach the agent in one prompt, so overlap here is the exact failure ENG-258 fixed (§6's
 * `max_sentence_length` contradicting the lens constraints block). It does not recur, because the
 * split is categorical: the LENS carries voice — tone, perspective, audience, topics. §15 carries
 * OPERATIONS — citation format, article structure, verification procedure, what closes a piece.
 * A writer needs both and they cannot contradict, because they describe different things.
 *
 * The seeder prompt enforces the split at the source ("stylistic guidance does NOT belong here —
 * that's lens territory"). If a future seeder run puts tone into §15, THAT is the regression to
 * catch, and it is a prompt bug rather than a schema one.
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

/**
 * §17 — Competitive landscape. Only COMPETITORS survives; it is in the agent's brand document.
 * Differentiation and category conventions were written by the deep-research pass and read by
 * nobody, so the research no longer writes them (`guideline-research.ts`).
 */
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
      // ENG-421 U11 (R17a) — how those competitors publish: topics, formats, rough cadence.
      //
      // ABSENT from `GENERATION_VIEW_FIELD_KEYS`, on purpose, and for the reason §20 is absent:
      // these are unverified claims about OTHER companies, and the generation view is
      // marker-blind. A writer handed "Gulf News runs two explainers a week" would restate it as
      // fact. It belongs in the document a human reads and confirms — which the full
      // `rendered_markdown` render and the Brand Book's Rules chapter both are.
      key: 'section_17.competitor_patterns',
      label: 'How competitors publish',
      control: 'multi_string_list',
      helperText:
        'Recurring topics, formats and rough cadence — one line per outlet, each naming the outlet '
        + 'it describes so it can be checked.',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
  ],
}

/**
 * ENG-404 U10 (R17; KD8, KTD8) — the company fact sheet.
 *
 * What deep research learned about the client's own business, as individually cited, individually
 * confirmable claims. Every other section here holds EDITORIAL POLICY — what the client wants
 * written and how. This one holds FACTS about them, which is a different kind of thing and fails in
 * a different way: a wrong policy produces off-brand copy, a wrong fact produces a false statement
 * about a real company in published work.
 *
 * That is why nothing here reaches the writer until a human confirms it, and why the section is
 * deliberately absent from `GENERATION_VIEW_FIELD_KEYS` — see the note beside that list.
 */
const SECTION_20: SectionDescriptor = {
  // ─── NUMBER 20, NOT 18, AND THE REASON IS DATA THAT STILL EXISTS ───
  //
  // §18 was "Audience research", deleted by ENG-241 for being read by nothing. Its KEY is still in
  // production: 13 stored guideline versions carry a `section_18` entry (and 12 carry `section_16`
  // and `section_19`). Re-using 18 would have made this section read that stale audience-research
  // payload as company FACTS about the client — silently, on first load, for 13 clients.
  //
  // The gaps in this spec's numbering are not cosmetic: they are the record of what was removed, and
  // a removed number is not a free one while any payload still holds it. Checked against prod before
  // choosing — `section_20` appears in zero rows.
  id: 'section_20',
  number: '20',
  title: 'Company facts',
  kind: 'editable',
  // Guidelines existed long before this section did, so theirs are valid without it. Declared
  // per-section rather than relaxed validator-wide — see the flag on SectionDescriptor.
  optionalInLegacyPayloads: true,
  fields: [
    {
      key: 'section_20.products',
      label: 'Products and services',
      control: 'fact_list',
      helperText: 'What the client actually sells or offers. Each fact carries its own source.',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_20.key_people',
      label: 'Key people',
      control: 'fact_list',
      helperText: 'Named people and their roles. Confirm each one — a wrong title is a correction.',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_20.history',
      label: 'History',
      control: 'fact_list',
      helperText: 'Founding, ownership, structure — the background a writer needs to get right.',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_20.milestones',
      label: 'Milestones',
      control: 'fact_list',
      helperText: 'Funding, launches, awards, expansions, with dates.',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
  ],
}

/**
 * Full spec, in render order. Consumed by the structured editor (U6), the validator (U3), and the
 * markdown renderer (U3).
 */
export const EDITORIAL_GUIDELINE_SECTION_SPEC: ReadonlyArray<SectionDescriptor> = [
  SECTION_3,
  SECTION_4,
  SECTION_9,
  SECTION_10,
  SECTION_14,
  SECTION_15,
  SECTION_17,
  SECTION_20,
]

// ────────────────────────────────────────────────────────────
// The audit — why each field is still here
// ────────────────────────────────────────────────────────────

/**
 * The read site for every field in the spec. This is the ENG-241 admission criterion made
 * executable: a guideline field EARNS its place by being read by a prompt or a gate, and the
 * evidence names the reader.
 *
 * `editorial-guideline-schema.test.ts` asserts this map and the spec cover exactly the same keys,
 * in both directions — so deleting a field without deleting its evidence reds, and adding a field
 * without naming a reader reds. That is the mutation test ENG-241 asked for; it cannot pass by
 * being edited to agree with itself, because agreeing requires naming code.
 *
 * There is exactly ONE consumer: the chat agent, which receives all of these as prose through the
 * approval-time `rendered_generation_markdown` snapshot (`GENERATION_VIEW_FIELD_KEYS`). `via` is
 * kept as a field rather than assumed, so a second consumer arriving has to declare itself here
 * instead of being discovered later by someone grepping.
 *
 * `readBy` must name a symbol something ACTUALLY CALLS. §16 was cut precisely because its reader
 * had no caller — a read site inside unshipped code looks identical to a live one in a grep.
 */
export interface WiredFieldEvidence {
  /**
   * Which consumer reads it.
   *
   * ENG-404 U10 added `confirmed_facts` — the second consumer this docblock anticipated. It is a
   * genuinely different read: the generation view is marker-BLIND (it renders whatever the field
   * holds), while the confirmed-facts resolver filters on each fact's own marker so an unconfirmed
   * claim reaches nothing. A fact field routed through `generation_view` would put every researched
   * claim, confirmed or not, straight into the writer's prompt.
   *
   * ENG-421 U11 added `human_review` — a field that reaches NO model, only the document a person
   * reads. It is a real reader and it is listed here for exactly the reason this table exists: a
   * field whose only justification is "an operator might look at it one day" is the shape of the
   * unread §16, and naming the render site is what makes the difference checkable.
   *
   * ENG-339 added `research_ranking` — a field that reaches no prompt and no document, but changes
   * which sources get CITED. `authorityScore` raises a source whose outlet the client's confirmed
   * list names. It is the first consumer here that acts on a field rather than displaying it, and
   * it is also the first whose read is gated on the field's own marker: an `INFERRED` value is not
   * read at all, so "wired" and "in effect" are different states for this one.
   */
  readonly via: 'generation_view' | 'confirmed_facts' | 'human_review' | 'research_ranking'
  /** `file:symbol` of the code that performs the read. */
  readonly readBy: string
}

export const WIRED_FIELD_EVIDENCE: Readonly<Record<string, WiredFieldEvidence>> = {
  // The asserted business rules — rendered into `rendered_generation_markdown` at approval
  // and served to the agent by `brand-identity.ts:loadApprovedEditorialGuideline`.
  'section_3.banned_beats': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  'section_4.ignore_regions': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  'section_9.min_independent_sources': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  'section_9.anonymous_source_policy': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  'section_9.correction_policy': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  // ENG-339 — read by the RANKER, not by a prompt, and only when a human confirmed the value.
  'section_9.region_specific_tier1_sources': { via: 'research_ranking', readBy: 'client-tier1-outlets.ts:confirmedTier1TokensFromPayload' },
  'section_10.sponsor_sensitive_topics': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  'section_10.political_alignment': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  'section_10.coi_disclosures': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  'section_14.review_named_entities': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  'section_14.review_keywords': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  'section_15.things_we_always_do': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  'section_15.things_we_never_do': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  'section_15.recurring_operational_rules': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  'section_15.red_lines': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  'section_17.competitors': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
  // ENG-421 U11 — the HUMAN document only. Deliberately not in the generation view (see the field).
  'section_17.competitor_patterns': { via: 'human_review', readBy: 'editorial-guideline-markdown-renderer.ts:renderGuidelineMarkdown' },
  // ENG-404 U10/U11 — read through `resolveConfirmedFacts`, NOT the generation view. Each fact
  // carries its own marker and only a human-confirmed one reaches a prompt; the generation view is
  // marker-blind and would render every researched claim regardless.
  'section_20.products': { via: 'confirmed_facts', readBy: 'confirmed-facts-resolver.ts:resolveConfirmedFacts' },
  'section_20.key_people': { via: 'confirmed_facts', readBy: 'confirmed-facts-resolver.ts:resolveConfirmedFacts' },
  'section_20.history': { via: 'confirmed_facts', readBy: 'confirmed-facts-resolver.ts:resolveConfirmedFacts' },
  'section_20.milestones': { via: 'confirmed_facts', readBy: 'confirmed-facts-resolver.ts:resolveConfirmedFacts' },

}
