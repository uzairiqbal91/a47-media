# Audio Studio and Seed Audio Sound Scene Design

**Date:** September 15, 2026  
**Status:** Approved; implementation plan complete

**Product:** A47 consumer generation platform (`/dashboard/**`)

## Summary

Rename the consumer AI Voice studio to **Audio Studio** and add a **Sound Scene** mode powered by BytePlus Seed Audio 1.0. Audio Studio presents one light-mode dropdown switcher with two items:

- **Sound Scene** turns one direct natural-language brief into a finished mixed audio track containing speech, ambience, and sound effects.
- **Voiceover** preserves the current text-to-speech and voice-cloning experience.

Sound Scene supports text with reusable audio references or one reference image. It produces one finished mix, saves it to the existing consumer Media Library experience, and charges one credit per started 30 seconds of requested duration.

Sound Scene is the default mode when a user opens Audio Studio from consumer navigation or visits the canonical route without an explicit mode.

The user experience is unified, but Voiceover and Sound Scene remain separate generation and billing domains behind the interface.

## Goals

1. Let a non-expert create a complete sound scene from one natural-language brief.
2. Let users reuse their voices, uploads, voiceovers, and earlier sound scenes through inline `@` references.
3. Support image-guided sound creation without mixing image and audio references in one request.
4. Keep pricing predictable before generation and preserve A47's media billing guarantees.
5. Reuse the current audio result, history, download, private storage, and Media Library patterns.

## Non-goals for the first release

- AI prompt rewriting or a separate “AI Director” step
- Multiple automatic takes
- Synchronized transcript display
- Stems or multitrack editing
- A visual audio timeline
- Video references
- Continuation beyond Seed Audio's 120-second single-generation limit
- A general-purpose music generator
- Arbitrary external reference URLs supplied by users

## Product surface

### Navigation and routing

- Rename the consumer **Voice** creation destination to **Audio**.
- Make `/dashboard/ai-audio` the canonical Audio Studio route.
- Make Sound Scene the default when `/dashboard/ai-audio` is opened without an explicit mode.
- Store an explicitly selected mode in the URL so Voiceover and Sound Scene can be linked directly.
- Redirect existing `/dashboard/ai-voice` links to Audio Studio with Voiceover selected.
- Preserve existing Voiceover drafts and behavior when moving the current feature into the shared studio shell.

### Shared Audio Studio shell

The existing two-column studio layout remains:

- The left card contains the active creation form.
- The right card contains creations for the selected mode, sorted using the current controls.

Replace the current “Create voiceover” card title with a full-width, light A47 dropdown. It shows the active mode's icon, name, and chevron. Its two launch items are Sound Scene and Voiceover, with Sound Scene selected by default for new Audio Studio visits. This control may gain more audio modes later, but the first release must not expose empty or speculative modes.

Switching modes changes the form and right-side creation history without navigating away from Audio Studio. Each mode keeps its own unsent draft for the current browser session.

## Sound Scene experience

### Source modes

Sound Scene has two mutually exclusive source modes:

1. **Describe a scene** accepts one direct prompt and up to three audio references.
2. **Sound an image** accepts one image and no audio references.

Switching source modes preserves separate drafts. It must not silently delete an entered prompt, selected reference, or image.

### Direct prompt

The user's brief is the Seed Audio prompt. There is no rewriting or intermediate review step. The prompt supports up to 3,000 characters.

Typing `@` opens a contextual reference picker. Selecting a result inserts an atomic, human-readable chip such as `@Andre`. Editing around a chip must not corrupt its underlying asset identity.

Typing `/` offers **Insert timing** as the only launch command. The client displays readable timing notation. The server converts it into the exact Seed Audio timing syntax verified by provider contract tests.

The public BytePlus API documents timing control but not the playground's precise timestamp grammar. Shipping `/` timing is therefore gated on a real BytePlus smoke test that captures an accepted request and confirms the output follows the requested dialogue timing. The implementation must keep the provider syntax inside the Seed Audio adapter rather than treating it as a UI contract.

### Reference picker

The `@` menu searches all compatible, user-owned audio sources and groups them as:

- **My Voices:** stock voices with samples and cloned voices with retained authorized reference recordings
- **Uploads:** user-uploaded recordings and sound effects
- **Previous Creations:** completed Voiceover and Sound Scene results

The UI displays the limit as zero to three references used. The server resolves every selected source by stable internal ID, rechecks ownership, and creates the ordered provider reference list. User-visible names are converted deterministically to `@Audio1`, `@Audio2`, and `@Audio3` immediately before the provider call.

Provider-specific voice IDs are never passed between providers. For an ILMU or DashScope voice, A47 supplies its authorized sample audio to Seed Audio. A source without an accessible, compatible sample is omitted from the picker.

Seed Audio limits each audio reference to 30 seconds and 10 MB. Selecting a longer owned asset opens a small clip selector. The user chooses a start point and up to 30 seconds; A47 sends only that excerpt and leaves the source unchanged. Supported launch formats are WAV, MP3, PCM, and Ogg Opus, matching the provider. Client checks are advisory; server checks are authoritative.

### Image-guided mode

Image mode accepts one owned or newly uploaded JPEG, PNG, or WebP image up to 10 MB. It never accepts audio references in the same request.

BytePlus currently documents the image-mode text prompt as text to be synthesized rather than an independent sound-direction prompt. The launch implementation must label this field according to verified behavior, and image mode may ship only after provider smoke tests confirm:

- how speech-free image soundscapes are requested;
- how spoken dialogue or narration is represented; and
- whether target-duration prompting behaves consistently.

If speech-free image soundscapes cannot be produced reliably through the public API, the launch UI must clearly describe image mode as image-guided audio with spoken text rather than promise unsupported behavior.

### Duration, settings, and generation

The user chooses a target duration from 5 through 120 seconds. The interface offers convenient presets at 15, 30, 60, 90, and 120 seconds while allowing a supported custom value.

Seed Audio's public API exposes a 120-second output maximum but no separate hard duration field. A47 expresses the target through the provider prompt syntax validated in the launch smoke tests. The selected target drives A47 pricing even if the returned mix differs slightly.

Advanced settings remain collapsed by default and expose only provider-backed controls:

- Speech speed
- Loudness
- Pitch

The primary action reads **Generate sound scene · N credits**. Submitting creates one generation. It does not create alternative takes automatically.

## Result and Media Library experience

A completed Sound Scene uses the current audio result pattern:

- one finished audio player;
- download;
- deletion;
- creation timestamp and status; and
- automatic appearance in the shared Media Library.

The launch output format is MP3 at a provider-supported sample rate appropriate for consumer playback. A47 stores the file in private object storage and gives the browser only expiring signed playback URLs. BytePlus's two-hour temporary response URL is never the durable user asset.

Enable Seed Audio's implicit metadata watermark with A47 as the producer. Do not enable the audible rhythm watermark at the end of the track.

Deleting a result removes its durable output through the same safe ownership and storage checks used by the current AI Voice feature. Deleting a result does not delete separately owned sources that were referenced to create it.

## Architecture

### Boundary decision

Use one Audio Studio interface with two isolated generation engines.

Voiceover continues to use the existing AI Voice model registry, character-based price calculation, synthesis adapters, generation records, and refund path. Sound Scene receives a dedicated provider adapter, generation table, background job handler, and refund path.

Do not add Seed Audio as another current Voiceover model. Its reference rules, duration billing, image mode, long-running behavior, and mixed-scene output are materially different.

Do not build a generic all-purpose audio job framework in this release. Share stable presentation and storage utilities where they already fit, but keep the new domain explicit until another concrete audio product proves a wider abstraction is needed.

### Main components

1. **Audio Studio shell** owns mode selection, URL state, responsive layout, and draft isolation.
2. **Sound Scene composer** owns source mode, prompt chips, duration, advanced settings, and client validation.
3. **Audio reference picker and clip selector** expose only compatible owned assets and produce stable source IDs plus clip boundaries.
4. **Sound Scene API and job handler** authenticate the user, validate ownership, reserve credits, create the generation, and execute the provider job durably.
5. **Seed Audio adapter** owns provider request construction, `@AudioN` mapping, timing syntax, timeouts, response parsing, watermarks, and error classification.
6. **Sound Scene repository and billing functions** own status transitions, private storage coordinates, immutable charge records, and idempotent refunds.
7. **Audio creations and Media Library adapters** present completed scene rows through existing audio playback and library conventions.

### Generation data

Create an `audio_scene_generations` table rather than overloading `ai_voice_generations`. Its persisted contract includes:

- generation ID, owner ID, and media request ID;
- source mode;
- original user prompt and normalized target duration;
- ordered reference manifest with source IDs, labels, media types, and selected clip boundaries;
- provider model and request ID;
- queued, generating, completed, failed, or indeterminate status;
- requested output configuration;
- returned original and post-processed durations;
- durable storage path, format, byte size, and completion timestamp;
- credits reserved or charged and whether an eligible refund occurred; and
- classified safe error information.

Provider credentials, raw base64 files, temporary provider URLs, and internal error dumps are never persisted in browser-readable fields.

At submission, A47 resolves and snapshots the provider inputs needed by the background job. This prevents a source deletion or expiring signed URL from changing an already accepted generation. Temporary snapshot files are removed after the job reaches a safely reconciled terminal state.

### Job flow

1. Authenticate the user and validate the prompt, target duration, media shape, file limits, and ownership before billing.
2. Create the generation and generation-specific billing identity, reserve the displayed credits, and return the queued record to the browser.
3. Execute the non-streaming Seed Audio call through the existing consumer media background-job mechanism so it continues after the browser disconnects.
4. On success, validate output size and type, copy the audio into private A47 storage, record provider durations, commit the charge, and mark the generation completed.
5. On a definite failure, mark the generation failed and use the Sound Scene-specific atomic refund function. On an uncertain external outcome, mark it indeterminate for reconciliation without automatic retry or refund.

The client observes persisted status. It does not need to hold the original HTTP request open for a two-minute scene to finish.

## Pricing and billing

### Provider basis

BytePlus Audio 1.0 currently costs $0.15 per generated minute, metered to the second using `original_duration`. Its published prepaid packages reduce the effective provider cost to $0.12–$0.1425 per minute. Launch economics use the higher pay-as-you-go price and do not depend on an annual commitment.

Sources:

- [BytePlus Audio 1.0 pricing](https://docs.byteplus.com/en/docs/byteplusvoice/audiopricing)
- [BytePlus Audio 1.0 API](https://docs.byteplus.com/en/docs/byteplusvoice/seedaudio-01)

### Customer price

Charge one credit per started 30 seconds of requested duration:

| Requested duration | Credits |
|---:|---:|
| 1–30 seconds | 1 |
| 31–60 seconds | 2 |
| 61–90 seconds | 3 |
| 91–120 seconds | 4 |

The formula is `max(1, ceil(requestedDurationSeconds / 30))`.

At A47's lowest realized credit value of approximately $0.167, a full 30-second block produces approximately 55% gross margin before storage, payment fees, and operating overhead. Shorter generations produce more headroom. This exceeds the platform's current 30% media target while leaving room for duration variance and operational cost.

The user sees the exact fixed charge before submission. A47 does not add a surprise charge if Seed Audio runs long. The actual `original_duration` is recorded for cost monitoring. A valid shorter result does not change the fixed requested-duration charge.

### Billing safety

Sound Scene follows A47's media billing invariants:

- validate before reservation;
- persist a generation-specific billing identity;
- make reservation, charge, and refund transitions idempotent;
- refund only a definite eligible failure;
- use a Sound Scene-specific refund function whose guard is anchored to the Sound Scene generation row; and
- never interpret an unknown external outcome as failure.

## Security, consent, and privacy

- Require the user to confirm they own each reference recording or have permission to use it. Reuse the current voice-cloning consent language where it covers one-shot voice reproduction.
- Resolve every reference server-side from an authenticated, owned database record. Never accept arbitrary remote audio URLs from a browser request.
- Use short-lived signed storage links only when the provider must fetch an object. Keep the raw provider API key server-side.
- Keep the BytePlus API endpoint as a fixed server-side constant and decode returned base64 directly. Do not fetch provider-returned URLs or add them to the generic SSRF allowlist. The existing narrow BytePlus CSP wildcard already covers the fixed host; retain it with a regression test rather than widening it.
- Apply prompt and media validation before reservation. Record safe user-facing errors without leaking credentials, signed URLs, or provider payloads.
- Preserve source ownership when a source is referenced by another generation. A generation may read a snapshot; it never acquires ownership of the source.
- Keep storage private and authorize playback, download, and deletion on every request.

## Error and recovery model

User-visible states are **Queued**, **Generating**, **Ready**, **Checking generation**, and **Failed**.

- Local validation failures happen before billing and explain the exact correction needed.
- Definite provider rejection, timeout with confirmed non-acceptance, invalid output, or storage failure marks the generation failed and triggers the generation-specific refund once.
- A timeout or transport break after the provider may have accepted the request marks the generation indeterminate and displays Checking generation.
- Reconciliation uses the persisted provider request ID or other provider evidence. It commits the charge and result when acceptance is confirmed, or releases the reservation only when non-delivery is confirmed.
- Manual replay uses the same generation and billing identity. It cannot create a second charge for the same user action.

## Testing and validation

### Automated tests

- Duration validation and the `ceil(seconds / 30)` pricing formula at every boundary
- Mode switching, URL state, legacy redirect, and separate draft preservation
- Prompt token identity and deterministic `@AudioN` ordering
- Reference search ownership, compatibility filtering, three-reference limit, and 30-second clipping
- Audio-versus-image exclusivity and file type, size, and duration checks
- Provider request mapping, output parsing, watermark settings, and safe error mapping
- Upfront reservation, successful charge, insufficient balance, one-time refund, duplicate submission, and indeterminate reconciliation
- Private storage ownership, signed playback, Media Library inclusion, and deletion
- Existing Voiceover regression coverage to prove the renamed shell does not alter its synthesis or character billing

### Provider smoke tests required before launch

Run paid tests against the production BytePlus endpoint for:

1. Text-only ambience plus dialogue at 15, 30, 60, and 120 seconds.
2. One, two, and three audio references, including an A47 voice sample and a selected 30-second excerpt.
3. The exact timestamp syntax inserted by `/`, with dialogue timing measured against the output.
4. Image-guided audio with dialogue and a speech-free scene.
5. Speech speed, loudness, pitch, MP3 output, implicit metadata watermark, duration fields, timeout behavior, and duplicate request IDs.

The timestamp command and image-mode wording stay behind the feature flag until these tests verify their public API behavior. If the API does not support a promised interaction reliably, the UI must narrow the promise instead of simulating support.

## Rollout and observability

Ship behind a consumer feature flag:

1. Internal accounts validate provider behavior, charges, refunds, storage, and deletion.
2. A small consumer cohort validates usability and duration adherence.
3. General availability follows after cost and failure thresholds remain healthy.

Track provider latency, success rate, indeterminate rate, refund rate, requested-versus-original duration, provider cost per completed minute, output storage size, use of audio versus image mode, number and type of references, and repeat generation behavior. Do not include raw prompts, audio, images, or signed URLs in analytics events.

Evaluate BytePlus prepaid packages only after real completed-minute volume makes the commitment economical. Customer credit pricing remains stable if A47 later receives a provider discount.

## Acceptance criteria

- Audio Studio visibly offers Voiceover and Sound Scene through the approved light dropdown.
- Audio Studio opens with Sound Scene selected unless the URL explicitly requests Voiceover; the legacy AI Voice route explicitly requests Voiceover.
- Existing Voiceover functionality and bookmarks continue to work.
- A user can create a finished scene directly from one brief and target duration.
- A user can insert up to three compatible owned references through `@` and select a 30-second excerpt from a longer asset.
- A user can create image-guided audio without mixing audio references into the same request.
- The exact credit cost is displayed and reserved before generation.
- A completed mix is privately stored, playable, downloadable, deletable, and visible in the Media Library.
- Definite failures refund once; unknown provider outcomes never trigger blind retries or automatic refunds.
- Provider smoke tests validate timing, duration, and image behavior before those promises become generally available.
