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
 *     A red line is honoured 4 times in 7, so any string promising that stories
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
 * The always-visible scoping line, first half: what saving changes, what reviewing changes, and when.
 *
 * Rendered in EVERY state, so it is never absent in the state the original confusion arose in.
 *
 * ─── ENG-421 U4 / KTD9 corrected this sentence, because it had become false ───
 *
 * It used to say changes "reach the article writer and the chat assistant only after they are
 * approved". That was true when it was written and stopped being true under ENG-404: the writer
 * reads the CURRENT SAVED version, reviewed or not, and a rule that told an operator otherwise
 * meant they believed a live edit was queued. Reviewing is a recorded milestone — who checked, and
 * when — and it writes the render snapshots the per-masthead check needs. Both halves are real;
 * only the causal claim was wrong.
 *
 * "Handed to" is load-bearing (see 2. above). "The wording they were written with" avoids the word
 * "version", which ENG-367 names as our vocabulary rather than the reader's.
 */
export const GUIDELINE_APPROVAL_NOTE =
  'Changes to these rules are handed to the article writer on every new story from the moment they ' +
  'are saved — stories already written keep the wording they were written with — and to the chat ' +
  'assistant from its next reply. Marking them reviewed records who checked them and when, and ' +
  'switches on the per-masthead writing check.'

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
 *  - **Lessons from rejections** (formerly "Learned rules") live on Agent Config with their own
 *    lifecycle — active at once, undone there (ENG-892) — so this line simply does not speak for them.
 *  - **Voice** — the approved House Lens — also shapes the words in a story, so "anything that
 *    changes the words comes through this guideline" would have been wrong too. The claim below is
 *    about the five named sections only, and says nothing about what else may reach the writer.
 */
export const IMMEDIATE_SECTIONS_NOTE =
  'Identity and Styles (brand colours, logo, fonts, the narrator, stock or cloned voice, watermark, ' +
  'carousel and video styles, and brand sources) save as soon as you change them, and none of them ' +
  'waits for approval — they shape how the work looks and sounds rather than what a story says.'

/**
 * ENG-1332 — the one line the Rules screen opens with. The two notes above stay one click away
 * ("How changes apply"), word for word: they were a paragraph before anything useful on the screen.
 */
export const RULES_SUMMARY_LINE =
  'Saved changes reach the writer from the next story. Marking them reviewed records who checked.'

/**
 * Pending edits, as any viewer sees it (KTD4).
 *
 * Attribution-neutral: it is the document that has changes, not the reader who left them. States
 * the standing truth as well as the pending one, because "awaiting approval" alone reads as an
 * outage — the previously approved wording is still doing its job the whole time.
 */
export const GUIDELINE_EDITS_PENDING =
  'Recent changes have not been reviewed yet — the writer is already using them.'

/** Pending edits, for someone who can act on it. Second person appears ONLY here (KTD4). */
export const GUIDELINE_EDITS_PENDING_STAFF =
  'Recent changes have not been reviewed yet — the writer is already using them. Marking them ' +
  'reviewed records that you checked them.'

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
  'Nobody has reviewed these rules yet. The writer is already using them; your account manager ' +
  'records the review here.'

/** The in-block draft state, for someone who can act on it. */
export const GUIDELINE_DRAFT_STAFF =
  'Nobody has reviewed these rules yet. The writer is already using them — marking them reviewed ' +
  'records that you checked them and switches on the per-masthead writing check.'

/**
 * Agent Config → Custom Instructions (ENG-367 · R8 · U3).
 *
 * Lives here rather than beside the config page so it shares vocabulary with the strings above —
 * both describe the same split to the same reader, and the forensic capture found this field
 * holding three rules about article prose in a workspace whose guideline path was working
 * perfectly. "Handed to" and "the Editorial Guideline" are deliberately the same words
 * {@link GUIDELINE_APPROVAL_NOTE} uses.
 *
 * ENG-421 U4 dropped "approved" from that phrase. It said articles are written from the APPROVED
 * Editorial Guideline, which stopped being true under ENG-404 — the writer reads the current saved
 * version. The shared vocabulary is the point of the sentence and survives; the stale adjective did
 * not.
 */
export const CUSTOM_INSTRUCTIONS_SCOPE_NOTE =
  'The chat assistant follows this straight away. Finished articles do not read it — they are ' +
  'written from the Editorial Guideline on the Brand tab instead.'

/**
 * ENG-2444 phase 2c — the in-app help beside Agent Config's "Allow game and film violence in carousel photos" switch
 * (`agent_config.carouselPhotoViolence`, off by default). The photo desk's `violence` check is what it switches.
 */
export const CAROUSEL_PHOTO_VIOLENCE_HELP =
  'Off: a carousel never uses a photo it found that shows a weapon being aimed or fired, blood, a fight or an ' +
  'explosion with people in it, including scenes from video games and films. That slide gets another photo or an ' +
  'AI picture instead. Turn it on for a news brand that covers games or films and needs their scenes. Photos you ' +
  'add yourself are never left out for this.'

/**
 * ENG-421 U4 (R15, R16 · KTD9) — the review notice, scoped to the Rules chapter and the board.
 *
 * These replace the workspace-wide `GuidelineNeverApprovedBanner`, which said "this client's rules
 * never reach the writer". That sentence was true when ENG-316 wrote it and false from the day
 * ENG-404 shipped — and once every voice edit inserts a fresh unreviewed version, it would have
 * shown on every screen of every actively-maintained client, permanently.
 *
 * TWO notices, not one, because they are different facts with different actions:
 *   - the RULEBOOK: has a human read these rules, and was that before the current rebuild?
 *   - the WRITING RULES: are the countable limits an agreement, or house defaults that forbid
 *     nothing?
 *
 * Every string states what is TRUE RIGHT NOW before what is owed. An operator who reads "not
 * reviewed" and infers "not working" will go looking for an outage that is not there.
 */
export const RULES_NEVER_REVIEWED =
  'Nobody has checked these rules yet. The writer is already using them.'

export const RULES_REBUILDING =
  'These rules are being rebuilt from the voice you just saved. The writer is using the previous ' +
  'version until that finishes — about a minute.'

export const RULES_REGENERATED_SINCE_REVIEW =
  'Rebuilt since anyone last checked them — the writer is already using the new version.'

export const RULES_REVIEWED_CURRENT =
  'Checked, and the writer is using exactly what you see here.'

export const WRITING_RULES_UNCONFIRMED =
  'The writing limits — article length, sentence and paragraph size — have not been agreed yet, ' +
  'so this client is on house defaults, which forbid nothing.'

export const WRITING_RULES_CONFIRMED_OLDER =
  'The writing limits were agreed against an earlier version of the voice. They are still in ' +
  'force; the suggested numbers below have moved.'

export const WRITING_RULES_CONFIRMED_CURRENT =
  'The writing limits are agreed and match the voice in force.'

/** A read that did not complete. Never phrased as either good or bad news. */
export const RULES_REVIEW_UNKNOWN =
  'We could not check the review state just now. Refresh to try again.'

/**
 * ENG-481 — which outputs each Brand Setup section actually steers, as chips on the overview and
 * on each screen.
 *
 * Static on purpose: the answer comes from reading the generation paths, not from a row. It
 * changes only when a generation path changes — which is when this list must change with it, or
 * the page lies.
 *
 *  - Voice: the House Lens reaches every prompt that writes words — the article writer, the
 *    carousel and graphic copy passes (and the captions they produce), the audio-script prompts,
 *    the video storyboard, and the chat assistant's system prompt.
 *  - Rules: the editorial guideline reaches the same set.
 *  - Identity (ENG-1332): the logo, colours and fonts reach carousels, graphics and every video
 *    style; the visual brief and watermark reach article hero and body images; the narrator reads
 *    chat's AI videos and audio pieces (morning videos and reels have no narrator).
 *  - Styles (ENG-1332): the chosen carousel style reaches image carousels and graphics; the video
 *    styles reach morning and chat reels, video carousels and photo slideshows.
 */
export const BRAND_SECTION_USED_BY: Record<'voice' | 'rules' | 'identity' | 'styles' | 'knowledge', readonly string[]> = {
  voice: ['Articles', 'Graphic copy', 'Captions', 'Audio scripts', 'Video scripts', 'Chat assistant'],
  rules: ['Articles', 'Graphic copy', 'Captions', 'Audio scripts', 'Video scripts', 'Chat assistant'],
  identity: ['Carousels', 'Graphics', 'Videos', 'Article images', 'Narration'],
  styles: ['Carousels', 'Graphics', 'Reels', 'Video carousels', 'Slideshows'],
  // ENG-1527 — the shelf's brief reaches every writer, reel copy, the morning brief and the chat (ENG-1577).
  knowledge: ['Articles', 'Graphic copy', 'Captions', 'Audio scripts', 'Video scripts', 'Reels', 'Morning ideas', 'Chat assistant'],
}

/** The four sections' names and one-line ledes, shared by the overview cards and the screens. */
export const BRAND_SECTION_META: Record<'voice' | 'rules' | 'identity' | 'styles' | 'knowledge', { title: string; lede: string }> = {
  voice: { title: 'Voice', lede: 'How this client writes.' },
  rules: { title: 'Rules', lede: 'What the writer must and must not do.' },
  identity: { title: 'Identity', lede: 'Logo, colours, fonts and the narrator voice.' },
  styles: { title: 'Styles', lede: 'The looks carousels and videos are made in.' },
  knowledge: { title: 'Knowledge', lede: 'What this client knows: their files, notes, ideas and past posts.' },
}

/**
 * ENG-1577 — the Knowledge screen's status line, now that the agents read the shelf (ENG-1527).
 * Says what saving does, so nobody expects the shelf to be quoted as a source.
 */
export const KNOWLEDGE_HOW_IT_IS_USED =
  'Everything here is kept for this client only. The writers and the chat read its brief as background, and it is never quoted as a source.'

/** ENG-1525 — what a review-only guest sees instead of the shelf (the routes refuse them reading it). */
export const KNOWLEDGE_PRIVATE_NOTE =
  "The knowledge shelf is private to the client's owner and the A47 team."


/** ENG-634 — Look is empty. Do not imply they must post or add Instagram first. */
export const LOOK_UNSET_HEADLINE = 'Nothing saved yet.'
export const LOOK_UNSET_DETAIL =
  'Set colours, upload a logo, or add their website or Instagram and we will read the rest.'
export const LOOK_HAND_SET_DETAIL = 'Set in Brand Setup.'
