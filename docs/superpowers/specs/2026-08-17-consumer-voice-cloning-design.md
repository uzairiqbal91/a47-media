# Consumer Voice Cloning in AI Voice — Design

**Date:** 2026-08-17

**Status:** Approved for implementation planning

**Surface:** `/dashboard/ai-voice`

**Audience:** Every signed-in A47 account

## Summary

Add voice cloning to the consumer-facing AI Voice Studio. Consumers can create a reusable cloned voice from either a live recording or an uploaded audio sample, pay a fixed five-credit creation charge, and use the clone without leaving the studio.

The design reuses the platform's existing `cloned_voices` records, DashScope clone registration, and enterprise Brand Setup linking. It does not create a second kind of clone. Reference recordings move to a dedicated private `voice-clone-samples` bucket because the existing `voice-samples` bucket serves public stock previews and cannot safely hold consumer originals. The consumer studio becomes the primary place to create, preview, select, rename, and delete clones; enterprise Brand Setup continues to link a ready clone to a workspace.

## Product decisions

- Voice cloning is visible to every signed-in account. It is not plan-gated.
- Consumers may clone another person's voice.
- Consent capture and permission confirmation are explicitly excluded from launch.
- Recording and uploading are presented with equal visual weight.
- Creating a clone costs a fixed five credits.
- Generating audio with the finished clone continues to incur the normal Voice Studio generation charge.
- There is no arbitrary per-account clone limit at launch. Each clone has a five-credit cost.
- The selected information architecture is a **My Voices library** above the script, not an inline voice pill or a separate settings tab.
- The selected creation experience is a **guided three-step sheet**, not a dense single-page form.

Consent-free cloning creates an impersonation-abuse risk. That is a recorded product decision rather than an accidental omission. Consent workflows, abuse reporting, sharing controls, and public voice discovery remain possible follow-up work.

## Goals

1. A consumer can discover cloning, create a clone, and use it for a voiceover without visiting Brand Setup or Mission Control.
2. First-time users understand the sample requirements and fixed price before spending credits.
3. Recording and file upload feel equally supported.
4. The library always explains whether a clone is creating, ready, or failed, including the confirmed credit outcome.
5. Existing enterprise workspace linking continues to use the same ready clone records.
6. Stock-voice generation remains unchanged for users who never create a clone.

## Non-goals

- Exposing Mission Control to consumers.
- Moving or removing enterprise Brand Setup voice linking.
- Consent capture, identity verification, or proof-of-permission workflows.
- Voice sharing between accounts or workspaces.
- A public voice marketplace or discovery gallery.
- A separate consumer voice settings page.
- Voice editing, accent controls, emotion controls, or style training.
- Changing the current per-generation Voice Studio pricing model.

## Information architecture

The current AI Voice Studio order becomes:

1. Header and pricing explanation.
2. Model indicator.
3. **My Voices** library.
4. **Stock Voices** selector.
5. Script composer and generation price.
6. Generate button.
7. Voiceover history.

The My Voices header contains a quiet rust `New clone` action. Ready clone cards and the stock-voice control both participate in one selection model: exactly one voice is active for the next generation.

When the account has no clones, My Voices shows a compact empty state: a short value proposition, the 10–60 second sample expectation, and `Create your first voice — 5 credits`. It does not dominate the studio or hide stock voices.

The studio uses the established Editorial product system: cream background, white flat cards, ink text, hairline rules, and rust for the active voice and primary action. No new palette, gradients, or elevated SaaS card treatment is introduced.

## Creation journey

Selecting `New clone` opens a responsive sheet. It appears as a right-side sheet on desktop and a full-height bottom/mobile sheet on narrow screens. Closing the sheet before the final confirmation does not spend credits.

### Step 1: Name

The user enters a human-readable display name such as `Maya` or `News host`. The consumer never sees or enters DashScope's provider-facing `preferred_name` or voice ID. The server derives a safe, collision-resistant provider identifier.

Requirements:

- Non-empty after trimming.
- Maximum 100 characters.
- Duplicate display names are allowed because records have stable internal IDs.

### Step 2: Add a voice sample

Two equal cards are shown:

- **Record** — requests microphone access and records in the browser.
- **Upload** — accepts WAV, MP3, M4A, or WebM.

Both paths lead to the same review state. Guidance says: `Use 10–60 seconds with one clear speaker and little background noise.` The maximum upload size remains 10 MB. The UI shows elapsed time while recording and prevents submission outside the supported duration once duration is known.

Microphone denial is an inline recoverable state. It explains how to retry permission and leaves Upload immediately available. Preview playback has play/pause, duration, replace, and remove controls. Audio playback stops and object URLs are released when the sheet closes or the sample changes.

### Step 3: Review and pay

The final step shows:

- Voice display name.
- Sample filename or recording duration.
- Sample playback.
- Optional transcript input with a plain explanation that it may improve quality.
- `One-time creation charge: 5 credits`.
- Primary action: `Create “{name}” — 5 credits`.

The transcript remains optional. There is no consumer-facing provider ID field and no consent checkbox.

If the account has fewer than five credits, the primary action is disabled and the sheet shows the existing add-credits route. The server remains authoritative and returns insufficient-credit failure if the balance changes between rendering and confirmation.

## Library behavior and states

### Creating

After confirmation, the sheet closes and a `Creating` card appears immediately in My Voices. The user may continue editing the script or select a stock voice. Creating clones cannot be selected for generation.

The card says cloning is usually ready in under a minute. It uses indeterminate progress unless the provider exposes real progress; fake percentages are not shown. The client refreshes the clone list until the row becomes ready or failed. A page reload reconstructs the state from the server.

### Ready

When registration succeeds, the new clone becomes selected automatically unless the user explicitly selected another voice after creation began. The success message is `“{name}” is ready to use`.

A ready card contains:

- Display name.
- Selected or ready status.
- Sample preview.
- Overflow menu with Rename and Delete.

The script and normally priced voiceover generation button use the selected clone exactly as they use a selected stock voice. The five-credit amount applies only to creating the clone; voiceover generation retains the studio's existing word-based price. Voiceover history displays the clone's current display name, with a stable fallback if the clone is later renamed or deleted.

### Failed

A failed card explains the useful cause in plain language, such as unsupported audio, insufficient clean speech, provider failure, or timeout. It offers `Try another sample` with the prior display name retained.

The credit line must be truthful:

- `5 credits returned` only after the refund is confirmed.
- `No credits were charged` for a definite pre-charge failure.
- `We're checking your credit charge; our team has been notified` when the deduction result is indeterminate.

The UI never promises a refund merely because registration failed.

### Rename

Rename changes only the consumer-facing display name. It does not re-register the provider voice or charge credits. The owner can rename only their own clone.

### Delete

Delete uses a confirmation dialog naming the voice and stating that deletion is permanent and does not refund the five-credit creation charge. Successful deletion removes the provider voice, stored reference sample, and database row. If the deleted clone was active, the studio selects the first stock voice. Enterprise Brand Setup must not retain a dangling link to a deleted clone.

## System design

### Reuse

Extend the existing paths rather than creating a parallel clone feature:

- `cloned_voices` remains the canonical clone record.
- `voice-samples` remains the public stock-preview store; new and existing consumer reference recordings use a dedicated private `voice-clone-samples` bucket.
- `/api/voices` and `/api/voices/[id]` remain the clone management API family.
- `registerVoiceClone()` and the existing DashScope clone synthesis path remain the provider integration.
- `VoiceManager`/`VoiceUploader` behavior is reused where appropriate, but the consumer sheet removes provider terminology and adopts the guided flow.
- `WorkspaceClonedVoices` continues to list and link ready records from the same source.
- AI Voice history and private output storage remain the consumer output library.

### Voice selection contract

The studio must send an explicit typed selection rather than overloading a raw provider voice ID:

- Stock selection: model plus stock voice ID.
- Clone selection: clone record ID.

The server resolves a clone record ID to an owned, ready `cloned_voices` row and its provider voice ID. It never trusts a browser-supplied DashScope ID. Stock selections continue through ILMU. Clone selections route through the existing DashScope clone synthesizer. Provider-specific audio output is normalized before it is stored in the existing private AI Voice output library.

### Clone creation and credits

The five-credit price is a server constant and is not accepted from the client.

Creation order:

1. Authenticate the user.
2. Validate display name, file type, file size, and sample duration/metadata where available.
3. Create the `cloned_voices` row with `registering`, the stored five-credit amount, and a stable ID used for idempotency.
4. Deduct five credits server-side using the clone row ID as the deduplication key.
5. Store the reference audio in the private `voice-clone-samples` bucket.
6. Register the voice with DashScope.
7. Persist the provider voice ID and mark the row `ready`.

The clone record needs durable credit outcome fields: `credits_charged` stores the exact amount deducted, `credits_refunded` records a confirmed refund, and a nullable error code distinguishes validation, provider, timeout, and indeterminate-credit failures. Registration failures after a confirmed charge call a new clone-specific refund operation. The existing `refund_voice_credits` operation cannot be reused because its idempotency guard is tied to `ai_voice_generations`; reuse would silently skip the clone refund.

The clone refund operation:

- Is service-role only.
- Atomically flips the clone's refund flag and credits the account in one database transaction.
- Returns a sentinel for an already-refunded clone.
- Uses the stored charge amount, never a recomputed current price.
- Writes an auditable credit transaction with the clone ID in the description and no invalid `runs` foreign key.

If deduction returns an indeterminate error, preserve the clone row and its deduplication key, mark it failed with an uncertain-credit state, and alert operations. Do not automatically refund a charge that may not have occurred. A reconciliation path checks the credit transaction before deciding the outcome.

A stale-registration sweep handles rows left in `registering` by timeouts or interrupted requests. It uses the same idempotent refund path and never acts on ready or already-refunded records.

## Privacy and authorization

- Every clone list, read, rename, delete, selection, and synthesis request is scoped to the authenticated owner.
- The browser supplies a clone record ID; the server re-verifies ownership and `ready` status before synthesis.
- Reference audio is private. Playback uses a short-lived signed URL.
- Provider voice IDs are not displayed in the consumer UI.
- Service credentials and provider errors remain server-side.
- Deletion cleans up the provider voice and storage object without allowing one user to target another user's paths.

## Error handling

- Unsupported or oversized uploads fail before charging.
- Too-short or too-long known-duration samples fail before charging.
- Microphone denial is recoverable without leaving the sheet.
- Insufficient credits is a definite no-charge outcome.
- Storage or provider failure after charging triggers the clone-specific refund.
- A failed refund produces an operations alert and honest user messaging; it is not reported as returned.
- If clone synthesis fails later, normal AI Voice generation refund behavior applies to that generation only. It does not refund the original clone creation charge.
- Deletion failure keeps the card visible and explains that the voice was not deleted.

## Accessibility and responsive behavior

- Record, Upload, playback, Continue, and Create controls meet the existing 44-pixel touch-target rule on mobile.
- The sheet traps focus, has a visible title, supports Escape, and restores focus to `New clone` when closed.
- Recording status and creation status use text plus polite live announcements, not color alone.
- The three-step progress indicator has an accessible text equivalent.
- Mobile keeps Record and Upload as equal-width choices unless the viewport is too narrow, where they stack with equal height and emphasis.
- The My Voices library becomes a single-column list on mobile. It does not force horizontal scrolling around critical actions.

## Verification

### Component and interaction tests

- Empty library and `New clone` entry.
- Step navigation, back behavior, and close without charge.
- Equal Record and Upload paths.
- Microphone permission denied, recording stop, playback cleanup, and replacement.
- File type, size, and duration validation.
- Five-credit confirmation and insufficient-credit state.
- Creating, ready, failed, and uncertain-credit cards.
- Automatic selection without overwriting a later manual selection.
- Rename, delete, active-voice fallback, and sample playback.
- Mobile layout, keyboard navigation, focus restoration, and live status announcements.

### Server and integration tests

- Authentication and per-owner list/mutation/synthesis authorization.
- Provider ID never accepted directly from the consumer request.
- Exact five-credit deduction with clone-row idempotency.
- Definite insufficient-credit behavior.
- Storage failure, provider failure, timeout, and finalize failure after charge.
- Clone-specific refund applies exactly once and uses the stored amount.
- Indeterminate deduction preserves the row and alerts operations without minting credits.
- Stale registration reconciliation.
- Stock generation remains on ILMU; clone generation routes to DashScope.
- Generated output is stored privately and appears in existing history with the correct voice label.
- Enterprise Brand Setup continues to link ready clones and survives rename; deletion clears or safely handles workspace links.

## Success criteria

- A new user can create and select a clone from AI Voice without assistance or exposure to provider terminology.
- The complete happy path stays inside one studio page and one guided sheet.
- The user sees the five-credit creation price before the irreversible action.
- Every failure state communicates the verified credit outcome.
- Consumers who use only stock voices experience no regression.
- Enterprise workspace voice linking continues to use the same canonical ready clone.
