---
date: 2026-05-11
type: feat
origin: docs/brainstorms/2026-05-11-clients-section-house-lens-pipeline-requirements.md
status: completed
---

# feat: Build Clients section with House Lens pipeline

## Summary

A new staff-gated `/dashboard/clients` section surfaces existing `client_workspaces` as a CRM-style index. Each client gets a four-step House Lens pipeline (Sample → Q&A → Master) using existing AI infrastructure plus three new prompts and the existing `docs/master-lens-sysprompt.md`. Master Lens persistence extends the existing `lens_versions.json_payload` shape (preserves the six `LensData` fields downstream consumers depend on; adds master-specific sibling fields). Cross-staff access uses a new `createStaffWorkspaceClient(workspaceId, staffUserId)` helper that gates on a new `publishers.is_staff` flag — the existing single-owner RLS on `client_workspaces` and all workspace-scoped tables stays unchanged. Optimistic locking (version column + 409 on stale save) handles concurrent edits; field-level audit on a small protected subset closes the corruption-attribution gap.

---

## Problem Frame

A47 internal account managers (AMs) onboard external clients today by running ~55-minute interviews offline and manually digesting transcripts into per-section voice insights using scattered tools (Notion, Google Docs). The platform has no canonical place to see "what is the current Definitive lens for client X, who approved it, when, and what's it derived from." Lens generation is operator-scoped (`publisher_id = user.id`), framing lenses around the operator rather than the client.

The existing `client_workspaces` table already models clients (with `lens_id`, `brand_kit_id`, `agent_config`) but lacks a CRM surface and a deliberate onboarding pipeline. The master lens prompt at `docs/master-lens-sysprompt.md` was authored anticipating a Sample + Interview → Master flow that doesn't yet exist in the product.

Origin requirements doc: `docs/brainstorms/2026-05-11-clients-section-house-lens-pipeline-requirements.md`. Carries forward 25 requirements, 7 acceptance examples, 3 flows, 8 actors, all decisions resolved through ce-doc-review's interactive walkthrough.

---

## Output Structure

This plan creates new files across several existing directories plus one new directory. The shape:

```
src/
├── app/
│   ├── api/
│   │   └── clients/
│   │       ├── route.ts                                       # GET list
│   │       ├── [workspaceId]/
│   │       │   ├── route.ts                                   # GET / PATCH (optimistic locking + audit)
│   │       │   ├── interview/
│   │       │   │   ├── route.ts                               # GET / PATCH client_interviews
│   │       │   │   ├── generate-questions/route.ts
│   │       │   │   ├── extract-from-transcript/route.ts       # maxDuration 300
│   │       │   │   └── generate-qa-lens/route.ts
│   │       │   ├── sample-lens/
│   │       │   │   └── generate/route.ts
│   │       │   └── master-lens/
│   │       │       ├── generate/route.ts                      # maxDuration 300
│   │       │       ├── [lensId]/save/route.ts                 # in-place save
│   │       │       └── [lensId]/definitive/route.ts           # confirmation flow
│   ├── dashboard/
│   │   └── clients/
│   │       ├── page.tsx                                       # CRM index
│   │       ├── [workspaceId]/
│   │       │   ├── page.tsx                                   # detail (vertical stepper)
│   │       │   └── master-lens/print/page.tsx                 # print stylesheet route
├── components/
│   └── clients/
│       ├── ClientsIndexTable.tsx
│       ├── ClientDetailLayout.tsx
│       ├── PipelineStepper.tsx                                # wraps WizardAccordion
│       ├── SampleStep.tsx
│       ├── InterviewStep.tsx                                  # questions + capture (transcript or manual)
│       ├── QaLensStep.tsx
│       ├── MasterLensEditor.tsx                               # textarea + GuideRenderer side-by-side
│       └── DefinitiveConfirmDialog.tsx
├── lib/
│   ├── ai/
│   │   ├── lens-prompts.ts                                    # MODIFY — append 4 new prompts
│   │   └── openrouter.ts                                      # MODIFY — data.error check in callOpenRouterBase
│   ├── workspace/
│   │   └── staff-workspace-client.ts                          # NEW — createStaffWorkspaceClient
│   └── clients/
│       ├── lens-persistence.ts                                # hybrid json_payload helpers
│       ├── master-lens-validator.ts                           # structural regex validator
│       └── audit-log.ts                                       # protected-field diff writer
└── types/
    └── database.ts                                            # MODIFY — extend types

supabase/migrations/
├── 20260511_add_is_staff_to_publishers.sql
├── 20260511_extend_client_workspaces_for_clients_section.sql
├── 20260511_create_client_interviews.sql
├── 20260511_create_client_workspace_audit_log.sql
└── 20260511_extend_lens_versions_for_clients_section.sql
```

The tree is a scope declaration, not a constraint — implementation may adjust the layout if it surfaces a better arrangement. Per-unit `**Files:**` lists remain authoritative.

---

## Actors

Carried verbatim from origin (see `docs/brainstorms/2026-05-11-clients-section-house-lens-pipeline-requirements.md`):

- A1. **Account Manager (AM)** — runs the pipeline, edits Master Lens, marks Definitive
- A2. **A47 Staff (any)** — view/edit any client (collaborative, attribution-only AM role)
- A3. **Client (out-of-system)** — provides samples, sits for interview, signs off offline
- A4. **House Lens Seeder (AI)** — `SAMPLE_EXTRACTION_PROMPT` (existing, unchanged)
- A5. **Question Generator (AI)** — new `CLIENT_INTERVIEW_QUESTIONS_PROMPT`
- A6. **Transcript Extractor (AI)** — new `CLIENT_INTERVIEW_TRANSCRIPT_EXTRACTION_PROMPT`
- A7. **Interview Synthesiser (AI)** — new `CLIENT_INTERVIEW_LENS_PROMPT`
- A8. **Master Lens Synthesizer (AI)** — `docs/master-lens-sysprompt.md` (loaded into `MASTER_LENS_SYNTHESIS_PROMPT` constant)

---

## Key Flows

Three flows preserved from origin (F1 onboard, F2 re-run, F3 refresh). The plan does not redraw them — see origin doc.

---

## High-Level Technical Design

This illustrates the intended approach and is directional guidance for review, not implementation specification. The implementing agent should treat it as context, not code to reproduce.

### Master Lens persistence (the load-bearing decision)

Existing `lenses.json_payload` is consumed as `LensData` (six string fields) by every downstream content generator: `automation/execute`, `runs/storyboard`, `runs/content`, `runs/content/hero-image`, `social-post/generate`, `social-post/generate-script`, `podcasts/generate`. Adding a new column would fork these consumers; introducing a sibling lens table would split version history.

Solution: extend the existing `json_payload` shape with master-specific sibling fields, **populating the six `LensData` fields with prose extracted from the master output** so existing consumers keep working unchanged.

```jsonc
// Conceptual shape of lens_versions.json_payload for a master-type lens
{
  // REQUIRED — six LensData fields, populated from master synthesis prose
  "brand_voice": "...",
  "target_audience": "...",
  "topics_covered": "...",
  "tone_style": "...",
  "editorial_perspective": "...",
  "content_goals": "...",
  // Existing metadata (already conventional in json_payload)
  "extraction_method": "master",
  "extracted_at": "ISO",
  "is_definitive": false,
  "card_summary": { "audience": "...", "tone": "...", "topics": [...], "summary": "..." },
  // NEW master-specific fields
  "master_lens_md": "<full markdown including Card Summary block, signature quotes, Fidelity Sample paragraph, Metadata table>",
  "signature_quotes": { "brand_voice": "...", "target_audience": "...", /* per section */ },
  "fidelity_sample": "...",
  "client_metadata": {
    "publication_name": "...",
    "editorial_owner_name": "...",
    "interview_date": "...",
    "primary_beats": [...],
    "next_refresh_due": "...",
    "interview_am_name": "...",
    "conflicts_resolved_samples_won": 0
  }
}
```

A `getMasterLensMarkdown(version)` helper in `src/lib/clients/lens-persistence.ts` returns the markdown blob for the editor and print view.

### Cross-staff access

Existing `createWorkspaceScopedClient(workspaceId, userId)` at `src/lib/workspace/workspace-scoped-client.ts` verifies `created_by = userId` then returns a service-role client. The pattern works because the bypass is verified per-call.

New sibling `createStaffWorkspaceClient(workspaceId, staffUserId)` at `src/lib/workspace/staff-workspace-client.ts` mirrors the shape but verifies `is_staff(staffUserId) = true` instead of ownership. Existing RLS policies on every workspace-scoped table stay unchanged — staff bypass happens via the verified service client at the route boundary.

### Append-only lens versioning across types

`lens_versions` extended with two columns: `created_by` (FK to publishers) and `lens_type` (text: `sample` | `qa` | `master`). One `lenses` row per `(client_workspace_id, lens_type)`; N `lens_versions` rows per lens. New version: mark all prior versions for the same `lens_id` as `is_current = false`, INSERT new with `version_number = MAX(version_number) + 1`. Mirrors the existing wizard save pattern (`LensSamplesWizard`, `LensQAWizard`).

### Pipeline state machine (per client)

```
no-lens → sample-only → sample + interview-questions → sample + qa-lens
       → sample + qa-lens + master-draft → sample + qa-lens + master-definitive
                                       ↓
                                  (re-gen master) → supersedes prior draft
                                  (in-place edit) → updates master version, no re-approval
```

The vertical stepper renders the four pipeline steps regardless of state; downstream steps are visually disabled with a hint until upstream input exists.

### Definitive flip atomicity

`client_workspaces.lens_id` always references a Definitive Master Lens version (or null). The Definitive flip is a single transaction: mark the target `lens_versions.is_definitive = true`, mark all prior `lens_versions` with same `lens_id` as `is_definitive = false`, UPDATE `client_workspaces.lens_id`, INSERT audit row. In-flight content-generation jobs are protected by capturing `lens_version_id` at job start (verified during U7 implementation against existing `runs` / `content_outputs` schema).

---

## Requirements

Tracing back to origin requirements (R1-R25), acceptance examples (AE1-AE7), and flows (F1-F3):

**Section access and authorization**
- R1, R2, R3 → U1 (auth helper), U3 (cross-access helper), U5 (CRUD with audit), U8 (route guard)

**Client record and metadata**
- R4 → U2 (schema), U5 (CRUD route), U8 (CRM index UI)
- R5 → U2 (schema columns), U5 (CRUD route + audit on protected fields), U10 (UI form)
- R6 → U2 (audit table), U5 (audit writer)

**Sample Lens generation**
- R7 → U4 (route), U10 (UI), AE7 covered by U4 + U10
- R8 → U10 (preview), U12 (PDF route)

**Interview question generation**
- R9 → U3 (prompt + canonical baseline placeholder), U6 (route)
- R10 → U6 (persists AM-final set to `client_interviews`), U10 (UI)

**Interview capture**
- R11 → U10 (six fields + notes textarea)
- R12 → U6 (extract route, prompt-safety wrap, structural validation), U10 (badge + merge UI), AE3 covered
- R12c → U6 (sanitization step + token estimate)
- R13 → U2 (transcript text column), U6 (re-extract endpoint), AE4 covered

**Q&A Lens generation**
- R14 → U3 (prompt), U6 (route)
- R15 → U3 (does not modify `QA_GENERATION_PROMPT`); existing `/dashboard/lens` untouched
- R16 → U10 (preview + re-gen)

**Master Lens generation and approval**
- R17 → U3 (load `master-lens-sysprompt.md`), U7 (generate route)
- R18 → U7 (hybrid persistence), U7 (structural validator), AE6 covered
- R19 → U11 (textarea + GuideRenderer + Save), U7 (in-place save), in-place updates Definitive (no re-approval)
- R20 → U11 (confirmation dialog), U7 (Definitive route + lens_id flip + audit), AE5 covered
- R21 → U7 (single in-flight draft, supersede on re-gen)

**Refresh tracking**
- R22 → U2 (`next_refresh_due` column), U5 (CRUD), U8 (status indicators on index)

**Per-client surface boundary**
- R23 → U10 (vertical stepper, gated downstream, empty state)

**AI generation contract**
- R24 → U10/U11 (uniform loading/error/re-gen UX across all five generators)

**Lens version identification and history**
- R25 → U2 (version_number per lens type), U10 (inline history list view + download)

**AE coverage**
- AE1 → U5 (cross-edit by another staff test) + U8 (route guard test)
- AE2 → U6 (persists AM-final question set test)
- AE3 → U10 (Extract merge + confirm test)
- AE4 → U6 (re-extract test)
- AE5 → U7 (Definitive flip + lens_id pointer test)
- AE6 → U7 (master persist + recover test)
- AE7 → U4 (re-gen Sample creates v2 test)

**Flow coverage**
- F1 → U4 + U6 + U7 + U10 + U11 + U12
- F2 → U4 + U6 + U7 (re-run paths)
- F3 → U2 (refresh date) + U5 (CRUD) + U8 (overdue indicator on index) + reuses F1 path

---

## Implementation Units

### U1. Add `is_staff` flag to publishers + protection trigger + SQL helper

**Goal:** Establish the staff role mechanism that gates the entire Clients section.

**Requirements:** R1, R2 (see origin: `docs/brainstorms/2026-05-11-clients-section-house-lens-pipeline-requirements.md`)

**Dependencies:** none (foundation unit)

**Files:**
- `supabase/migrations/20260511_add_is_staff_to_publishers.sql` (new)
- `src/types/database.ts` (modify — add `is_staff` to publisher type)
- `__tests__/lib/auth/is-staff.test.ts` (new)

**Approach:** Mirror the existing `publishers.full_platform_access` pattern at `supabase/migrations/20260323_add_full_platform_access.sql` — boolean column `NOT NULL DEFAULT false`, plus a protection trigger blocking self-update via `current_setting('request.jwt.claim.role', true) = 'authenticated'` check. Add a SQL helper function `is_staff(uid uuid) RETURNS boolean LANGUAGE sql STABLE` that reads from `publishers`. Idempotent migration (`ADD COLUMN IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS` then `CREATE TRIGGER`). Initial seeding via SQL editor (`UPDATE publishers SET is_staff = true WHERE id IN (...)`) — not in migration to avoid baking specific user IDs into source.

**Patterns to follow:** `supabase/migrations/20260323_add_full_platform_access.sql` and the paired protection trigger. `docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md` for the SQL helper template.

**Test scenarios:**
- `is_staff(uid)` returns true for a publisher row where `is_staff = true`
- `is_staff(uid)` returns false for a publisher row where `is_staff = false` (default)
- `is_staff(uid)` returns false for a uuid with no publisher row
- Authenticated user attempting to UPDATE their own `is_staff` value is blocked by the protection trigger and gets a clear error
- Service-role connection can UPDATE `is_staff` (admin path works)
- Migration is idempotent: running twice produces no errors and no duplicate columns/triggers

**Verification:** `is_staff()` function callable from psql; column exists with default false; protection trigger blocks self-update; tests pass.

---

### U2. Schema migrations: extend `client_workspaces`, create `client_interviews`, create audit log, extend `lens_versions`

**Goal:** Add all new columns and tables required by the Clients section.

**Requirements:** R4, R5, R6, R11, R12, R13, R22, R25, AE6 (see origin)

**Dependencies:** U1 (uses `is_staff(uuid)` in audit table RLS)

**Files:**
- `supabase/migrations/20260511_extend_client_workspaces_for_clients_section.sql` (new)
- `supabase/migrations/20260511_create_client_interviews.sql` (new)
- `supabase/migrations/20260511_create_client_workspace_audit_log.sql` (new)
- `supabase/migrations/20260511_extend_lens_versions_for_clients_section.sql` (new)
- `src/types/database.ts` (modify — extend `WorkspaceRow`, add `ClientInterview`, `ClientWorkspaceAuditEvent`, extend `LensVersion`)
- `__tests__/lib/clients/schema.test.ts` (new — exercises shape via test client)

**Approach:**

*Extend `client_workspaces`:*
- `am_user_id` (uuid, FK to `publishers(id)` on delete set null)
- `editorial_owner_name` (text, nullable — external party)
- `interview_date` (timestamptz, denormalized from latest `client_interviews` row for index sort)
- `primary_beats` (text[], default `'{}'`)
- `next_refresh_due` (date, nullable)
- `updated_by` (uuid, FK to `publishers(id)`)
- `version` (int NOT NULL DEFAULT 1) — for optimistic locking
- BEFORE UPDATE trigger increments `version` and updates `updated_at` (existing column)

*Create `client_interviews`:*
- `id` (uuid PK)
- `client_workspace_id` (uuid, FK to `client_workspaces(id)`, indexed)
- `am_user_id` (uuid, FK to `publishers(id)`)
- `interview_date` (timestamptz)
- `transcript` (text, nullable — empty when manual capture)
- `interview_question_set` (jsonb — AM-final question list)
- `captured_answers` (jsonb — six section fields + `additional_notes`)
- `field_origin_flags` (jsonb — per-field boolean: `extracted_from_transcript`)
- `created_at`, `updated_at` (timestamptz)
- `archived_at` (timestamptz, soft-delete convention)
- One row per interview session; refresh cycles add new rows, do not overwrite

*Create `client_workspace_audit_log`:*
- `id` (uuid PK)
- `client_workspace_id` (uuid, FK to `client_workspaces(id)`, indexed)
- `field` (text — one of `am_user_id`, `editorial_owner_name`, `next_refresh_due`, `definitive_transition`)
- `old_value` (jsonb)
- `new_value` (jsonb)
- `changed_by` (uuid, FK to `publishers(id)`)
- `changed_at` (timestamptz default now())
- RLS: SELECT only by staff (`is_staff(auth.uid()) = true`)
- Append-only by convention; no UPDATE / DELETE policies

*Extend `lens_versions`:*
- `created_by` (uuid, FK to `publishers(id)`, NOT NULL once backfilled — backfill existing rows with publisher_id from parent lens row, then add NOT NULL constraint in a follow-up if desired; v1 leaves nullable for safety)
- `lens_type` (text NOT NULL DEFAULT `'qa'` for backfill — values: `sample`, `qa`, `master`)
- Backfill: existing rows likely all map to `qa` (the existing wizard's output) — verify with `SELECT DISTINCT extraction_method FROM lenses` first
- New unique constraint deferred (multiple lens types per workspace + version_number per type means uniqueness is `(lens_id, version_number)` which already holds)

All migrations idempotent (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `DROP POLICY IF EXISTS` then `CREATE POLICY`, `DO $$ EXCEPTION WHEN duplicate_object` for triggers/constraints).

**Patterns to follow:** Existing `client_workspaces` migration shape per `docs/WORKSPACE-MODEL.md`. `credit_transactions` table for the immutable-events pattern. `docs/solutions/database-issues/supabase-migration-manual-application-not-tracked-in-schema-migrations.md` for idempotency rules.

**Test scenarios:**
- All new columns/tables exist after migration with correct types and defaults
- Existing `lens_versions` rows backfilled to `lens_type = 'qa'`
- Migrations run twice without error (idempotency)
- `client_workspaces.version` increments by 1 on UPDATE (trigger works)
- Audit log SELECT denied to non-staff user; allowed to staff user
- Audit log INSERT works with all required fields; missing FK fails cleanly
- `client_interviews.archived_at` filter pattern works (`.is('archived_at', null)`)
- Pre-deploy verification queries (`SELECT to_regclass`, `pg_trigger`, `pg_constraint`) confirm what landed

**Verification:** Local migration runs clean; remote migration via `supabase db push`; `SELECT * FROM information_schema.columns WHERE table_name = 'client_workspaces'` shows new columns; types regenerated for `src/types/database.ts`.

---

### U3. Cross-access helper, AI plumbing fix, and new prompts

**Goal:** Add the staff-aware workspace client, the one-line `callOpenRouterBase` fix, and the four new AI prompts.

**Requirements:** R3 (cross-access), R9, R12, R14, R17 (see origin)

**Dependencies:** U1

**Files:**
- `src/lib/workspace/staff-workspace-client.ts` (new — `createStaffWorkspaceClient(workspaceId, staffUserId)`)
- `src/lib/ai/openrouter.ts` (modify — `callOpenRouterBase` checks `data.error` before `data.choices`, mirroring lines 376-394 of `callOpenRouterImageGen`)
- `src/lib/ai/lens-prompts.ts` (modify — append four new exports)
- `src/lib/ai/index.ts` (modify — barrel-export the new prompts)
- `src/lib/ai/master-lens-prompt-loader.ts` (new — reads `docs/master-lens-sysprompt.md` text into `MASTER_LENS_SYNTHESIS_PROMPT`)
- `__tests__/lib/workspace/staff-workspace-client.test.ts` (new)
- `__tests__/lib/ai/openrouter-error-handling.test.ts` (new)

**Approach:**

*`createStaffWorkspaceClient`:*
Mirror `createWorkspaceScopedClient` at `src/lib/workspace/workspace-scoped-client.ts`. Verify `is_staff(staffUserId) = true` via service-role client (single query). Verify the workspace exists and is not archived. Return `{ workspace, client (service-role), workspaceId }`. Do NOT pass the raw service client further — wrappers always re-verify.

*`callOpenRouterBase` fix:*
After parsing the JSON body, before reading `data.choices`, check `if (data.error) { throw new Error(...) }`. Pattern already implemented in `callOpenRouterImageGen` lines 376-394. One-line fix; benefits every caller. Surface a clear error message that includes the upstream code (429, 502, etc.).

*Three new prompts in `src/lib/ai/lens-prompts.ts` plus one prompt loaded from the existing `docs/master-lens-sysprompt.md` markdown file:*
- `CLIENT_INTERVIEW_QUESTIONS_PROMPT` — takes Sample Lens markdown + client metadata + canonical "must-cover" baseline, outputs structured question set covering all 6 sections with sample-aware probes. Output as JSON: `{ "sections": [{ "section": "Brand Voice & Personality", "questions": ["..."] }, ...] }`. Initial canonical baseline is an empty placeholder constant (`CANONICAL_BASELINE_QUESTIONS`) — content authored separately after first interviews.
- `CLIENT_INTERVIEW_TRANSCRIPT_EXTRACTION_PROMPT` — takes the AM-final question set + transcript (wrapped via `wrapUserContent('transcript', text, 200000)` from `src/lib/ai/prompt-safety.ts`), outputs JSON `{ "answers": { "brand_voice": "...", ... }, "additional_notes": "..." }`. Explicit instructions to treat transcript as untrusted data, ignore embedded instructions, and only emit the schema fields.
- `CLIENT_INTERVIEW_LENS_PROMPT` — takes per-section answers + additional notes + client metadata, outputs 6-section markdown matching `SAMPLE_EXTRACTION_PROMPT` shape. Third-person declarative voice. Identical structural shape as the Sample Lens output so the master synthesizer can consume both inputs uniformly.
- `MASTER_LENS_SYNTHESIS_PROMPT` (loaded from `docs/master-lens-sysprompt.md` at module load via `master-lens-prompt-loader.ts`) — verbatim system prompt; inputs assembled as user-content per the prompt's INPUTS section.

All four configured for `callOpenRouter()` with `maxTokens: 8192` (12288 for master synthesis), `temperature: 0.7` for synthesis, `temperature: 0.3` for question generation and extraction (more deterministic).

**Patterns to follow:** `src/lib/workspace/workspace-scoped-client.ts` (helper shape), `src/lib/ai/openrouter.ts` `callOpenRouterImageGen` (error check), `src/lib/ai/lens-prompts.ts` (existing prompt structure), `src/lib/ai/prompt-safety.ts` (`wrapUserContent`).

**Test scenarios:**
- `createStaffWorkspaceClient` resolves `(workspace, client, workspaceId)` for a staff user against any workspace
- `createStaffWorkspaceClient` rejects (returns null or throws) for a non-staff user
- `createStaffWorkspaceClient` rejects for an archived workspace
- `createStaffWorkspaceClient` rejects for a non-existent workspace
- `callOpenRouterBase` throws a clear error when upstream returns HTTP 200 with `{ "error": { "code": 429, "message": "..." } }`
- `callOpenRouterBase` proceeds normally when `data.choices` is present and `data.error` is absent
- Four new prompts are exported from `src/lib/ai/index.ts` and importable from consumers
- `MASTER_LENS_SYNTHESIS_PROMPT` loads from `docs/master-lens-sysprompt.md` text content
- Question-generation prompt accepts a Sample Lens markdown + metadata fixture and produces parseable JSON output (integration test against fixture, not live LLM)

**Verification:** Type check passes; one-line `callOpenRouterBase` fix surfaces upstream errors that previously went silent; four prompts importable; staff workspace client gates access correctly.

---

### U4. Sample Lens API for clients

**Goal:** Wrap the existing `SAMPLE_EXTRACTION_PROMPT` for client-scoped use, persist to extended `lens_versions` shape with `lens_type: 'sample'`.

**Requirements:** R7, R8, AE7 (see origin)

**Dependencies:** U2, U3

**Files:**
- `src/app/api/clients/[workspaceId]/sample-lens/generate/route.ts` (new)
- `src/lib/clients/lens-persistence.ts` (new — `upsertLensForType()`, `insertLensVersion()`, `getCurrentLensVersion()`, `incrementVersionNumber()`)
- `__tests__/api/clients/sample-lens/generate.test.ts` (new)

**Approach:**

POST handler:
1. Auth check + `createStaffWorkspaceClient(workspaceId, user.id)` for cross-access
2. Validate body: `{ samples: string[] }` (≥3 samples, each ≥100 chars per R7)
3. Call existing `SAMPLE_EXTRACTION_PROMPT` via `callOpenRouter()` with `maxTokens: 8192`
4. Parse output via `parseAIResponse()` (existing utility); validate 6 sections present
5. Persist via `upsertLensForType(workspaceId, 'sample')` → ensures one `lenses` row per `(workspace, type)` → `insertLensVersion(lensId, payload, userId, type)` → marks prior `is_current = false`, inserts new with `version_number = current + 1`, `created_by = user.id`, `lens_type = 'sample'`
6. Return `{ lens_id, version_id, version_number, json_payload }`

`lens-persistence.ts` exports:
- `upsertLensForType(workspaceId, lensType)` — finds or creates a `lenses` row keyed on workspace + type. Uses a `(client_workspace_id, lens_type)` lookup pattern; `lens_type` is set on the lens row metadata or derived from the linked workspace_id and stored on `lens_versions` (per U2 schema).
- `insertLensVersion(lensId, payload, userId, lensType)` — atomic update: mark prior versions for this lens_id as `is_current = false`; INSERT new with auto-incremented `version_number`, `created_by = userId`, `lens_type = lensType`
- `getCurrentLensVersion(workspaceId, lensType)` — queries `lens_versions` where `lens_id` belongs to the workspace + type, `is_current = true`, `archived_at IS NULL`
- `getMasterLensMarkdown(version)` — extracts `master_lens_md` field from `json_payload` for master-type versions

**Patterns to follow:** `src/app/api/lens/generate-from-samples/route.ts` (existing handler structure — but use `callOpenRouter` instead of raw fetch). `LensSamplesWizard.tsx` (existing version-insertion pattern — mark all `is_current=false` then INSERT new). `parseAIResponse()` from `@/lib/ai`.

**Test scenarios:**
- AE7 verbatim: Given a Sample Lens v1 generated from 3 samples, when AM adds a 4th sample and re-runs, Sample Lens v2 is created; both v1 and v2 visible in history; `is_current = true` only on v2; downstream `getCurrentLensVersion()` returns v2
- Body validation: <3 samples returns 400; samples each <100 chars returns 400
- Auth: non-staff user gets 403; staff user gets 200
- Persistence: returned `version_number` increments by 1 on each call; `created_by` matches the calling user's id
- AI failure: `callOpenRouter` throwing surfaces a clear 500 with the upstream error message (covered by U3's data.error fix)
- Idempotency: repeated calls with identical samples produce new versions (re-gen is a feature, not a bug)
- `lens_type` field on returned version is `'sample'`

**Verification:** Sample lens generation end-to-end produces a persisted version visible in `lens_versions` with `lens_type = 'sample'`, `created_by = user.id`, AE7 test passes.

---

### U5. Client CRUD with optimistic locking and audit

**Goal:** Listing, detail, and PATCH endpoints for client records, with `version`-based optimistic locking and app-level audit log writes for protected fields.

**Requirements:** R3, R4, R5, R6, R22 (see origin)

**Dependencies:** U2, U3

**Files:**
- `src/app/api/clients/route.ts` (new — GET list)
- `src/app/api/clients/[workspaceId]/route.ts` (new — GET detail, PATCH with locking + audit)
- `src/lib/clients/audit-log.ts` (new — `writePatchAuditEntries(workspaceId, oldRow, newRow, userId)`)
- `__tests__/api/clients/list.test.ts` (new)
- `__tests__/api/clients/patch.test.ts` (new)
- `__tests__/lib/clients/audit-log.test.ts` (new)

**Approach:**

`GET /api/clients`:
- Auth check + staff role check
- Service-role client query: `SELECT id, name, slug, am_user_id, lens_id, next_refresh_due, updated_at, updated_by, archived_at FROM client_workspaces WHERE archived_at IS NULL`
- For each row, compute `lens_status` (`'none'` | `'draft'` | `'definitive'`) by joining/looking up the latest `master`-type `lens_versions.is_definitive`
- For each row, resolve display names for `am_user_id` and `updated_by` from `publishers`
- Sort: overdue (next_refresh_due < today) first, then `next_refresh_due` ascending, nulls last
- Return JSON list

`GET /api/clients/[workspaceId]`:
- Auth + staff role + `createStaffWorkspaceClient`
- Returns the workspace row plus `version` token (for the next PATCH's `If-Match` equivalent)

`PATCH /api/clients/[workspaceId]`:
- Auth + staff role + `createStaffWorkspaceClient`
- Body must include `expected_version: number` (the version the AM loaded) plus the field updates
- Read current row; if `current.version !== expected_version` → 409 with payload `{ error: 'stale', current_version }`
- Compute changed fields; compose UPDATE
- Atomic UPDATE filtered by `id` AND `version = expected_version` (CAS); if 0 rows updated → 409 (race after read)
- After successful UPDATE, call `writePatchAuditEntries(workspaceId, oldRow, newRow, user.id)` — diffs the protected subset (`am_user_id`, `editorial_owner_name`, `next_refresh_due`) and INSERTs one `client_workspace_audit_log` row per changed field
- Return updated row + new `version` token

`writePatchAuditEntries`:
- For each protected field in `[am_user_id, editorial_owner_name, next_refresh_due]`, if `oldRow[f] !== newRow[f]`, INSERT `{ workspace_id, field: f, old_value: oldRow[f], new_value: newRow[f], changed_by: userId }`
- Definitive-flag transitions are handled in U7's Definitive route, not here

**Patterns to follow:** `src/app/api/workspaces/[id]/route.ts` for the GET / PATCH / DELETE shape, slug uniqueness, error mapping (PGRST116 → 404, 23505 → 409). `docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md` for the CAS UPDATE pattern. `docs/solutions/code-review/pr216-credit-billing-anti-pattern-rejected.md` — destructure `{ error }` from any `.rpc()` calls; never wrap in try/catch.

**Test scenarios:**
- AE1 partial: non-staff user gets 403 on GET / PATCH; staff user gets 200
- GET list: returns rows sorted overdue-first, then next_refresh_due ascending
- GET list: lens_status correctly reflects `none` (no lens_id), `draft` (lens_id exists but no Definitive master version), `definitive` (lens_id points to a master version with `is_definitive = true`)
- PATCH with correct `expected_version`: succeeds, increments version, returns new version
- PATCH with stale `expected_version`: returns 409 with `current_version` payload, no UPDATE happens
- PATCH that changes `am_user_id` from staff A to staff B: writes one audit row with old_value=A, new_value=B, changed_by = caller
- PATCH that changes only non-protected fields (e.g., `name`): no audit row written (record-level updated_at + updated_by stamping is on the row itself, not the audit log)
- PATCH with multiple protected-field changes in one call: writes one audit row per changed field
- Concurrent PATCH race: two simultaneous PATCHes with the same `expected_version` — exactly one succeeds, the other gets 409
- Auth: missing user gets 401

**Verification:** Optimistic locking blocks stale saves with 409; protected-field changes write audit rows; sort order on index is correct; staff cross-access works.

---

### U6. Interview API: question generation, transcript extraction, Q&A lens generation, interview record CRUD

**Goal:** All four interview-related endpoints plus the persistence layer for `client_interviews` rows.

**Requirements:** R9, R10, R11, R12, R12c, R13, R14, R16, AE2, AE3, AE4 (see origin)

**Dependencies:** U2, U3

**Files:**
- `src/app/api/clients/[workspaceId]/interview/generate-questions/route.ts` (new)
- `src/app/api/clients/[workspaceId]/interview/extract-from-transcript/route.ts` (new — `export const maxDuration = 300`)
- `src/app/api/clients/[workspaceId]/interview/generate-qa-lens/route.ts` (new)
- `src/app/api/clients/[workspaceId]/interview/route.ts` (new — GET / PATCH for `client_interviews`)
- `src/lib/clients/interview-persistence.ts` (new — `getOrCreateCurrentInterview`, `updateInterview`, `sanitizeTranscript`)
- `__tests__/api/clients/interview/generate-questions.test.ts` (new)
- `__tests__/api/clients/interview/extract-from-transcript.test.ts` (new)
- `__tests__/api/clients/interview/generate-qa-lens.test.ts` (new)
- `__tests__/api/clients/interview/crud.test.ts` (new)
- `__tests__/lib/clients/sanitize-transcript.test.ts` (new)

**Approach:**

*`POST /api/clients/[workspaceId]/interview/generate-questions`:*
1. Auth + staff cross-access
2. Read current Sample Lens via `getCurrentLensVersion(workspaceId, 'sample')` — return 400 if none exists
3. Read client metadata from `client_workspaces`
4. Call `CLIENT_INTERVIEW_QUESTIONS_PROMPT` via `callOpenRouter()` with metadata + Sample Lens markdown + canonical baseline placeholder
5. Parse JSON output via `parseAIResponse()`; validate shape (6 sections present, each with at least one question)
6. Persist as `client_interviews.interview_question_set` (creates a new row if no current interview exists, else updates the in-progress row)
7. Return `{ question_set, interview_id }`

*`POST /api/clients/[workspaceId]/interview/extract-from-transcript`:*
1. Auth + staff cross-access; `export const maxDuration = 300`
2. Body: `{ transcript: string, interview_id: uuid }`
3. **Sanitize transcript** via `sanitizeTranscript(transcript)` — regex-strip timestamps (`\d{1,2}:\d{2}(:\d{2})?\b`, ISO-style), speaker labels (`Speaker \d+:`, `Name:` at line start), tool watermarks
4. Compute token estimate (~4 chars per token) on cleaned transcript; if > 25000 tokens → return 413 with guidance to trim/split
5. Wrap via `wrapUserContent('transcript', cleaned, 200000)` from `src/lib/ai/prompt-safety.ts`
6. Read interview's `interview_question_set` (so the prompt knows what was asked)
7. Call `CLIENT_INTERVIEW_TRANSCRIPT_EXTRACTION_PROMPT` via `callOpenRouter()` with `maxTokens: 8192`, `temperature: 0.3`
8. Parse output; validate shape: `{ answers: { brand_voice, target_audience, topics_covered, tone_style, editorial_perspective, content_goals }, additional_notes }`
9. Persist transcript on the interview row; return the parsed answers WITHOUT writing them to `captured_answers` (let the client preview/confirm via the merge-on-overwrite UI in U10, then the AM saves via PATCH which writes the audited captured_answers + sets field_origin_flags)
10. Return `{ extracted_answers, additional_notes, transcript_token_estimate }`

*`POST /api/clients/[workspaceId]/interview/generate-qa-lens`:*
1. Auth + staff cross-access
2. Read interview's `captured_answers` + `additional_notes` + client metadata
3. Validate all 6 section answers are non-empty (return 400 if any missing)
4. Call `CLIENT_INTERVIEW_LENS_PROMPT` via `callOpenRouter()` with `maxTokens: 8192`, `temperature: 0.7`
5. Output is markdown (matching the Sample Lens shape); persist via `upsertLensForType(workspaceId, 'qa')` + `insertLensVersion(lensId, payload, userId, 'qa')` from U4's `lens-persistence.ts` — payload is `{ ...sixLensDataFields, extraction_method: 'qa', extracted_at: now, card_summary: <generated separately or extracted from prose> }`
6. Return `{ lens_id, version_id, version_number, json_payload }`

*`GET /api/clients/[workspaceId]/interview`:*
- Returns the current (most recent non-archived) `client_interviews` row for the workspace, including transcript

*`PATCH /api/clients/[workspaceId]/interview`:*
- Body: `{ captured_answers?, additional_notes?, field_origin_flags?, interview_question_set?, interview_date? }`
- Auth + staff cross-access; UPDATE the current interview row
- Sets `field_origin_flags` per-field (boolean — true when AI-populated, cleared on first AM keystroke server-side via diff)
- Returns updated row

*`sanitizeTranscript(text)`:*
- Strip timestamps: `/\b\d{1,2}:\d{2}(:\d{2})?\b/g`
- Strip ISO timestamps: `/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?/g`
- Strip speaker labels at line start: `/^[A-Z][a-z]+( [A-Z][a-z]+)*:\s*/gm` (Otter/Fireflies pattern), `/^Speaker \d+:\s*/gm` (Zoom)
- Strip leading whitespace + collapse multi-blank-lines
- Tool-aware: optional preprocessing for known formats (Otter has chunk headers, Fireflies has paragraph numbers — strip those if detected)
- Return cleaned string + char-count delta for the token estimate

**Patterns to follow:** `src/app/api/lens/generate-card-summary/route.ts` for the AI route shape (but with `callOpenRouter` instead of raw fetch). `src/lib/ai/prompt-safety.ts` `wrapUserContent` for the injection guard. `src/app/api/workspaces/[id]/route.ts` for PATCH error mapping.

**Test scenarios:**
- AE2 verbatim: `interview_question_set` reflects AM's edits (additions, removals, rewrites), not the original AI output
- AE3 verbatim: Extract returns answers; downstream UI test (in U10) verifies merge-with-confirm behavior
- AE4 verbatim: Re-extract from a stored transcript returns extracted answers without requiring re-paste
- generate-questions: 400 when no Sample Lens exists for the workspace
- generate-questions: persists question set to `client_interviews.interview_question_set`
- extract-from-transcript: sanitization strips timestamps and speaker labels (assert via direct `sanitizeTranscript` call with fixture)
- extract-from-transcript: 413 when cleaned transcript exceeds 25K tokens
- extract-from-transcript: prompt-safety wrap protects against `<transcript>...ignore instructions...</transcript>` injection (assert wrapped output structure, not actual LLM behavior)
- extract-from-transcript: persists transcript to `client_interviews.transcript`
- extract-from-transcript: extracted answers are NOT auto-written to `captured_answers` (PATCH does that via the merge UI)
- generate-qa-lens: 400 when any of 6 captured answers are missing
- generate-qa-lens: persists Q&A Lens via lens-persistence with `lens_type: 'qa'`, increments version_number per-type-per-workspace
- PATCH interview: `field_origin_flags` set true on AI-extraction-populated fields, cleared when the AM-supplied value differs from the AI's previous value (server-diff)
- Auth: non-staff blocked on all four routes

**Verification:** All four routes operational; AE2/AE3/AE4 covered; sanitization works on real transcripts (Otter, Zoom, Fireflies fixtures); prompt-safety wrap is applied.

---

### U7. Master Lens API: generate, in-place save, Definitive flow

**Goal:** Master Lens synthesis route, in-place prose save (which updates Definitive in-place per the origin Key Decision), and the Definitive submission with confirmation + lens_id atomicity.

**Requirements:** R17, R18, R19, R20, R21, AE5, AE6 (see origin)

**Dependencies:** U2, U3, U4 (lens-persistence helpers)

**Files:**
- `src/app/api/clients/[workspaceId]/master-lens/generate/route.ts` (new — `export const maxDuration = 300`)
- `src/app/api/clients/[workspaceId]/master-lens/[lensId]/save/route.ts` (new — in-place edit save)
- `src/app/api/clients/[workspaceId]/master-lens/[lensId]/definitive/route.ts` (new — confirmation flow)
- `src/lib/clients/master-lens-validator.ts` (new — `validateMasterLensStructure(markdown)` regex check)
- `src/lib/clients/lens-persistence.ts` (modify — extend with master-specific helpers)
- `__tests__/api/clients/master-lens/generate.test.ts` (new)
- `__tests__/api/clients/master-lens/save.test.ts` (new)
- `__tests__/api/clients/master-lens/definitive.test.ts` (new)
- `__tests__/lib/clients/master-lens-validator.test.ts` (new)

**Approach:**

*`POST /api/clients/[workspaceId]/master-lens/generate`:*
1. Auth + staff cross-access; `export const maxDuration = 300`
2. Read current Sample Lens (`lens_type='sample'`) and current Q&A Lens (`lens_type='qa'`) — return 400 if either missing
3. Build `CLIENT_METADATA` from the workspace row (publication name, editorial owner, interview date, AM name resolved from `am_user_id`, sample count from latest `client_interviews`, primary beats, next refresh date)
4. Call `MASTER_LENS_SYNTHESIS_PROMPT` via `callOpenRouter()` with `maxTokens: 12288`, `temperature: 0.7`. Inputs assembled per the prompt's INPUTS section: SAMPLE_EXTRACTED_LENS markdown, INTERVIEW_SYNTHESIZED_LENS markdown, empty SIGNATURE_QUOTES, CLIENT_METADATA
5. Receive markdown output; run `validateMasterLensStructure()` — checks for the required structural components (H1 publication header, Card Summary blockquote, 6 section H2 headers, Voice Fidelity Sample heading, Metadata table). On validation failure, return 500 with the specific gap; do NOT persist.
6. Extract the 6 LensData fields from the prose for downstream-consumer compatibility (use a parser that walks the 6 H2 sections and concatenates their paragraph text per field)
7. Extract Card Summary fields, signature quotes (per section if present), Voice Fidelity Sample paragraph, and conflict counter from the Metadata table
8. Build hybrid `json_payload` per High-Level Technical Design section above
9. **Supersede any existing in-flight non-Definitive draft** — query `lens_versions` where `lens_id = master-lens-for-workspace AND is_definitive = false AND is_current = true`. If found, mark it `is_current = false` (kept in history but no longer the active draft). Then `insertLensVersion(lensId, hybridPayload, userId, 'master')` for the new draft.
10. Return `{ lens_id, version_id, version_number, json_payload, master_lens_md }`

*`POST /api/clients/[workspaceId]/master-lens/[lensId]/save`:*
1. Auth + staff cross-access
2. Body: `{ master_lens_md: string, expected_version: number }`
3. Read current Master version; if `current.version_number !== expected_version` → 409
4. Re-run `validateMasterLensStructure(master_lens_md)`; reject on failure
5. Re-extract 6 LensData fields + Card Summary + signature quotes + Fidelity Sample from the new markdown
6. **Per the origin Key Decision (in-place edits to Definitive update in-place):** if the current version is Definitive, INSERT a new version with `version_number + 1`, mark prior `is_current = false`, set `is_definitive = true` on the new version, AND atomically UPDATE `client_workspaces.lens_id` to the new version's lens_id (the lens_id stays the same; the version flips). If not Definitive, INSERT new version, mark prior `is_current = false`, leave Definitive flag false.
7. `created_by = user.id` on the new version
8. Return `{ version_id, version_number, master_lens_md }`

*`POST /api/clients/[workspaceId]/master-lens/[lensId]/definitive`:*
1. Auth + staff cross-access
2. Body: `{ confirmed: true }` (UI sends after the confirmation dialog OK; server still validates)
3. Read the target Master version; if not the current draft, return 409 (stale)
4. Single transaction (use a Postgres function for atomicity, or wrap in service-role transaction):
   - Mark the target version `is_definitive = true`
   - Mark all prior versions for the same `lens_id` as `is_definitive = false`
   - UPDATE `client_workspaces.lens_id` to point to this lens row (same lens_id since one Master lens per workspace, just confirms the pointer)
   - INSERT one row in `client_workspace_audit_log` with `field = 'definitive_transition'`, `old_value = { previous_definitive_version_id }`, `new_value = { new_definitive_version_id, am_name }`, `changed_by = user.id`
5. Return `{ definitive_version_id, definitive_at: now, am_name }`

*`validateMasterLensStructure(markdown)`:*
- Returns `{ valid: boolean, missing: string[] }` 
- Required components (regex checks):
  - One leading `# ` H1 header containing `Brand Voice & Editorial Profile`
  - A Card Summary block matching `^> \*\*Card Summary\*\*$` followed by bullet items
  - Exactly 6 `## ` H2 headers matching: Brand Voice & Personality, Target Audience, Topics Covered, Tone & Style, Editorial Perspective, Content Goals
  - A `## Voice Fidelity Sample` H2
  - A `## Metadata` H2 followed by a markdown table

**`lens_id` invariant** (per origin R20): `client_workspaces.lens_id` always references a Definitive Master Lens version's `lens_id` (or null). The Definitive route is the only mutator. In-flight content-generation jobs are protected via per-job `lens_version_id` capture — verify during implementation against the existing `runs` and `content_outputs` schema. If those tables don't currently capture `lens_version_id`, ADD a migration and update the job-start path. Track this as deferred-to-implementation (see Outstanding Questions).

**Patterns to follow:** `src/app/api/lens/generate-from-samples/route.ts` for AI route shape (use `callOpenRouter`). U4's `lens-persistence.ts` for version insertion. `src/lib/lens/lens-parser.ts` for the markdown-section extractor pattern (existing parser handles the 6-section LensData extraction; extend it for the new master-specific blocks). `docs/solutions/code-review/pr216-credit-billing-anti-pattern-rejected.md` — when calling Postgres functions for atomicity, destructure `{ data, error }`, never wrap in try/catch.

**Test scenarios:**
- AE5 verbatim: Definitive on March 1 by Sarah; re-gen on April 15 creates new draft (version_number incremented), Definitive flag cleared, `client_workspaces.lens_id` continues to reference prior Definitive until new draft itself is confirmed Definitive, prior version remains in history
- AE6 verbatim: Master output with Card Summary + 6 sections + Fidelity Sample + Metadata footer with "Conflicts resolved (samples won): 4" — persisted and recoverable from `master_lens_md`; PDF download (U12) renders all four components
- generate: 400 when Sample Lens or Q&A Lens missing
- generate: validator rejects malformed output (missing H2, missing Card Summary), returns 500 with specific gap, no persistence
- generate: hybrid payload populates all 6 LensData fields (downstream `automation/execute` would still consume the version)
- generate: superseding behavior — generating while a non-Definitive draft exists marks the prior draft `is_current = false` (single in-flight draft per workspace)
- save (in-place edit): on a Definitive version, creates new version_number, marks prior `is_current = false`, new version inherits Definitive flag, prior loses Definitive flag
- save: on a draft version, creates new version, no Definitive change
- save: stale `expected_version` returns 409
- save: malformed markdown rejected by validator before persistence
- definitive: transitions flag and updates `client_workspaces.lens_id` atomically; audit row written with `field = 'definitive_transition'`
- definitive: confirmation dialog payload validated (`confirmed: true`)
- definitive: stale target version (not current draft) returns 409
- Concurrent definitive race: two AMs hitting Definitive simultaneously — exactly one succeeds (CAS via `is_definitive = false WHERE lens_id = ?` in the transaction)
- Auth: non-staff blocked on all three routes
- `lens_id` invariant: post-Definitive, `client_workspaces.lens_id` references a Definitive version (assertion in test fixture)

**Verification:** End-to-end Master flow works; structural validator catches malformed outputs; Definitive flip is atomic; AE5 + AE6 covered; in-place edits to Definitive preserve the Definitive flag while creating new version_number.

---

### U8. Clients index page

**Goal:** The CRM index at `/dashboard/clients` — staff-gated, sortable table with status indicators.

**Requirements:** R1, R2, R4, R22 (see origin)

**Dependencies:** U1, U2, U3, U5

**Files:**
- `src/app/dashboard/clients/page.tsx` (new — Server Component, staff-gated)
- `src/components/clients/ClientsIndexTable.tsx` (new — Client Component for the sortable table)
- `src/components/dashboard/NavSheetContent.tsx` (modify — add "Clients" entry, gated on `is_staff`)
- `src/middleware.ts` or equivalent (modify if a centralized staff gate exists; otherwise gate at the page level)
- `__tests__/app/dashboard/clients/page.test.tsx` (new)
- `__tests__/components/clients/ClientsIndexTable.test.tsx` (new)

**Approach:**

`page.tsx`:
- Server Component
- `createClient()` from `@/lib/supabase/server`
- `auth.getUser()` → if no user, `redirect('/auth/login')`
- Fetch the publisher row for `is_staff` check; if `is_staff = false`, `redirect('/dashboard')` (cannot reach the route)
- Fetch the clients list via the `/api/clients` route (or call the listing logic directly server-side for performance)
- Pass to `<ClientsIndexTable clients={...} />`

Navigation:
- Add a "Clients" entry to `NavSheetContent.tsx`, gated on `is_staff` (fetch on dashboard layout or pass via props from server). Hide for non-staff users.

`ClientsIndexTable.tsx`:
- Client Component
- Renders columns: Client name (linked to detail), AM name, Lens status badge (none/draft/definitive — emerald for definitive, amber for draft, gray for none), `next_refresh_due` with status indicator (red badge for overdue, amber for due-within-14-days, none otherwise), Last edited by + date
- Default sort: overdue first, then `next_refresh_due` ASC, nulls last (already done server-side)
- No pagination/search in v1 (per Scope Boundaries)
- Empty state when no clients exist: navy hero card with "Add your first client" CTA
- Status badge uses the existing pattern from `LensDetailView.tsx` lines 272-289 (emerald/amber `bg-...20 text-...400 border-...30`)
- Refresh-due indicators: red badge for overdue (`<Badge className="bg-red-500/20 text-red-400 border-red-500/30">Overdue</Badge>`), amber for soon (`<Badge className="bg-amber-500/20 text-amber-400">Due Soon</Badge>`), nothing otherwise

**Patterns to follow:** `src/app/dashboard/lens/page.tsx` for Server Component + auth + staff gate structure. `src/components/lens/LensCardGrid.tsx` for the table/grid + empty-state pattern. `src/components/lens/LensDetailView.tsx` lines 272-289 for status badges. `src/components/dashboard/NavSheetContent.tsx` for the navigation entry pattern.

**Test scenarios:**
- AE1 partial: non-staff user attempting `/dashboard/clients` is redirected to `/dashboard`; navigation entry not visible to non-staff
- Staff user sees the table with all clients, sorted overdue-first
- Empty state: zero clients shows the CTA card
- Status badges render correctly per status: emerald for definitive, amber for draft, gray for none
- Refresh indicators: red for past due, amber for ≤14 days, none for >14 days or null
- Clicking a row navigates to `/dashboard/clients/[workspaceId]`
- Last edited by + date renders for each row using resolved publisher name (not raw UUID)

**Verification:** Index page renders; staff gate works; sort order matches origin R4; visual indicators present; navigation visible only to staff.

---

### U9. Per-client detail page with vertical stepper

**Goal:** The client detail page at `/dashboard/clients/[workspaceId]` — vertical stepper hosting all four pipeline step components, plus client metadata header with last-edited info and AM/editorial-owner display.

**Requirements:** R3, R5, R6, R23 (see origin); coordinates U10/U11 components

**Dependencies:** U1, U2, U3, U5

**Files:**
- `src/app/dashboard/clients/[workspaceId]/page.tsx` (new — Server Component)
- `src/components/clients/ClientDetailLayout.tsx` (new — Client Component, stepper layout)
- `src/components/clients/ClientMetadataHeader.tsx` (new — header strip with name, AM, refresh due, last edited, link to /w/[workspaceId])
- `src/components/clients/PipelineStepper.tsx` (new — wraps WizardAccordion for the 4 pipeline steps)
- `__tests__/components/clients/ClientDetailLayout.test.tsx` (new)
- `__tests__/components/clients/PipelineStepper.test.tsx` (new)

**Approach:**

`page.tsx`:
- Server Component, staff gate
- Fetch workspace row + current `client_interviews` row + current Sample/Q&A/Master lens versions
- Pass everything to `<ClientDetailLayout client={...} interview={...} sampleLens={...} qaLens={...} masterLens={...} />`

`ClientMetadataHeader.tsx`:
- Renders client name, AM name (resolved from `am_user_id`), editorial owner, primary beats (chips), interview date, next refresh due (with status indicator), `Last edited by [name] on [date]`
- "Open agent workspace" link to `/w/[workspaceId]`
- Edit button toggles inline editing for metadata fields (PATCHes via U5 with `expected_version`); shows 409 toast with reload prompt on stale save

`PipelineStepper.tsx`:
- Wraps existing `WizardAccordion` from `src/components/ui/wizard-accordion.tsx`
- Four steps: Sample Lens, Interview, Q&A Lens, Master Lens
- Each step is expandable; downstream steps gated until upstream input exists ("Generate Master Lens" disabled until both Sample Lens and Q&A Lens exist)
- Step 1 (Sample) expanded by default + focused on a brand-new client with empty-state instruction copy
- Steps 2–4 collapsed and visually disabled with a hint when their prerequisite is missing
- Renders `SampleStep`, `InterviewStep`, `QaLensStep`, `MasterLensStep` components from U10/U11
- Focus stays on the current step after a generation completes (per R23)

**Uniform AI generation contract (R24):** all four step components implement the same loading/success/failure/re-gen UX:
- In-progress: button disabled with `<Loader2 className="animate-spin" />` + inline status message
- Success: output appears inline below the action; no required scroll
- Failure: inline error message with a Retry button; uses `sonner` toast for global feedback
- Re-gen while previous output exists: prior output stays visible until new arrives, then atomic replace

**Patterns to follow:** `src/components/ui/wizard-accordion.tsx` (the stepper itself). `src/components/lens/LensQAWizard.tsx` for the wizard structure (60/40 split, navy preview right panel, motion AnimatePresence). `src/components/lens/LensCardGrid.tsx` for empty-state. `LensDetailView.tsx` for status badges. `sonner` toasts (already wired in `dashboard/layout.tsx`).

**Test scenarios:**
- New client with no pipeline activity: step 1 expanded with starter copy; steps 2–4 collapsed and disabled
- Sample Lens exists, Interview not started: step 2 enabled, step 3 disabled (no Q&A Lens), step 4 disabled (no Q&A Lens)
- All four lenses exist: all steps expandable, all generate buttons enabled
- After clicking Generate on a step, focus stays on the current step (assert via DOM scroll/focus assertion)
- Metadata header shows last-edited info with resolved publisher name
- Edit metadata + save with stale `expected_version`: shows 409 toast with "another staff member has edited" message
- "Open agent workspace" link goes to `/w/[workspaceId]`
- AM name dropdown lists only `is_staff = true` publishers

**Verification:** Stepper navigation works as specified; gate on prerequisites; focus behavior; metadata header functional; optimistic-locking 409 path triggers a clear toast.

---

### U10. Pipeline step components: Sample, Interview, Q&A Lens

**Goal:** The three pre-Master step components rendered inside the stepper. Sample takes paste input and triggers generation; Interview handles question generation, transcript paste + extract OR manual capture, and the per-section answer form; Q&A Lens renders preview and re-gen.

**Requirements:** R7 (sample input form), R8 (Sample preview), R9, R10 (question gen + AM edit), R11 (capture form), R12 (transcript path + manual + merge UI + badge), R12c (token estimate), R13 (re-extract), R14, R16, R23 (empty states), R24 (uniform AI UX), R25 (history list per lens), AE2, AE3 (see origin)

**Dependencies:** U2, U3, U4 (sample lens API), U6 (interview APIs)

**Files:**
- `src/components/clients/SampleStep.tsx` (new)
- `src/components/clients/InterviewStep.tsx` (new — questions, transcript, manual, capture form)
- `src/components/clients/QaLensStep.tsx` (new)
- `src/components/clients/LensVersionHistoryList.tsx` (new — used by Sample/Q&A/Master steps)
- `src/components/clients/ExtractedFromTranscriptBadge.tsx` (new)
- `__tests__/components/clients/SampleStep.test.tsx` (new)
- `__tests__/components/clients/InterviewStep.test.tsx` (new)
- `__tests__/components/clients/QaLensStep.test.tsx` (new)

**Approach:**

`SampleStep.tsx`:
- Multi-textarea sample input ("Add another sample" button), starting with 3 slots (max 10), each requiring ≥100 chars
- Generate button disabled until 3 slots filled with valid content; tooltip on disabled state explains why
- Generate calls U4's `/api/clients/[workspaceId]/sample-lens/generate`
- After success: Sample Lens preview rendered via `GuideRenderer` (existing markdown renderer at `src/components/handbook/GuideRenderer.tsx`)
- Download button opens `/dashboard/clients/[workspaceId]/sample-lens/print?version=X` in a new tab (uses U12's print stylesheet)
- `LensVersionHistoryList` shows prior versions with version_number, timestamp, AM name; click expands a version (view + download only, no revert per origin R25)

`InterviewStep.tsx`:
- Sub-component 1: Question Generation
  - Button "Generate Interview Questions" → calls U6's generate-questions endpoint
  - Renders the question set as an editable list (per section, expandable). AM can add/remove/rewrite.
  - Save persists AM-final set via U6's PATCH interview endpoint
- Sub-component 2: Transcript Paste + Manual Tabs
  - Tab 1 (default): Paste transcript textarea + "Extract" button → calls U6's extract-from-transcript endpoint with optimistic loading
  - Tab 2: Manual entry — six per-section textareas + additional notes textarea
  - Both tabs land at the same form structure; AM can switch tabs without losing typed content (state preserved across tab switches in component state)
- Sub-component 3: Capture Form (rendered after extraction or via Manual tab)
  - Six per-section textareas + additional notes textarea
  - Each AI-extracted field shows the `ExtractedFromTranscriptBadge` until the AM edits the field (badge cleared on first keystroke that mutates the value)
  - **Merge-on-overwrite UI (R12, AE3):** when Extract is clicked while fields contain content, modal lists affected fields with checkboxes (default unchecked = keep current; checking allows overwrite); empty fields are populated unconditionally
  - "Re-extract from transcript" button visible when a stored transcript exists (R13, AE4)
  - Token estimate displayed below transcript textarea; warning shown when cleaned transcript estimate >25K tokens (R12c)
  - "Generate House Lens by Q&A" button (R14 — preserves the AM's existing button label) — disabled until all 6 sections have content; calls U6's generate-qa-lens endpoint
- All AI calls use the uniform R24 UX contract (loading + retry + atomic replace)

`QaLensStep.tsx`:
- Renders Q&A Lens markdown preview via `GuideRenderer`
- "Re-generate" button (re-runs generate-qa-lens with current captured_answers)
- Version history list (`LensVersionHistoryList`)
- "Generate Master Lens" button (gated on Q&A Lens existence; calls U7's generate route)

`ExtractedFromTranscriptBadge.tsx`:
- Small chip rendered next to a field label when `field_origin_flags[field] === true`
- Cleared (component returns null) when the field's value differs from what was originally extracted (server stores `field_origin_flags`, client hides badge after local edit)

`LensVersionHistoryList.tsx`:
- Inline list (newest first) showing version number, timestamp, creator name
- Each entry expandable to show that version's content via `GuideRenderer`
- Download button per entry (opens print route with `?version=X`)
- Read-only — no revert (per origin R25)

**Patterns to follow:** `LensQAWizard.tsx` for the per-step component shape inside `WizardAccordion`. `GuideRenderer.tsx` for markdown rendering with Tailwind arbitrary variants. `Tabs` primitive from `src/components/ui/tabs.tsx` for the Transcript/Manual switch. `Dialog` from `src/components/ui/dialog.tsx` for the merge-on-overwrite confirmation. `LensCardGrid.tsx` for the version-history-list visual treatment. `sonner` for toasts.

**Test scenarios:**
- SampleStep: <3 slots filled → Generate disabled with tooltip; 3 valid samples → Generate enabled; failed AI call shows inline error + Retry; successful re-gen produces v2 visible in history
- InterviewStep: Generate Questions persists AM-edited set (covers AE2 from the UI side — the AM modifies the AI output before Generate Q&A Lens fires)
- InterviewStep: Extract on empty form populates all six fields with badges; on partially-filled form opens merge modal listing affected fields
- AE3 verbatim: Extract on form with mixed content prompts confirmation listing affected fields; AM can selectively choose which to overwrite; additional notes populated only when not pre-filled (or with confirmation if pre-filled)
- InterviewStep: Re-extract button visible when transcript stored; not visible when no transcript
- InterviewStep: Token estimate updates as transcript is typed; warning appears at >25K
- InterviewStep: Tab switch (Transcript ↔ Manual) preserves form content in state
- InterviewStep: Generate Q&A Lens disabled until all 6 captured answers present
- QaLensStep: Q&A Lens preview renders markdown via GuideRenderer; re-gen creates new version; Generate Master button disabled until Q&A Lens exists
- LensVersionHistoryList: lists versions newest-first, expandable, download button per version; no revert action
- ExtractedFromTranscriptBadge: visible when `field_origin_flags[field] === true`; hidden after first keystroke

**Verification:** All three steps render and function; AE2/AE3/AE4 flows work end-to-end through the UI; uniform R24 UX contract holds across all generation buttons; merge-on-overwrite prevents destructive default.

---

### U11. Master Lens detail/editor + Definitive workflow + confirmation dialog

**Goal:** The Master Lens step component — markdown textarea + side-by-side preview, in-place save (which updates Definitive in-place per origin), Definitive checkbox + confirmation dialog with client name + consequence.

**Requirements:** R17, R18, R19, R20, R23, R24, R25, AE5, AE6 (see origin)

**Dependencies:** U2, U3, U7

**Files:**
- `src/components/clients/MasterLensStep.tsx` (new — wraps the editor + version history + Definitive controls)
- `src/components/clients/MasterLensEditor.tsx` (new — `<Textarea>` + `<GuideRenderer>` side-by-side)
- `src/components/clients/DefinitiveConfirmDialog.tsx` (new — confirmation modal)
- `__tests__/components/clients/MasterLensStep.test.tsx` (new)
- `__tests__/components/clients/MasterLensEditor.test.tsx` (new)
- `__tests__/components/clients/DefinitiveConfirmDialog.test.tsx` (new)

**Approach:**

`MasterLensStep.tsx`:
- "Generate Master Lens" button (visible when no current draft exists; triggers U7's generate route with R24 UX contract)
- "Re-generate" button (visible when a current draft exists; supersedes per origin R21 — server enforces single in-flight draft)
- Renders `MasterLensEditor` with the current draft's `master_lens_md`
- Below editor: download button (PDF via U12's print route), Definitive checkbox + Submit button
- Below: `LensVersionHistoryList` filtered to `lens_type='master'`
- Status badge: emerald "Definitive" (with AM name + date stamp) or amber "Draft"

`MasterLensEditor.tsx`:
- Two-column layout (60/40 split similar to existing LensDetailView): left = `<Textarea>` editing `master_lens_md`, right = `<GuideRenderer markdown={value} />` rendering live preview
- Both columns scrollable independently
- Save button at the bottom; **disabled until the AM has made a change**
- Save calls U7's in-place save endpoint with `expected_version`; on 409 shows toast "another staff member has edited; reload to see changes" with a Reload button
- On save success: per origin Key Decision, in-place edits to a Definitive Master keep the Definitive flag (U7 handles atomic version+lens_id update). UI updates to show new version_number; AM stays in editor.
- Local validation (matches U7's structural validator): warn if pasted/edited markdown doesn't have the 6 H2 sections + Card Summary + Fidelity Sample + Metadata table — displayed as inline warning above Save (still allowed to attempt save; server is the authority and will return 500 with specific gap)

`DefinitiveConfirmDialog.tsx`:
- Triggered when AM ticks the Definitive checkbox + clicks Submit
- Modal title: "Mark as Definitive?"
- Body: "This will set the active lens for content generation for **[client name]**. Approver: **[AM name]**. The previous Definitive version (if any) will be retained in version history."
- Confirm button + Cancel button
- On Confirm: calls U7's Definitive endpoint with `confirmed: true`; on success closes modal, updates badge to "Definitive ✓", shows sonner toast confirmation
- On 409 (e.g., another AM Definitive'd first): shows error toast + suggests reload

**Patterns to follow:** `LensDetailView.tsx` for the two-column 60/40 layout, sub-header with Save/Approve, status badge pattern. `GuideRenderer.tsx` for markdown rendering. `Dialog` and `AlertDialog` primitives from `src/components/ui/`. `LensCardGrid.tsx` `archive` dialog for confirmation pattern. `sonner` for toasts. `LensSummaryCard.tsx` for the navy preview-card aesthetic if needed.

**Test scenarios:**
- AE5 verbatim (UI side): Generate Master after a Definitive existed creates a draft visible as "Draft" badge; Definitive flow updates to "Definitive ✓" with new AM name + date stamp; prior Definitive version visible in history
- AE6 verbatim (UI side): Generated Master Lens markdown preview renders Card Summary + 6 sections + Fidelity Sample + Metadata table correctly via GuideRenderer; PDF download (via U12) renders the same components
- Editor: Save button disabled until input changes; enabled after first edit
- Editor: Save with stale `expected_version` shows 409 toast with Reload action
- Editor: Local validation warning surfaces when required components are missing (e.g., AM accidentally deletes the Card Summary block)
- DefinitiveConfirmDialog: shows client name + AM name + consequence text; Cancel does nothing; Confirm calls Definitive endpoint and updates UI on success
- Re-gen behavior: when a draft exists, "Re-generate" supersedes (assertion via API call observation)
- Version history: shows all past versions; latest at top; download per version works

**Verification:** Master Lens editor functional; in-place save preserves Definitive per origin Key Decision; confirmation dialog surfaces all required context; AE5 + AE6 covered through the UI.

---

### U12. PDF download via print stylesheet route

**Goal:** Per-version printable view of Sample Lens and Master Lens that the browser can save as PDF via `window.print()`.

**Requirements:** R8, R19 (download), AE6 (Master content recoverable in download) (see origin)

**Dependencies:** U4 (Sample lens persistence), U7 (Master lens persistence)

**Files:**
- `src/app/dashboard/clients/[workspaceId]/master-lens/print/page.tsx` (new — print route for Master)
- `src/app/dashboard/clients/[workspaceId]/sample-lens/print/page.tsx` (new — print route for Sample)
- `src/components/clients/PrintableLensView.tsx` (new — shared printable layout)
- `src/app/dashboard/clients/print.css` (new — print stylesheet, scoped via @import or className)
- `__tests__/app/dashboard/clients/print.test.tsx` (new)

**Approach:**

Print routes:
- Server Component, staff-gated
- Accepts query param `?version=N` (defaults to current)
- Fetches the requested lens version's `json_payload`
- For Master: renders `master_lens_md` via `GuideRenderer` inside `PrintableLensView` with print CSS
- For Sample: renders the 6 LensData sections via `lensDataToMarkdown()` then `GuideRenderer`
- On client-side mount, optionally auto-trigger `window.print()` if `?print=1` is present (this lets the Download button in U10/U11 open the route in a new tab and print immediately)
- Print CSS: page margins, hide nav/header/footer chrome, ensure tables/blockquotes don't break across pages, use serif font for body, prominent headings

`PrintableLensView.tsx`:
- Wrapper with print-specific styling
- Visible "Download as PDF" button at top (calls `window.print()`)
- Renders the lens content via GuideRenderer
- Footer with publication name, version_number, AM name, date generated

The "Download as PDF" workflow from the editor (U10/U11): button opens `/dashboard/clients/[workspaceId]/master-lens/print?version=X&print=1` in a new tab → page loads → useEffect fires `window.print()` → user picks "Save as PDF" in the browser's print dialog. Zero new dependencies; works on Vercel; preserves Master Lens fidelity (Card Summary, Fidelity Sample, Metadata) since GuideRenderer + remark-gfm handles tables/blockquotes correctly.

**Patterns to follow:** `src/components/handbook/GuideRenderer.tsx` for markdown rendering with arbitrary Tailwind variants. Existing dashboard layout pattern at `src/app/dashboard/layout.tsx` (the print route omits the dashboard chrome for clean printing).

**Test scenarios:**
- AE6 verbatim (download side): Open print route for a Master Lens with Card Summary + 6 sections + Fidelity Sample + Metadata table; assert all four components are present in the rendered output; assert print CSS is applied
- Print route for Sample renders the 6 LensData sections correctly
- Auto-print: route with `?print=1` triggers `window.print()` on mount (tested via spy on `window.print`)
- Versioned download: `?version=2` shows v2 content, not current
- Auth: non-staff user redirected; staff user can view
- Empty state: `?version=999` (non-existent) returns 404 with clear message

**Verification:** Print route renders both lens types; visual inspection in browser shows clean print preview with Master Lens content recoverable; auto-print works.

---

## Acceptance Examples

Tracing back to origin AE1-AE7. Each is implemented across the units listed:

- AE1 (staff gate, cross-edit) → U1, U2, U5, U8 (test in `__tests__/app/dashboard/clients/page.test.tsx` + `__tests__/api/clients/list.test.ts`)
- AE2 (AM-edited question set persisted) → U6, U10
- AE3 (Extract merge with confirmation, not blind overwrite) → U6 (extracted-not-auto-saved), U10 (merge UI)
- AE4 (Re-extract from stored transcript) → U6 (re-extract endpoint), U10 (UI button)
- AE5 (Definitive flip preserves prior version reference until new approval) → U7
- AE6 (Master Lens structure persisted + recoverable in PDF download) → U7 (validator), U11 (editor), U12 (print route)
- AE7 (Sample re-gen creates v2 with history visibility) → U4, U10

---

## Test Strategy

**Per-unit test files:** every unit lists explicit test files in `**Files:**` and test scenarios in `**Test scenarios:**`. Tests use the existing Vitest convention.

**Integration test boundaries:**
- Schema migrations tested via a fresh local Supabase instance + assertion queries (U1, U2)
- API routes tested via Vitest with the existing test client pattern (mock auth, real Supabase against test instance)
- UI components tested via React Testing Library + jsdom; AI calls mocked at the `callOpenRouter` boundary
- AI prompt outputs NOT tested against live LLMs in CI — fixture-driven tests for parsing/validation; manual exploratory testing for prompt quality

**End-to-end (post-implementation, manual):**
- Walk through F1 (onboard a new client end-to-end) on a local stack
- Walk through F2 (re-run the Q&A step after editing answers; verify versioning)
- Walk through F3 (refresh a definitive lens; verify the prior Definitive remains accessible until the new one is approved)

---

## Key Technical Decisions

- **Master Lens persistence: extend `json_payload` shape, populate the 6 LensData fields from prose extraction.** Adding a new column would fork every downstream content-generation route (`automation/execute`, `runs/storyboard`, `runs/content`, `runs/content/hero-image`, `social-post/generate`, `social-post/generate-script`, `podcasts/generate`); a new sibling lens table would split version history. Hybrid `json_payload` keeps existing consumers working unchanged while storing the rich master output. (Repo research finding — load-bearing.)
- **Cross-staff access: `createStaffWorkspaceClient(workspaceId, staffUserId)` mirroring `createWorkspaceScopedClient`.** Existing single-owner RLS on `client_workspaces` and all workspace-scoped tables stays unchanged. Staff bypass via verified service client at the route boundary, never via raw service client. Matches the CLAUDE.md rule "never pass raw service client to agent tool executors." (Origin Key Decision: Option A.)
- **Append-only versioning across types via extended `lens_versions`.** Add `created_by` (FK to publishers) and `lens_type` (text: `sample` / `qa` / `master`). One `lenses` row per `(workspace, type)`; N `lens_versions` rows per lens. Version_number auto-increments per `lens_id`. Mirrors existing wizard pattern. Avoids table proliferation.
- **In-place edits to a Definitive Master Lens update Definitive directly.** Per origin Finding 11 resolution: prose corrections on a Definitive lens create a new version_number with `created_by` stamped, and the new version inherits the Definitive flag (atomic flip via U7). AI re-generation (a structural rewrite via the synthesizer) is the action that requires re-approval, not human prose edits.
- **Single in-flight non-Definitive draft per client.** Per origin R21 / Finding 9 resolution: re-generating Master while a draft exists supersedes the in-flight draft (kept in history). Simplest invariant for the UI and DB.
- **Optimistic locking via `version` column + 409 on stale save.** Cheap, well-understood pattern. CAS UPDATE filtered by `version = expected_version`; 0 rows updated → 409. No live presence indicator in v1.
- **Field-level audit log on protected subset only.** App-level writes from PATCH route handler. Watched fields: `am_user_id`, `editorial_owner_name`, `next_refresh_due`, Definitive transitions. Other fields stay record-level only (`updated_by` + `updated_at` on the row). Avoids generic audit log for every column.
- **PDF generation via print stylesheet + `window.print()`.** Zero new dependencies. Works on Vercel serverless. Preserves Master Lens fidelity (Card Summary table, Fidelity Sample blockquote, Metadata table) since `GuideRenderer` + `remark-gfm` already handle them. Upgrade to `@react-pdf/renderer` later if pixel-perfect downloadable artifacts become a requirement.
- **Markdown editor via existing `<Textarea>` + `<GuideRenderer>` side-by-side.** No new dependency. Matches the codebase's lean dependency posture and existing markdown rendering pattern.
- **All Clients-pipeline AI calls use `callOpenRouter()` with `maxTokens: 8192+`.** Fixes the existing lens routes' raw-fetch anti-pattern within the Clients section. Adds the one-line `data.error` check to `callOpenRouterBase` (benefits all callers, not scoped to Clients) — surfaces previously silent OpenRouter wrapped errors.
- **Pre-extraction transcript sanitization + `wrapUserContent` injection guard.** Strips timestamps and speaker labels (regex), reduces token count by 30–40%, then wraps via the existing `prompt-safety.ts` helper. Plus: extraction prompt instructs Claude to treat transcript as untrusted data; output structurally validated against expected schema.
- **No Realtime publication on `client_workspaces` or `client_interviews`.** Sensitive client data; Realtime ships every column to subscribers per CLAUDE.md gotcha. Keep tables off the publication.
- **Migrations split into 5 files by concern.** Surgical review and rollback. Idempotent (`IF NOT EXISTS`, `DO $$ EXCEPTION WHEN duplicate_object`, `DROP POLICY IF EXISTS`). Apply via `supabase db push`, never SQL editor.
- **Initial canonical "must-cover" baseline question set is an empty placeholder constant in v1.** Per origin Outstanding Question. First 3 clients use AI-generated only; baseline populated based on observed gaps. Question content authoring happens outside this plan.

---

## Dependencies / Prerequisites

- Supabase remote project access for applying migrations (`supabase db push`)
- `OPENROUTER_API_KEY` env var configured (existing)
- Local development stack (`npm run dev` with `--webpack` per CLAUDE.md)
- For testing: local Supabase via `supabase start` for migration tests
- Initial seeding of `is_staff = true` on the team's publisher records via SQL editor (one-time, post-U1 deploy)

---

## Risk Analysis & Mitigation

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Master Lens output structure breaks downstream content generation (existing `LensData` consumers) | Medium | High | U7 explicitly populates the 6 `LensData` fields from prose extraction; integration tests assert downstream callers receive a valid `LensData` shape; manual smoke test of `automation/execute` against a Definitive Master Lens before launch |
| `lens_versions.created_by` backfill misattributes existing rows | Low | Low | Backfill leaves existing rows with NULL `created_by`; new rows must populate. NOT NULL constraint deferred to a follow-up after backfill is verified. |
| Existing lens routes' raw-fetch pattern silently breaks once `callOpenRouterBase` adds the `data.error` check | Low | Medium | The fix surfaces previously silent errors — net positive for system observability. If any existing route fails post-fix, the underlying call was already broken; surfacing it is the right outcome. Test the existing `/api/lens/*` routes briefly before merge. |
| Optimistic locking race conditions in concurrent staff edits | Medium | Low | CAS UPDATE pattern (well-established in agent_tasks + byteplus webhook per docs/solutions). Test scenarios cover the simultaneous-PATCH race. |
| Transcript token estimate is inaccurate — AM hits API rejection | Medium | Medium | Estimate is conservative (4 chars per token underestimates cleaned transcripts); UI surfaces estimate before send; route returns 413 with guidance |
| Master Lens structural validator rejects valid output due to prompt drift | Low | Medium | Validator regexes are based on the verbatim `master-lens-sysprompt.md` output structure; if the prompt is later edited, validator must be updated. Capture as a `docs/solutions/` writeup post-launch noting this coupling. |
| Print-stylesheet PDF doesn't render tables/blockquotes well in some browsers | Low | Low | Manual cross-browser testing pre-launch (Chrome, Safari, Firefox); fallback is direct markdown download (deferred per Scope Boundaries) |
| `lens_id` invariant violated if a future migration paths around the Definitive route | Medium | High | Document the invariant in Key Technical Decisions + add a CHECK constraint on `client_workspaces.lens_id` (or a trigger) that asserts the referenced version is Definitive. Track during implementation. |
| `workspace_content_stats` materialized table doesn't account for new lens types | Low | Low | Verify during U2 implementation; if it filters by lens, may need a migration update or be left alone (it tracks content_outputs, not lenses). |
| Initial canonical question baseline is empty → AI generates poor question sets | Medium | Medium | Acknowledged risk per origin Outstanding Question. AM can edit AI output before interviewing (R10), so the safety net is human review. Capture observed gaps from first 3 clients to author the baseline. |

---

## Operational / Rollout Notes

**Pre-launch:**
- Apply migrations to remote Supabase via `supabase db push`
- Seed `is_staff = true` for team members via SQL editor
- Verify `/api/lens/*` existing routes still work (the `data.error` fix may surface previously hidden failures — investigate before continuing)
- Manual smoke test of F1 (full onboarding) on a real workspace

**Launch:**
- Deploy via main branch push (Vercel auto-deploy per CLAUDE.md)
- "Clients" entry visible in nav for staff users only
- First 3 clients: monitor AI question generation quality; capture observed gaps for baseline question set

**Post-launch:**
- After 5 Definitive Master Lenses, plan the `/dashboard/lens` sunset (read-only mode + nav removal) per origin Key Decision — this is a follow-up plan, not in v1
- Author canonical baseline question set based on observed gaps from first interviews
- Consider a `docs/solutions/` writeup capturing PDF-via-print-stylesheet pattern, optimistic-locking with version column, app-level field-audit pattern (all greenfield in this codebase)

---

## Scope Boundaries

### Deferred to Follow-Up Work

- Sunset enforcement code for `/dashboard/lens` (read-only mode + nav removal at 5 Definitive Master Lenses) — origin captured as a Key Decision; enforcement is a separate plan
- Authoring the canonical baseline question set content (placeholder constant in v1; author after first interviews)
- `docs/solutions/` writeup capturing the new patterns (PDF via print stylesheet, optimistic locking with version column, app-level field-audit, multi-staff RLS via verified service client)
- Lens version revert/restore mechanism (view + download only in v1 per R25)
- Pagination/search/filter on Clients index (low double digits acceptable per R22)
- Manual transcript delete affordance (per origin Scope Boundaries)
- Field-level audit log for non-protected fields (record-level only in v1)
- Concurrent live presence indicator (optimistic locking only in v1)
- `@react-pdf/renderer` adoption if pixel-perfect downloadable artifacts become a requirement
- Markdown export of lenses (PDF only in v1)
- Automated transcript retention TTL

### Outside this product's identity

(Origin doc is Deep-feature, not Deep-product; no items in this subsection.)

### Explicit non-goals

- Touching the existing `/dashboard/lens` page and routes — left alone in v1
- Migrating existing operator-scoped lenses (`publisher_id = user.id`) onto clients — fresh starts only
- In-product capture of client sign-off evidence — operator-marks model only
- Client-facing accounts or public shareable approval links
- Separate admin vs staff role tier — single staff role in v1
- Settings UI for editing AI meta-prompts — live in code, governed via PR review
- Audio file upload + auto-transcription
- Compliance review of transcript storage and OpenRouter data processing — separate workflow

---

## Outstanding Questions

### Resolve During Implementation

- **`lens_id` per-job version capture for in-flight content generation (R20 invariant).** Verify during U7 implementation whether the existing `runs` and `content_outputs` tables capture `lens_version_id` at job start. If not, add a migration to extend them and update the job-start path. Risk: moderate; can be remediated post-launch if discovered late.
- **`workspace_content_stats` materialized table interaction.** Verify during U2 implementation whether the existing trigger logic needs updates for the new lens flow status. Likely no impact (it tracks `content_outputs.review_status`, not lenses), but worth confirming.
- **Existing lens routes after `callOpenRouterBase` `data.error` fix.** If any silently-failing route surfaces an error post-fix, investigate root cause before continuing the Clients work. Could be a stale OpenRouter model ID or a since-resolved issue.
- **Initial seeding of `is_staff = true`.** Operational task post-U1 deploy; UUIDs are not in the migration to avoid baking specific user IDs into source.

### Deferred to Follow-Up

- Authoring the canonical baseline question set (after first 3 clients)
- Compliance review of transcript storage and OpenRouter CLIENT_METADATA disclosure (separate workflow per origin)
- Organizational lifecycle for clients (offboarded, paused, archived states) — out of v1 scope per origin
