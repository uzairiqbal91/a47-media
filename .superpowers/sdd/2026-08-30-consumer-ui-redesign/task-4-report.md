# Task 4 Report — one-use creation prefill and shared mode navigation

## Status

Implemented the one-use, ten-minute creation prefill and the shared Image / Video / Voice navigation.

## Scope delivered

- Added `saveCreationPrefill` and `consumeCreationPrefill` backed only by `sessionStorage`.
- Validated drafts against the current image, video, and voice length limits.
- Accepted only HTTPS or root-relative local reference URLs.
- Removed malformed, expired, and successfully consumed stored values.
- Preserved a draft when a non-matching studio opens; the matching studio consumes it once.
- Updated onboarding to use the shared writer while retaining its existing storage key and payload shape.
- Added the shared `Create / Image / Video / Voice` navigation to all three existing studio routes.
- Redirected the legacy `/dashboard/create` route to the default Image studio.
- Passed prefilled prompt/reference state into the current image, video, and voice studios without changing provider or route contracts.

## TDD evidence

Initial RED run:

```text
Failed to resolve import "../creation-prefill"
Failed to resolve import "../CreationModeNav"
```

The focused GREEN run passed after the minimal helper and navigation implementation.

## Verification

```text
npx vitest run src/lib/dashboard/__tests__/creation-prefill.test.ts src/components/creation/__tests__/CreationModeNav.test.tsx src/components/onboarding/__tests__/CreatorOnboarding.test.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx src/components/ai-videos/VideoGeneratorForm.test.ts

5 test files passed, 25 tests passed.
```

`git diff --check` passed.

`npx tsc --noEmit` has no Task 4 errors after the generic mode-narrowing correction. It still reports an unrelated existing type mismatch in `src/workflows/__tests__/agent-turn.test.ts`.

## Self-review

- No prompt/reference data is placed in a URL, sent to a database, or logged by this task.
- The creation navigation only links among existing routes; it does not mount additional studios.
- The existing mobile branch remains a single-studio branch, with the shared mode switch above it.
- Existing Task 3 onboarding tests remain green.

## Fix round 1 — upload-only references

### Root cause

The initial client-side prefill guard accepted syntactically valid HTTPS and root-relative URLs. The image route accepts only the authenticated user's own `ai-generated-images` storage URL; the video route accepts only the authenticated user's upload or an approved BytePlus CDN URL. Onboarding does not upload an image or carry the user identity needed to validate ownership, so its raw reference field cannot become a submit-ready studio reference.

### RED

Command:

```text
npx vitest run src/lib/dashboard/__tests__/creation-prefill.test.ts
```

Result: 4 expected failures. Arbitrary HTTPS, root-relative, and `/\\cdn.example.test/ref.jpg` bypass values remained in consumed drafts.

### GREEN

Creation-prefill now normalizes image and video drafts to prompt-only before storage and again at consumption, omitting every onboarding reference rather than passing an API-rejected URL to a studio. Voice drafts remain unchanged.

Command:

```text
npx vitest run src/lib/dashboard/__tests__/creation-prefill.test.ts src/components/onboarding/__tests__/CreatorOnboarding.test.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx
```

Result: 3 test files passed, 22 tests passed.

Final focused verification:

```text
npx vitest run src/lib/dashboard/__tests__/creation-prefill.test.ts src/components/creation/__tests__/CreationModeNav.test.tsx src/components/onboarding/__tests__/CreatorOnboarding.test.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx src/components/ai-videos/VideoGeneratorForm.test.ts
```

Result: 5 test files passed, 25 tests passed.
