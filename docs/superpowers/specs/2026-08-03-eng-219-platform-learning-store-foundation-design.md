# ENG-219 Platform Learning Store Foundation Design

## Goal

Add the write-only data plane for A47-wide, abstracted craft-quality signals without introducing any read path into workspace generation, prompts, Editorial Guidelines, Master Lens, or ENG-39 workspace learning rules.

## Public API

The sibling capture-hooks ticket imports one stable server-side entry point and its input type:

```ts
export interface PlatformLearningSignalInput {
  signalType: string
  failureSignature: string
  format?: string | null
  reasonCodes?: readonly string[]
  abstractedNote?: string | null
  sourceWorkspaceId?: string | null
  contentOutputId?: string | null
}

export type PlatformLearningWriteResult =
  | { status: 'recorded'; id: string }
  | { status: 'duplicate' }
  | { status: 'disabled' }
  | { status: 'rejected'; reason: string }

export async function recordPlatformLearningSignal(
  input: PlatformLearningSignalInput,
): Promise<PlatformLearningWriteResult>
```

The module is server-only and obtains its own service-role Supabase client. Callers do not pass a database client, which prevents accidentally writing through an authenticated workspace session.

## Sanitization Boundary

The sanitizer accepts `unknown` at runtime even though TypeScript callers receive the narrow input type. It uses a strict allowlist and produces a separate persistence shape with snake-case database fields.

Before selecting allowed fields, it recursively inspects object keys. Keys associated with raw or proprietary client material—raw body/content/copy, House Lens, Master Lens, brand kit, Editorial Guideline, prompt, or source material—cause a rejected result. This fail-closed behavior makes misuse visible instead of silently accepting a partially unsafe event. Other unknown fields are omitted.

Allowed craft fields are normalized and bounded:

- `signalType`: required lowercase snake-case token, maximum 64 characters.
- `failureSignature`: required lowercase snake-case token, maximum 128 characters; this is the stable idempotency key.
- `format`: optional lowercase snake-case token, maximum 64 characters.
- `reasonCodes`: at most 10 unique lowercase snake-case tokens, each at most 64 characters, sorted for deterministic storage.
- `abstractedNote`: optional, trimmed and collapsed to one line, maximum 240 characters.
- Provenance IDs: optional UUIDs only.

Empty or invalid required values, invalid UUID provenance, over-limit notes, and sensitive-field keys are rejected before a database client is created. The sanitizer never copies arbitrary object properties or serializes the source input.

## Storage Schema and Access

`public.platform_learning_signals` contains only:

- `id uuid` primary key
- `signal_type text`
- `failure_signature text` with a unique constraint
- `content_format text null`
- `reason_codes text[]`
- `abstracted_note text null`
- `source_workspace_id uuid null` referencing `client_workspaces`, `ON DELETE SET NULL`
- `content_output_id uuid null` referencing `content_outputs`, `ON DELETE SET NULL`
- `created_at timestamptz`

The migration enables RLS, grants authenticated users only `SELECT`, and applies a staff-only SELECT policy using `public.is_staff(auth.uid())`. It explicitly revokes all privileges from `PUBLIC`, `anon`, and `authenticated` before restoring authenticated SELECT, and grants all table privileges to `service_role`. There are no authenticated write policies and the table is not added to Realtime.

The global unique constraint on normalized `failure_signature` is deliberate: the Phase 1 store records each stable craft failure class once. It does not attempt recurrence counting because the ticket has no stable source-event ID that could distinguish a retry from a genuinely new occurrence.

## Writer Behavior

`PLATFORM_LEARNING_STORE_ENABLED` defaults to enabled and is disabled only when the environment variable is exactly `false`, matching existing repository flag conventions.

The writer checks the flag before sanitization or database access. When enabled, it sanitizes the input and uses one service-role `upsert` with `onConflict: 'failure_signature'` and `ignoreDuplicates: true`, selecting the inserted ID. An inserted row returns `recorded`; an empty result returns `duplicate`. Expected disabled, rejected, and duplicate outcomes do not throw. Unexpected database failures throw so the sibling best-effort hook can log them explicitly without mistaking persistence failure for success.

## Testing

Vitest unit tests cover the observable contracts:

- Normalization, allowlisting, deterministic reason codes, and bounded notes.
- Rejection of raw-content, lens, guideline, brand-kit, prompt, and invalid provenance fields, including nested sensitive keys.
- Disabled writer performs no database access.
- Valid input reaches the service-role upsert as the exact sanitized row.
- Repeated stable signatures resolve as duplicates rather than inserts.
- Sanitizer rejection occurs before database access.
- Database errors remain visible to the caller.

The Supabase client is mocked only at the external database boundary. Sanitizer behavior and writer branching use the real production code.

## Explicit Non-Goals

- No rejection, approval, or edit route wiring.
- No imports from workspace context, prompt builders, guideline builders, or agent generation paths.
- No platform-learning read API or quality consumer.
- No AI abstraction step and no raw workspace event accepted by this module.
- No changes to ENG-39 workspace learning rules.
