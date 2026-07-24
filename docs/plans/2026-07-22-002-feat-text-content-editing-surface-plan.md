---
title: Text Content Editing Surface - Plan
type: feat
date: 2026-07-22
topic: text-content-editing-surface
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Text Content Editing Surface - Plan

## Goal Capsule

- **Objective:** Make generated text articles in Mission Control readable, exportable, and editable in place — rich-text rendering everywhere, copy/DOCX export, a WYSIWYG editor, and selection-scoped AI edits — without a full regenerate.
- **Product authority:** Andre Teow (Linear ENG-31, ENG-32, ENG-33).
- **Execution profile:** Standard, 6 implementation units. One new frontend dependency (Tiptap) and one DOCX generator. No schema change. If the U5 round-trip spike fails, the read-only-`Sources:`-block fallback is materially larger than a contingency (document partitioning + re-append on save) and reopens the estimate.
- **Stop condition:** Surface a blocker if the WYSIWYG round-trip cannot preserve the trailing `Sources:` block through edit — the citation guard depends on it (U4, U5).

**Product Contract preservation:** Product Contract unchanged — enrichment added Planning Contract, Implementation Units, Verification Contract, and Definition of Done only.

---

## Product Contract

### Summary

Add an editing and export surface for generated **text** content outputs. Publishers edit the formatted article directly in a WYSIWYG editor (never seeing markdown syntax), highlight a passage and instruct the AI to rewrite only that selection, copy the formatted text or download a clean `.docx`, and see every text surface rendered as rich text. Markdown remains the stored source of truth.

### Problem Frame

Today a publisher who wants to change generated text has one option: re-prompt and regenerate the whole piece. Fixing a typo or a name, tightening one paragraph, or adding a single data point all cost a full regeneration — tokens, wait time, and the risk of losing the parts that were already good. There is no in-place text editor and no text-body edit route.

Getting text *out* of the product is also weak: there is no per-article copy button or Word export, so publishers hand-copy content elsewhere. And at least one text surface (`ContentDetailPanel`) renders the article as plain paragraphs rather than formatted rich text, so structure (headings, lists, emphasis) is lost on screen.

These three gaps sit on one surface and share the same underlying document, which is why they are planned together.

### Key Decisions

- **WYSIWYG editor, not a markdown textarea.** Publishers are non-technical; they edit formatted text and never see `##` or `**`. The stored body stays markdown — the editor serializes to and from it. This adds a rich-text editor dependency (none exists in the codebase today).
- **Selection-scoped AI edit, not a whole-doc instruction box.** The user highlights text, a small prompt appears, and the AI rewrites only that selection and swaps it in place. This preserves the untouched parts and keeps token cost low, versus re-touching the whole article each time.
- **Editing updates the current version in place and voids approval.** Manual saves and AI-selection edits both mutate the current version (no new version row per edit) and re-trigger the existing approval-void behavior, so an edited piece returns to an unapproved state for re-review.
- **DOCX is clean and structurally faithful, not brand-styled.** Proper Word headings, paragraphs, emphasis, lists, and links in default Word styling — the export exists to get structured text out, and publishers restyle to their own house style.
- **Copy defaults to formatted rich text.** The copy action places formatted content on the clipboard so it pastes into Google Docs / Word with structure intact, with a plain-text fallback.

### Requirements

**Rich-text rendering (ENG-32)**

- R1. Every surface that displays a generated text article renders it as formatted rich text (headings, lists, bold/italic, links, tables), not raw markdown symbols and not plain paragraphs.
- R2. All text-render surfaces route through the shared rich-text renderer so rendering is consistent across the feed, detail/side panel, and final content views.
- R3. Rendered text is legibly styled (heading hierarchy, spacing, list formatting) consistent with the product's editorial design system.

**Copy & export (ENG-31)**

- R4. Each text article has a Copy action that places the content on the clipboard as formatted rich text by default, pasting with structure preserved; a plain-text path is available as fallback.
- R5. Each text article has a "Download as .docx" action that produces a Word document with the article's headings, paragraphs, emphasis, ordered/unordered lists, links, and GFM tables preserved as native Word structure.
- R6. Copy and export operate per article (per content output).

**Manual editing (ENG-33)**

- R7. A publisher can edit a generated text article directly in a WYSIWYG editor — formatted text in, formatted text out — and save the changes in place.
- R8. The publisher never edits raw markdown syntax; the editor reads from and writes back to the stored markdown body.

**Edit fidelity & approval (ENG-33)**

- R9. The editor round-trips GFM tables and the trailing research `Sources:` citation block losslessly — content present before an edit is never silently dropped on save.
- R10. A save-time check blocks the save when the edit removed the `Sources:` block **or** dropped any source from it — comparing the normalized source-URL set before and after, not merely the presence of the `Sources:` marker — so the research-provenance publish gate cannot be satisfied with degraded provenance.
- R11. Saving a manual edit or an AI-selection edit voids the article's approval status, returning it to the unapproved state for re-review.

**Targeted AI edit (ENG-33)**

- R12. A publisher can select a passage in the editor, enter an instruction (e.g. "make this punchier", "shorten", "expand"), and have the AI rewrite only that selection.
- R13. The rewritten selection replaces the original selection in place; text outside the selection is unchanged.
- R14. Targeted AI edit is available alongside — not a replacement for — the existing full regenerate path.

### Key Flows

- F1. Edit a typo manually
  - **Trigger:** Publisher opens a generated text article and clicks edit.
  - **Steps:** WYSIWYG editor opens with the formatted article; publisher corrects a name; saves in place.
  - **Outcome:** Body markdown updated, approval voided, article shown as rich text with the fix. No tokens spent.
  - **Covered by:** R7, R8, R11.

- F2. Rewrite one paragraph with AI
  - **Trigger:** Publisher highlights a paragraph in the editor.
  - **Steps:** A prompt popover appears; publisher types "make this punchier"; AI returns a rewrite of just that passage; it replaces the selection.
  - **Outcome:** Only the selected passage changed; rest of the article intact; approval voided.
  - **Covered by:** R12, R13, R11.

- F3. Export for handoff
  - **Trigger:** Publisher wants the article in Word or pasted into Docs.
  - **Steps:** Publisher clicks Copy (formatted) or Download as .docx.
  - **Outcome:** Structured content lands in the clipboard or as a `.docx` with headings/lists/emphasis preserved.
  - **Covered by:** R4, R5, R6.

### Acceptance Examples

- AE1. **Covers R9, R10.** Given an article containing a GFM table and a trailing `Sources:` block, when the publisher edits an unrelated sentence and saves, then the table renders intact and the saved body's normalized source-URL set equals the original's.
- AE2. **Covers R10.** Given an article with a `Sources:` block, when an edit removes that block, then the save is blocked with a clear message before any write.
- AE3. **Covers R13.** Given a three-paragraph article, when the publisher selects paragraph two and runs a targeted AI edit, then paragraphs one and three are structurally unchanged (same text and formatting; incidental markdown re-serialization such as emphasis-delimiter or list-marker normalization is allowed, AI-driven content change is not).
- AE4. **Covers R11.** Given an approved article, when any manual or AI-selection edit is saved, then the article's compliance status is no longer approved (moved to draft via `edit_void`).
- AE5. **Covers R5.** Given an article with an H2, a bullet list, and a bold phrase, when downloaded as `.docx` and opened in Word, then the heading, list, and bold render as native Word formatting.

### Scope Boundaries

- Whole-doc AI instruction box (one prompt that revises the entire article) — deferred; selection-scoped is the v1 shape.
- Brand-styled DOCX (Fraunces headings, rust accent, font embedding) — deferred; clean default Word styling ships first.
- Editing non-text formats (video, image, carousel) — out of scope; this surface is text only. Carousel already has its own per-slide regenerate path.
- PDF or other export formats beyond DOCX — not in scope.
- Versioned edit history / per-edit version rows — out of scope; edits update the current version in place.

#### Deferred to Follow-Up Work

- Auditing the second, regex-based markdown renderer (`src/lib/render-markdown.tsx`, chat bubbles only) — separate surface, not an article display; leave as-is unless it surfaces article bodies.

### Dependencies / Assumptions

- **Rich-text renderer already exists.** `RichText` (react-markdown + remark-gfm) is used by the main displays; ENG-32's work is auditing and routing the holdout surface(s) through it, not building a renderer.
- **A WYSIWYG editor dependency must be added.** No rich-text editor exists today. Editor↔markdown fidelity for GFM tables and the `Sources:` block is the load-bearing technical risk — U5 spikes the round-trip before wiring save.
- **No DOCX library exists.** `jszip` is present but there is no docx generator; a client-side library is added in U3.
- **Approval-void behavior already exists** (`onContentEdited`) and is reused, not rebuilt. Compliance status lives on `compliance_pieces.status`, not `content_outputs`.
- **Citations are a trailing `Sources:` block**, backed by a `sources` JSONB array on `content_outputs`; `sources.ts` exposes `hasSourcesBlock` (a substring check on the `Sources:` marker), `normalizeSources`, and `appendFootnoteToTextContent`. No per-inline citation markers exist. Because `hasSourcesBlock` is presence-only, the guard compares the **normalized source-URL set** (via `normalizeSources`) before/after — a marker-presence check would pass a partially-corrupted block, so it is not sufficient.
- **The editable body field varies.** `appendFootnoteToTextContent` writes the `Sources:` block to whichever of `body` / `full_text` / `conclusion` the wrapper carries. U1 resolution and U4's write must target the **same** authoritative field the current row uses, or the edit orphans the original text (and its `Sources:` block) in a stale sibling field and the guard reads the wrong field.
- **Storage shape is settled.** Text bodies live in the `content` JSONB column of `content_outputs` as a markdown string (shapes: bare string, `{title, body, metadata}`, or `{content: {...}}`; body key may be `body`/`full_text`/`conclusion` per above). No schema change for in-place edits.

### Sources / Research

- `src/components/content-display/RichText.tsx:59-69` — shared markdown renderer (react-markdown + remark-gfm), the routing target for R1/R2.
- `src/components/content-display/FormatContentDisplay.tsx:80,96`, `src/components/history/FinalContentDisplay.tsx:521` — text already rendered via `RichText`.
- `src/components/workspace/ContentDetailPanel.tsx:144-152` — holdout rendering plain `<p>` via `readableText` (ENG-32 target).
- `supabase/baseline/0001_public_schema.sql:2263-2290` — `content_outputs`; body stored as markdown string in `content` JSONB; `sources` JSONB; `version_number`/`is_current` present; `review_status` CHECK.
- `src/app/api/content-feed/[id]/regenerate-slide/route.ts` — the mutation-route pattern to mirror (RLS `createClient()` for `auth.getUser()`, `createServiceClient()` for read+write, `resolveWorkspaceActor` + `workspaceActorErrorResponse`, `onContentEdited(client, id, user.id)`).
- `@/lib/ai` `callOpenRouter(system, user, opts)`; primary text model `anthropic/claude-sonnet-4.5`; representative call at `src/intel/pipeline.ts:841`. `data.error`/retry handled inside the base call.
- `sources.ts` — `hasSourcesBlock`, `normalizeSources`, `appendFootnoteToTextContent` (citation block helpers); `onContentEdited` lives in the compliance gate module imported by the regenerate-slide route.
- `src/components/ui/CopyButton.tsx`, `src/lib/downloads.ts` (`downloadText`) — reusable copy/download utilities; `jszip` is a dep, no docx library.

---

## Planning Contract

### Key Technical Decisions

- **KTD1 — Editor: Tiptap + `tiptap-markdown`.** Tiptap (ProseMirror-based, headless, React 19 compatible) with the `tiptap-markdown` extension configured `html: true`. Markdown stays the stored source of truth: load the body string into the editor, serialize back to markdown on save. `html: true` makes constructs the schema doesn't model survive as inline HTML rather than being dropped. Chosen over Lexical because `tiptap-markdown` provides first-class markdown-string parse/serialize (Lexical is JSON-native and would need a bespoke markdown bridge). GFM tables serialize natively via the Table extension.
- **KTD2 — DOCX generated client-side.** Add a client-side generator (`docx` npm package, or an equivalent markdown/HTML→docx path) and build the `.docx` in the browser from the article markdown, downloaded via a Blob. This sidesteps the 4.5MB Vercel API-route body cap and needs no server route. Default Word styling only (no brand fonts).
- **KTD3 — Citation guard blocks the save, at the single write path.** Because provenance is a hard publish gate, the guard blocks (not merely warns) and checks **integrity, not just presence**: it extracts the `Sources:` block from the before/after body and compares the normalized source-URL sets (`normalizeSources`), returning an error and not writing if any source was removed. Marker-presence (`hasSourcesBlock`) alone is insufficient — a lossy round-trip can keep the word `Sources:` while dropping the URLs beneath it. The guard lives **only at the U4 `edit-text` save**, which is the sole write path; the AI rewrite (U6) does not write, so it reaches the guard via the subsequent `edit-text` save, not inside `rewrite-selection`.
- **KTD4 — Edit routes mirror `regenerate-slide`.** Both new routes authenticate with the RLS `createClient()` (`auth.getUser()`), authorize via `resolveWorkspaceActor(client_workspace_id, user.id)` + `workspaceActorErrorResponse`, then read and write `content_outputs.content` with `createServiceClient()`. Edits update the current version in place (`.update({ content })`) — no new version row — and call `onContentEdited(serviceClient, id, user.id)` with the real `user.id` for the separation-of-duties last-editor prong.
- **KTD5 — Copy writes both clipboard flavors.** The Copy action writes a `ClipboardItem` with `text/html` (rendered) and `text/plain` (markdown) so a paste into Docs/Word keeps formatting while plain-text targets still receive markdown.

### High-Level Technical Design

Two routes. `rewrite-selection` (U6) is a stateless, auth-gated transform that returns text to the editor and never writes. `edit-text` (U4) is the sole write path; the citation guard and approval-void gate sit on it, and a post-rewrite save flows through it like any manual save:

```mermaid
flowchart TB
  subgraph U6[rewrite-selection - no write]
    R1[POST selectionText + instruction] --> R2{resolveWorkspaceActor ok?}
    R2 -->|no| R3[403 workspaceActorErrorResponse]
    R2 -->|yes| R4[callOpenRouter, return rewritten text to editor]
  end
  R4 -.editor swaps selection, user reviews.-> A
  A[Editor serializes full body to markdown] --> B[POST edit-text]
  B --> C{resolveWorkspaceActor ok?}
  C -->|no| E1[403 workspaceActorErrorResponse]
  C -->|yes| D{source-URL set reduced?}
  D -->|yes| E2[409 citation-dropped, no write]
  D -->|no| F[update content_outputs.content in place]
  F --> G[onContentEdited serviceClient id user.id]
  G --> H[compliance status edit_void to draft]
```

### Sequencing

U1, U2, U3 are independent of the editor and can land first (fast ENG-32 + ENG-31 wins). U4 (edit route + guard) is the backend spine; U5 (editor UI) depends on U4; U6 (AI rewrite) depends on U5 and reuses U4's guard helper.

### Assumptions

- Tiptap's markdown round-trip preserves the trailing `Sources:` block and GFM tables. U5 verifies this in a spike before the editor is wired to the live save; if it does not hold for citations, the block-level guard (KTD3) still prevents silent loss, and the fallback is to lock the `Sources:` block out of the editable region.
- The `content` write target is the `is_current` row for the output; the manual-edit route resolves the same current-version row the display reads from.

### Open Questions (resolve before / during implementation)

- **Rate-limiting / credit metering on `rewrite-selection`.** Other LLM-spending surfaces in the product meter by credits; this route currently does not. Even with correct authz, a legitimate publisher can issue unbounded Sonnet-4.5 rewrite calls (cost / DoS amplification). Decide whether to add per-user rate limiting and/or credit deduction consistent with other generation surfaces, or accept unmetered rewrites for v1. *Deferred to planning/product — not blocking the other units.*
- **Selection provenance.** `selectionText` is taken from the client body and trusted into the LLM prompt rather than re-derived from the stored content. Exploit surface is low (output returns only to the caller's own editor, no tool-calling), so this is an accepted risk unless the route later gains side effects.

---

## Implementation Units

### U1. Route the ContentDetailPanel text branch through RichText

- **Goal:** Every article display surface renders markdown as rich text; eliminate the plain-`<p>` holdout (R1, R2, R3).
- **Requirements:** R1, R2, R3.
- **Dependencies:** none.
- **Files:** `src/components/workspace/ContentDetailPanel.tsx` (modify text branch ~144-152), `src/components/workspace/ContentDetailPanel.test.tsx` (add).
- **Approach:** Replace the `readableText(...)` → `<p className="whitespace-pre-wrap">` text branch with `<RichText>{body}</RichText>`, resolving the body string from the `content` shapes the way `FinalContentDisplay` does (`content` / `content.body` / `content.content.body`) and also the `full_text` / `conclusion` keys `appendFootnoteToTextContent` may target — extract into a single shared `resolveArticleBody(content)` helper so U4's write targets the identical field (see Assumptions). Audit for any other article-display surface still bypassing `RichText`; leave the chat-bubble regex renderer (`render-markdown.tsx`) untouched (deferred).
- **Patterns to follow:** `src/components/content-display/FormatContentDisplay.tsx:80,96` and `FinalContentDisplay.tsx:496-521` for body resolution + `RichText` usage.
- **Test scenarios:**
  - A body containing `## Heading`, `- bullet`, `**bold**` renders as an `h2`, a list item, and bold — no literal `##`/`**`/`-` in the DOM text.
  - A GFM table in the body renders as a `<table>`.
  - A bare-string `content` and a `{content:{body}}`-shaped `content` both resolve and render.
- **Verification:** Opening a text article in the detail panel shows formatted rich text identical to the main display.

### U2. Formatted Copy action on text articles

- **Goal:** Per-article Copy that pastes with formatting intact, plain-text fallback (R4, R6).
- **Requirements:** R4, R6.
- **Dependencies:** none.
- **Files:** `src/components/content-display/CopyArticleButton.tsx` (add), `src/components/content-display/CopyArticleButton.test.tsx` (add). Reuse `src/components/ui/CopyButton.tsx` pattern.
- **Approach:** Render the article markdown to HTML (reuse the `RichText`/react-markdown output, or render to an HTML string) and write a `ClipboardItem` with `text/html` + `text/plain` (markdown). Fall back to `navigator.clipboard.writeText(markdown)` when `ClipboardItem` is unavailable. Show the "Copied!" affordance **only after the clipboard write promise resolves**; on rejection show a brief "Copy failed" state instead of a false success. Note: some browsers drop user-activation across an `await`, so construct the `ClipboardItem` with a Promise value rather than awaiting HTML generation before the write.
- **Patterns to follow:** `src/components/ui/CopyButton.tsx:10-21`; `src/components/ai-videos/utils.ts:37-38`.
- **Test scenarios:**
  - Copy writes a `ClipboardItem` carrying both `text/html` and `text/plain`; the `text/plain` equals the source markdown.
  - When `ClipboardItem` is undefined, it falls back to `writeText` with the markdown and still shows the copied state.
  - `Covers` R4: HTML flavor contains an `<h2>` for a `## Heading` body.
- **Verification:** Pasting into Google Docs preserves headings/bold; pasting into a plain text field yields markdown.

### U3. Download-as-DOCX (client-side)

- **Goal:** Per-article `.docx` export with native Word structure (R5, R6).
- **Requirements:** R5, R6.
- **Dependencies:** none.
- **Files:** `src/lib/export/docx.ts` (add), `src/lib/export/docx.test.ts` (add), `src/components/content-display/DownloadDocxButton.tsx` (add), `package.json` (add docx dependency).
- **Approach:** Parse the article markdown to a document model and emit a `.docx` Blob in the browser, downloaded via an anchor (mirror `downloadText`'s blob→anchor mechanics with the docx MIME type). Map headings, paragraphs, bold/italic, ordered/unordered lists, links, **and GFM tables** to native Word equivalents (tables render on-screen in U1 and copy via U2, so DOCX must not silently drop them); default styling only. No API route (KTD2). Show a brief generating state (disable the button + spinner while the dep dynamic-imports and the doc builds) and an error affordance if generation/import fails, so a slow or failed export is distinguishable from success.
- **Patterns to follow:** `src/lib/downloads.ts:18-26` for the blob/anchor download; dynamic-import the docx dep like `downloadAsZip` dynamic-imports `jszip` to keep it out of the initial bundle.
- **Test scenarios:**
  - `Covers AE5.` Markdown with an H2, a bullet list, a numbered list, a bold span, a link, and a GFM table produces a docx whose document model contains a heading, list items (both kinds), a bold run, a hyperlink, and a table.
  - An empty/whitespace body produces a valid (empty-bodied) docx without throwing.
  - Filename derives from the article title, sanitized, ending `.docx`.
- **Verification:** Downloaded file opens in Word with heading/list/bold structure preserved.

### U4. Text-body edit API route + citation-drop guard + approval void

- **Goal:** A route that saves an edited markdown body in place, blocks citation loss, and voids approval (R7 backend, R9, R10, R11).
- **Requirements:** R7, R9, R10, R11.
- **Dependencies:** none (backend spine).
- **Files:** `src/app/api/content-feed/[id]/edit-text/route.ts` (add), `src/lib/content/citation-guard.ts` (add — extracts the `Sources:` block and diffs the normalized source-URL set via `sources.ts` `normalizeSources`), `src/app/api/content-feed/[id]/edit-text/route.test.ts` (add), `src/lib/content/citation-guard.test.ts` (add).
- **Approach:** Accept `{ body }` (the serialized markdown). Auth + authz exactly as `regenerate-slide` (RLS client for `auth.getUser()`, `resolveWorkspaceActor` + `workspaceActorErrorResponse`). Load the current-version `content` with the service client and resolve the authoritative body field with the shared `resolveArticleBody` helper (U1) so the guard reads and the write targets the **same** key (`body`/`full_text`/`conclusion`). Run the integrity guard (KTD3): extract the `Sources:` block from prev/next and compare normalized source-URL sets; if any source was removed, return 409 without writing. Otherwise write the new body back into the **same key of the same** `content` shape via `.update({ content })` on the `is_current` row (no new version row), then `onContentEdited(serviceClient, id, user.id)`.
- **Patterns to follow:** `src/app/api/content-feed/[id]/regenerate-slide/route.ts` end-to-end; the non-carousel persister's `.update({ content })` shape.
- **Test scenarios:**
  - `Covers AE4.` Editing an approved article's body persists and moves compliance status to draft via `edit_void`.
  - `Covers AE2.` A body that drops the `Sources:` block returns 409 and does not write.
  - A body that keeps the `Sources:` header but removes one source URL from it returns 409 (integrity, not marker presence).
  - `Covers AE1.` A body that keeps the full source-URL set and edits prose persists successfully.
  - An article whose body lives in `full_text` (not `body`) is read and written back to `full_text`, not orphaned into a new `body` key.
  - A caller failing `resolveWorkspaceActor` gets the `workspaceActorErrorResponse` (403) and no write.
  - Non-owner staff path (service-client read/write) still authorizes via the actor resolver, not RLS rows.
- **Verification:** POSTing an edited body updates `content_outputs.content` in place and re-queues review; a citation-dropping body is rejected.

### U5. WYSIWYG editor UI (Tiptap) wired to save

- **Goal:** In-place formatted editing of a text article, saving via U4 (R7, R8, R9).
- **Requirements:** R7, R8, R9.
- **Dependencies:** U4.
- **Files:** `src/components/content-display/TextArticleEditor.tsx` (add), `src/components/content-display/TextArticleEditor.test.tsx` (add), edit-mode toggle wiring in `src/components/workspace/ContentDetailPanel.tsx`, `package.json` (Tiptap + `tiptap-markdown` deps).
- **Approach:** Configure Tiptap with StarterKit + Table/TableRow/TableHeader/TableCell + Link + the `tiptap-markdown` extension (`html: true`, `bulletListMarker: '-'`). Load the body markdown into the editor; on save, serialize to markdown and POST to `edit-text` (U4). Enumerate the full save-state set: **loading** (disable Save, show a saving indicator, freeze the editor to prevent double-save), **409 citation-block** (inline block message, editor stays open with the user's content), **generic error** (non-409/network/500 — inline retryable message, editor stays open), and **success** (exit to the rendered view). Wire the edit-mode toggle in `ContentDetailPanel` with an explicit **Cancel/exit** control and a **dirty-state guard** that confirms before discarding unsaved edits when exiting, toggling off, or switching articles. **Execution note:** spike the markdown round-trip first — load an article that has a GFM table and a `Sources:` block, serialize back, and assert equality before wiring the live save; if the `Sources:` block cannot round-trip, render it read-only below the editable region (this fallback partitions the document and re-appends on save — larger than a contingency; see Execution profile).
- **Patterns to follow:** KTD1 config; Context7 `tiptap-markdown` table serialization + `Markdown.configure` options.
- **Test scenarios:**
  - Loading a markdown body and serializing it back with no edits yields equivalent markdown (headings, bold, bullets, a GFM table, and the `Sources:` block all preserved).
  - Editing text and saving POSTs the serialized markdown to the edit route; the Save control is disabled while the request is in flight.
  - A save rejected by the citation guard (409) shows the block message and keeps the editor open with the user's content.
  - A generic (non-409) save failure shows a retryable inline error and keeps the editor open with the user's content.
  - A successful save exits edit mode to the rendered view.
  - Exiting/toggling off with unsaved edits prompts a discard confirmation; confirming discards, cancelling keeps editing.
  - The publisher never sees literal `##`/`**` while editing.
- **Verification:** A publisher edits an article visually, saves, and the rendered article reflects the change with tables/citations intact.

### U6. Selection-scoped AI rewrite

- **Goal:** Rewrite only the selected passage from an instruction, in place (R12, R13, R14).
- **Requirements:** R12, R13, R14.
- **Dependencies:** U5 (editor + selection), U4 (guard helper + save semantics).
- **Files:** `src/app/api/content-feed/[id]/rewrite-selection/route.ts` (add), `src/app/api/content-feed/[id]/rewrite-selection/route.test.ts` (add), selection bubble-menu UI in `src/components/content-display/TextArticleEditor.tsx`.
- **Approach:** A Tiptap bubble menu on non-empty selection opens a small instruction input with presets (shorter / expand / punchier). **The route is a stateless, auth-gated transform — it does not write.** It runs the same auth+authz preamble as U4 **before** any model call: RLS `createClient()` for `auth.getUser()`, load the `content_output` by the `[id]` route param to obtain `client_workspace_id`, then `resolveWorkspaceActor(client_workspace_id, user.id)` + `workspaceActorErrorResponse` — this gates both workspace access and LLM spend. It then takes `{ selectionText, instruction }`, calls `callOpenRouter(system, user, { maxTokens, temperature })` with `anthropic/claude-sonnet-4.5` (omit `responseFormat`; use the returned string), null-checks `parseAIResponse`, and returns the rewritten passage. The client replaces the selected range in place; the user reviews the result in the editor (undo available) and the subsequent full-document save flows through U4, which is where the citation guard and approval-void run. Full regenerate remains available (R14).
- **Popover states:** idle/input; **loading** (disable submit, show "Rewriting…", freeze the input); **error** (inline message inside the popover with Retry, selection preserved); **success** (result swapped into the selection). Keyboard access: focus moves into the instruction input on open, Enter submits, Escape dismisses and restores the editor selection; the menu carries appropriate role/aria.
- **Patterns to follow:** `@/lib/ai` `callOpenRouter` (representative call `src/intel/pipeline.ts:841`); auth/authz preamble copied verbatim from U4/`regenerate-slide`.
- **Test scenarios:**
  - `Covers AE3.` Replacing a selected paragraph leaves the surrounding paragraphs structurally unchanged (same text and formatting after identity re-serialization).
  - The rewrite route returns rewritten text for a valid selection + instruction; an empty selection is rejected client-side (no call).
  - A caller failing `resolveWorkspaceActor` gets a 403 and **no `callOpenRouter` call is made** (LLM spend is gated).
  - An OpenRouter wrapped-error response (`data.error`) surfaces as a handled failure in the popover with Retry, and the selection is left unchanged.
  - Keyboard-only: selecting text and opening the menu focuses the input; Enter submits; Escape dismisses and restores the selection.
  - Saving after a rewrite runs the citation guard and voids approval (shared U4 path).
- **Verification:** Selecting a paragraph, instructing "make punchier", and accepting swaps just that paragraph; the rest is untouched; saving re-queues review.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Unit/component tests | `npx vitest run <file>` per new test file | U1–U6 |
| Full test run | `npm run test:run` | all |
| Build | `npm run build` | all (new deps must not break the webpack build / 8GB heap) |
| Round-trip spike | manual: load table + `Sources:` article into the editor, serialize, assert equality | U5 |
| Manual smoke | edit → save → re-render; copy → paste in Docs; download → open in Word | U1, U2, U3, U5, U6 |

---

## Definition of Done

- All text article displays render rich text; the `ContentDetailPanel` plain-`<p>` holdout is gone (R1–R3).
- Copy pastes formatted into Docs/Word with a plain-text fallback; Download-as-DOCX opens in Word with heading/list/bold structure (R4–R6).
- A publisher edits an article in the WYSIWYG editor and saves in place without seeing markdown syntax (R7, R8).
- The editor round-trips GFM tables and the `Sources:` block; a save that drops the `Sources:` block is blocked (R9, R10).
- Manual and AI-selection edits void approval (status → draft via `edit_void`) and update the current version in place, no new version row (R11).
- Selection-scoped AI rewrite changes only the selection and coexists with full regenerate (R12–R14).
- All acceptance examples (AE1–AE5) have passing tests; `npm run test:run` and `npm run build` are green.
