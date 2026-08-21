/**
 * What a WORKSPACE viewer is told about the Editorial Guideline section of the Brand Setup tab
 * (ENG-367 · R1–R4 · KTD2/KTD3/KTD4/KTD5).
 *
 * Sibling of `onboarding-copy.ts`, which is scoped to what an OPERATOR is told about taking a
 * workspace live. This file is the client-facing half: the strings on `/w/[workspaceId]/brand`,
 * where the reader may be the client themselves.
 *
 * NO IMPORTS. Client components render these, so anything pulled in here would be bundled with
 * them — the same rule the sibling module states.
 *
 * Three things these strings must keep getting right, each of which was wrong before:
 *
 *  1. SCOPE. The approval gate belongs to this ONE section. Every other section on that page —
 *     brand colours, watermark, video, cloned voice, brand sources — saves immediately and steers
 *     imagery, video and narration, never the words in a story. A notice that does not say so
 *     invites the reader to conclude their colour change is also queued behind an approval.
 *  2. OBEDIENCE. The guideline is HANDED TO the writer; it is not a guarantee about the output.
 *     A red line is honoured 4 times in 7 (CONCEPTS.md), so any string promising that stories
 *     "will follow" the guideline refiles ENG-367 after the first miss.
 *  3. ATTRIBUTION. The pending-edits state renders for every viewer, including the client, and the
 *     editor is staff-only. "Edited since approval" told a client that THEY had left something
 *     half-done. The neutral variants below describe the document's state, not the reader's.
 *
 * Actor fork (KTD3): staff get the inline approve action, non-staff get
 * {@link GUIDELINE_ACCOUNT_MANAGER} and **never a link** — `/mission-control/...` hard-redirects a
 * non-staff caller to `/dashboard`, which is the defect #2 this component already shipped and fixed
 * once in its empty state.
 *
 * Honesty scan (KTD5 · R7): the R29 describe block in
 * `__tests__/lib/clients/unlock-gate-moves-to-lens.test.ts` walks all of `src/` and fails any line
 * that co-occurs an approval word, "guideline", and a go-live verb. These strings pair approval
 * with the guideline constantly and must therefore never reach for that third token — which is also
 * the honest thing to do, since approving a guideline has not taken a workspace live since U9a.
 */

/**
 * The always-visible scoping line, first half: what approval actually changes, and when.
 *
 * Rendered in EVERY state, including "approved and nothing pending" — that is the state the
 * original confusion arose in, so a notice that only appears when something is queued would have
 * been absent exactly when it was needed.
 *
 * "Handed to" is load-bearing (see 2. above). "The wording they were written with" avoids the word
 * "version", which ENG-367 names as our vocabulary rather than the reader's.
 */
export const GUIDELINE_APPROVAL_NOTE =
  'Changes to this guideline reach the article writer and the chat assistant only after they are ' +
  'approved. From then on they are handed to the writer on every new story — stories already ' +
  'written keep the wording they were written with — and the chat assistant is handed them from ' +
  'its next reply.'

/**
 * The always-visible scoping line, second half: the surrounding sections do NOT wait for anything.
 *
 * Every named section's `brand_kits` readers were re-walked for this change. Three results shaped
 * the wording, and the second is why this does not simply say "these never touch the words":
 *
 *  - `watermark`, `color_overrides` and `cloned_voice_id` are exactly what they look like — hero
 *    compositing, carousel theming, and the TTS clone for narration.
 *  - `visual_identity`, which the **brand sources** scraper produces, has one indirect route to
 *    prose: `build-brand-research.ts` feeds the editorial-guideline seeder, so a scrape can put
 *    text into a guideline DRAFT. That draft still has to be approved. So the honest claim is not
 *    "these never reach the words" but "the route to the words runs through this guideline" —
 *    which is the sentence below, and is true of all five sections.
 *  - `colors` is also JSON-serialised into the CHAT prompt (`workspace-context.ts`), never the
 *    article writer's. Hence "how the work looks and sounds" rather than an exhaustive list of
 *    destinations, which would be stale within a release.
 *
 * It claims nothing about the retired free-text `brand_kits.guidelines` column — which does still
 * reach graphic art direction and video narration as `buildLensVoiceBrief`'s last rung, and is
 * believed empty in every production workspace — because that editor is not on this page.
 *
 * It ENUMERATES rather than saying "everything else on this page", and that is not stylistic. Two
 * other things on the Brand tab would have made a universal false:
 *
 *  - **Learned rules** has its own approval step ("Nothing applies until you approve"), so
 *    "everything else saves immediately" is wrong. Its own copy is already honest; this line simply
 *    does not speak for it.
 *  - **Voice** — the approved House Lens — also shapes the words in a story, so "anything that
 *    changes the words comes through this guideline" would have been wrong too. The claim below is
 *    about the five named sections only, and says nothing about what else may reach the writer.
 */
export const IMMEDIATE_SECTIONS_NOTE =
  'Brand colours, watermark, video, cloned voice and brand sources save as soon as you change ' +
  'them, and none of them waits for approval — they shape how the work looks and sounds rather ' +
  'than what a story says.'

/**
 * Pending edits, as any viewer sees it (KTD4).
 *
 * Attribution-neutral: it is the document that has changes, not the reader who left them. States
 * the standing truth as well as the pending one, because "awaiting approval" alone reads as an
 * outage — the previously approved wording is still doing its job the whole time.
 */
export const GUIDELINE_EDITS_PENDING =
  'Recent changes are awaiting approval — the previously approved wording is still in effect.'

/** Pending edits, for someone who can act on it. Second person appears ONLY here (KTD4). */
export const GUIDELINE_EDITS_PENDING_STAFF =
  'Recent changes are awaiting approval — the previously approved wording stays in effect until ' +
  'you re-approve.'

/** Who to ask, for a viewer with no approve button. No link, and no verb aimed at the reader. */
export const GUIDELINE_ACCOUNT_MANAGER =
  'Your account manager approves changes to this guideline.'

/**
 * The in-block draft state, for a viewer with no approve button.
 *
 * Distinct from the never-approved LAYOUT banner, which stays staff-only per ENG-316: that one is
 * an operational alarm ("a live client is running with nothing"), this one is an explanation of
 * what the reader is looking at.
 */
export const GUIDELINE_DRAFT_CLIENT =
  'This guideline is still a draft, so the writer is not being given it at all. Your account ' +
  'manager approves it here.'

/** The in-block draft state, for someone who can act on it. */
export const GUIDELINE_DRAFT_STAFF =
  'This guideline is still a draft, so the writer is not being given it at all. Approve it to hand ' +
  'it over and switch on the per-masthead anti-slop check.'

/**
 * Agent Config → Custom Instructions (ENG-367 · R8 · U3).
 *
 * Lives here rather than beside the config page so it shares vocabulary with the strings above —
 * both describe the same split to the same reader, and the forensic capture found this field
 * holding three rules about article prose in a workspace whose guideline path was working
 * perfectly. "Handed to" and "the approved Editorial Guideline" are deliberately the same words
 * {@link GUIDELINE_APPROVAL_NOTE} uses.
 */
export const CUSTOM_INSTRUCTIONS_SCOPE_NOTE =
  'The chat assistant follows this straight away. Finished articles do not read it — they are ' +
  'written from the approved Editorial Guideline on the Brand tab instead.'
