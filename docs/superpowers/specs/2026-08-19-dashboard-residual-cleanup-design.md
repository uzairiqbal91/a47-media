# Dashboard Residual Cleanup Design

## Goal

Resolve the post-PR #594 dashboard review findings while reducing the product to the supported Home, Library, image, video, and voice workflow. Remove the retired dashboard UI for AI Avatars, Story Studio, and Reels, and remove the Help Assistant feature without deleting existing generated data or media-processing services.

## Product decisions

- Phone navigation is `Home`, `Library`, and `More`.
- `More` contains Image, Video, Voice, and Mission Control for staff. Settings and Help & docs remain in the account menu.
- AI Avatars, Story Studio, and Reels are no longer dashboard destinations. Their dashboard pages and page-only components are removed. Affected old dashboard URLs redirect to `/dashboard` so bookmarks do not become 404s.
- Existing stored avatars, story projects, reels, and media are retained. Their API routes, worker/cron paths, database tables, storage, and shared library code remain out of scope.
- The Help Assistant is removed: its chat API, prompt assembly, exports, and tests are deleted. The static Help page and its FAQ stay.
- Library videos paginate with the existing `offset` / `hasMore` API contract. Completed video cards provide a download control; no deletion control is added.

## Architecture

Navigation remains a single data source in `src/lib/dashboard/nav-items.ts`. The mobile bar derives its pinned and overflow lists from it, while the desktop sidebar derives its full list from it. The gated-user allowlist continues to be maintained separately, but tests ensure every exposed `/dashboard` destination remains allowed.

`MediaLibrary` owns one request lifecycle per tab. Refreshing or leaving a tab only cancels that tab's request, so another tab's data cannot be restored or replaced by a stale response. Video pagination appends distinct results and leaves the initial page intact when a later page fails.

## Files and scope

- Modify navigation, feature-gating, header labels, mobile-bar tests, sidebar tests, Help facts/FAQ, manifest copy, Home, Voice history, and Media Library with their focused tests.
- Replace the three retired dashboard page entrypoints with redirect-only pages, then remove their page-only component folders: `src/components/ai-avatars/`, `src/components/story-studio/`, and `src/components/reels/`.
- Remove `src/app/api/help/chat/`, `src/lib/ai/help-prompts.ts`, its tests, and the unused help-prompt export from `src/lib/ai/index.ts`.
- Do not delete `src/app/api/ai-avatars/`, `src/app/api/reels/`, `src/app/api/story-studio/`, their cron routes, `src/lib/story-studio/`, `src/lib/ai/reel/`, agent video integrations, migrations, storage, or existing data.

## Error handling and accessibility

- A video page-loading failure preserves the already displayed video list and exposes the existing retry action.
- The Load more action is disabled during its request and reports an error without discarding loaded results.
- Video downloads use a real link with an accessible name and a 44px touch target.
- Voice audio keeps `min-w-0` in its flex child to prevent overflow at 320px.

## Testing

- Tests assert the exact mobile Home/Library/More split, More destinations, and gated-route coverage.
- Tests assert no retired route appears in the allowlist, header title map, or help navigation facts.
- Media Library tests cover initial fetch, independent tab cancellation, load-more append/error behavior, and the completed-video download control.
- Tests assert direct Home-card navigation, FAQ wording, manifest wording, and Voice audio's non-shrinking flex containment.
