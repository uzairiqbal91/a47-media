# Dashboard creator home

## Purpose

Replace the `/dashboard` redirect with the authenticated A47 Media Workbench home. It gives a creator a calm, immediate choice of the four tools that already exist: Image, Video, Voice, and Library.

## Scope

- Make `/dashboard` the default dashboard route, including the return destination after sign-in and the sidebar logo destination.
- Add a visible Home navigation item that is active only at `/dashboard`.
- Render a responsive creator home with an editorial headline, four expandable tool launchers, and a direct-link continuation area.
- Keep every existing tool route, generation flow, credit flow, and data model unchanged.

## Experience

The page opens with the headline “What would you like to create?” and a concise explanation that A47 turns a newsroom idea into a finished media asset. Beneath it, Image, Video, Voice, and Library appear as four equal launcher controls.

Selecting a launcher expands an inline contextual panel. Each panel names the existing destination and provides one primary action that navigates there:

| Launcher | Destination | Action label |
| --- | --- | --- |
| Image | `/dashboard/ai-images` | Create an image |
| Video | `/dashboard/ai-videos` | Create a video |
| Voice | `/dashboard/ai-voice` | Create a voiceover |
| Library | `/dashboard/library` | Open the library |

Only one launcher is expanded at a time. The expanded state is local to the page, keyboard accessible, and has appropriate `aria-expanded` and panel associations. Selecting an action performs ordinary client-side navigation with Next `Link`.

Below the launchers, a compact “Continue working” section repeats the four destinations as direct links. This is intentionally static for the first version: it avoids new queries, loading states, and empty-state logic while still making the home useful after the initial decision.

## Visual direction

The page follows the existing Editorial product system rather than the dark, gradient-heavy OpenArt reference. It uses the standard cream page background, ink type, white panels with hairline rules, Fraunces for the headline, Inter for utility text, and rust only for the active launcher and primary action. The layout is spacious on desktop and stacked on mobile.

## Components and boundaries

- `src/app/dashboard/page.tsx` remains the authenticated server route and renders the new home surface.
- A dedicated client component owns the expandable launcher interaction because it requires local state.
- `src/lib/dashboard/nav-items.ts` supplies the Home item along with the existing tools, keeping dashboard navigation data available to the Help Assistant.
- `src/lib/dashboard/routes.ts` changes the default destination to `/dashboard`.
- The dashboard route guard allowlist includes `/dashboard`, so users who can already use the four creator tools can reach the home.

## Error handling and non-goals

No network request or mutation is introduced, so the page needs no loading, retry, or database-error UI. Links use the existing, authenticated dashboard routes. This work does not add analytics, recent-history retrieval, new media actions, or change any content-generation behavior.

## Tests

- Unit-test the launcher interaction: one panel opens at a time, controls expose their expanded state, and each action has the intended href.
- Update navigation and route-title tests for Home and `/dashboard`.
- Run the focused tests and a TypeScript/build validation appropriate to the edited surface.
