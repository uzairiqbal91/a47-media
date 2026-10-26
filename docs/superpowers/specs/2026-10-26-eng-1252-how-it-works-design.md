# ENG-1252: Dashboard “How it works”

Status: Proceeding to implementation planning at the user's request; product implementation has not started.

Issue: https://linear.app/a47-media/issue/ENG-1252

## Intent and scope

Explain the consumer creation flow in four short steps. Show the guide on `/dashboard` until the signed-in account dismisses it, including existing accounts. Keep the identical steps above the search on `/dashboard/help`, in both dashboard designs.

The public `/how-it-works`, agency workbench, existing signup onboarding, billing behavior, and retired products are outside this change. Final copy needs Andre’s confirmation before shipping, as required by the issue.

## Proposed experience and copy

Use the existing dialog with the title **How it works**, an introduction **Make your first creation in four simple steps.**, and a **Got it** button. The existing close button, Escape key, and outside click also dismiss it. Under the steps: **You can find this guide any time in the Help Center.**

1. **Pick a tool** — Choose Image Studio, Video Studio, or Audio Studio for what you want to make.
2. **Describe it and generate** — Type what you want to make (your “prompt”), then choose Generate.
3. **Find it in your Library** — Your finished creations are saved in your Library. Open them to download or use again.
4. **Know your weekly usage** — Creating media uses your plan’s allowance, which resets each week. Open Settings → Usage to see what you have left and when it resets.

Each step has a decorative icon and a visible number in a semantic ordered list. Link the studios to `/dashboard/ai-images`, `/dashboard/ai-videos`, and `/dashboard/ai-audio`; Library to `/dashboard/library`; usage to `/dashboard/settings?tab=usage`. All are implemented routes. The prompt step needs no destination.

Podcast is omitted because `/dashboard/podcasts` redirects to `/mission-control`; it is not an available consumer studio. No fixed amounts, reset weekdays, or gated Audio Studio modes are promised.

The dialog fits phone widths, scrolls within the available viewport height, uses existing theme tokens for light/dark colors, and reuses the existing Radix dialog for its accessible name, description, keyboard behavior, and focus management. Focus returns to a stable dashboard control when the automatically opened dialog closes.

## Approach and alternatives

Recommended: add a nullable `publishers.dashboard_how_it_works_dismissed_at` timestamp, read it on the server for the dashboard home, and save dismissal through a small authenticated endpoint modeled on `/api/onboarding/complete`. This follows the existing profile storage convention and keeps the state separate from signup onboarding. Leave the column null for existing and future accounts; do not backfill it.

Auth user metadata is another account-level option, but a dedicated profile field matches this app’s existing onboarding state and gives a typed, explicit database contract. Browser storage alone cannot satisfy the cross-device requirement.

The authenticated endpoint derives the account ID from the verified session, accepts no account ID from the browser, and only updates that account. Saving is idempotent and preserves the first dismissal timestamp. Follow existing publisher row-level access rules; do not add broader grants or use a service identity to authorize the person.

Close immediately when dismissed, save on every dismissal path, and make failures visible with a message explaining that the guide may appear again. Never report a successful save after an error. Following a link in the guide also records dismissal. A failed state read must not be interpreted as “already dismissed”.

Builder decision for a failed state read: keep Home usable, log the failure, and defer automatic display until the next successful server read. Do not write a dismissal or cache that failure as a seen state. On a failed dismissal save, offer Retry through the existing toast system. Save link-triggered dismissals using a small keepalive request so navigation does not cancel the request; refresh the router after a successful save to clear stale dashboard content.

## Reuse and file boundaries

- Reuse `src/components/ui/dialog.tsx`, existing button/toast components, and creator theme tokens.
- Add one shared steps component under `src/components/help/`, used by both Help Center branches and the dashboard dialog. New because the existing five “Getting started” cards in `HelpSearch` describe tool destinations rather than this four-step flow.
- Add the dialog wrapper under `src/components/dashboard/` and mount it from `src/app/dashboard/page.tsx` for both home variants. Mounting on the home page keeps automatic display out of other dashboard routes and the agency shell.
- Add the dismissal endpoint and a narrowly scoped publisher-column migration. Follow the API and migration conventions used for creator onboarding without changing its completion flag.
- Extend the existing publisher type if the app’s schema types declare publisher fields explicitly.

## Review findings and verification

Sequential review follows the repository’s tool mapping for subagent workflows. The important constraints are: keep signup onboarding separate; never backfill dismissals for older accounts; save all close/navigation paths; expose persistence failures; scope writes to the authenticated account; and preserve both dashboard designs. No new dependencies or changes to shared dialog behavior are needed.

Verify unseen and dismissed accounts, a fresh session/browser after dismissal, unauthenticated requests, account isolation, repeated dismissals, read/write failures, both feature-flag branches, persistent Help Center content, phone widths, both color modes, keyboard close, accessible labels, and focus restoration. Run focused tests, applicable static checks, and `git diff --check`.

Staging is part of acceptance, not yet complete. After implementation and copy approval, apply the non-billing migration to the staging database, deploy through the repository’s staging workflow, and test with an account whose guide flag is null. Do not claim completion until the deployed behavior and account persistence are checked. Remove this temporary design artifact before a PR is ready and retain durable task context in Linear.
