---
title: Custom 404 Page with Journalism Theories Theme
date: 2026-03-02
category: ui-bugs
tags: [404-page, error-handling, branding, animations, user-experience, next-js-app-router]
severity: low
modules: [src/app/not-found.tsx, tailwind.config.ts]
symptoms: App used default Next.js 404 page, missing brand-aligned error experience
root_cause: No custom 404 handler implemented; opportunity to reinforce brand voice even in error states
solution_type: feature_implementation
---

# Custom 404 Page with Journalism Theories Theme

## Context

The A47 newsroom platform lacked a custom 404 error page, defaulting to generic Next.js messaging. To reinforce brand identity and delight users when they land on missing pages, a creative 404 page was implemented using journalism theory concepts as a thematic framing device (inspired by [FT.com's famous economics-based 404 page](https://boingboing.net/2018/01/26/grace-notes.html)). This transforms a jarring error state into a memorable brand touchpoint while maintaining navigation utility.

## Solution

### File: `src/app/not-found.tsx`

A `'use client'` component with these key elements:

**1. Scrolling Red Ticker Bar** — A `bg-primary` banner with "BREAKING: PAGE NOT FOUND" scrolling continuously via CSS-only `animate-ticker` animation. The message is repeated 8 times in the DOM so that when `translateX(-50%)` is reached, the loop restarts seamlessly.

**2. Hero Section** — Massive "404" in brand red (`text-primary`, 8rem/10rem) with Saira Semi Condensed display font, followed by "We asked the newsroom why." in muted Montserrat.

**3. 12 Journalism Theory Entries** — Each entry has a red dot bullet, monospace timestamp (12:00-12:11), uppercase term heading, and witty explanation. Entries stagger-animate in via Framer Motion:

```tsx
{entries.map((entry, i) => (
  <motion.div
    initial={{ opacity: 0, x: -12 }}
    animate={{ opacity: 1, x: 0 }}
    transition={{ duration: 0.35, delay: 0.15 + i * 0.08 }}
  >
```

The 80ms stagger interval creates a "wire feed rolling in" effect. Total animation completes in ~1.1s.

**4. Auth-Adaptive Navigation** — Checks Supabase auth on mount, shows different CTAs:

```tsx
const [isLoggedIn, setIsLoggedIn] = useState<boolean | null>(null)

useEffect(() => {
  const supabase = createClient()
  supabase.auth.getUser().then(({ data: { user } }) => {
    setIsLoggedIn(!!user)
  })
}, [])
```

- `null` (loading): renders empty `h-10` placeholder to prevent layout shift
- Logged in: "Go to Dashboard" + "Create Content"
- Logged out: "Log In" + "Sign Up"

### File: `tailwind.config.ts`

Added the `ticker` animation keyframe:

```typescript
// In animation:
ticker: 'ticker 20s linear infinite'

// In keyframes:
ticker: {
  '0%': { transform: 'translateX(0)' },
  '100%': { transform: 'translateX(-50%)' }
}
```

The 20s linear duration creates smooth horizontal movement. Content is repeated 8x in the DOM, so translating -50% puts the viewport back at visually identical content, creating a seamless loop.

### The 12 Journalism Entries

| Term | Explanation |
|------|-------------|
| Editorial Judgment | Our editors reviewed this page and decided it didn't meet our standards. |
| Source Verification | We couldn't verify this page with two independent sources. |
| Breaking News | This page was interrupted by a developing story. Please stand by. |
| Buried the Lede | The page you wanted is probably here somewhere, buried below the fold. |
| Off the Record | This page exists, but we can neither confirm nor deny its location. |
| Retraction | This page has been retracted following new information. A correction will not follow. |
| Deadline | This page was due at 5pm. It is now 5:01pm. |
| Embargo | This page is under embargo until a date we're not at liberty to disclose. |
| Kill Fee | This page was commissioned but never published. The author has been compensated. |
| Fact Check | Our fact-checking desk has determined: this page is rated FALSE. |
| Wire Service | AP, Reuters, and AFP all confirm: this page does not exist. |
| Above the Fold | This page didn't make it above the fold. Or below it. Or anywhere, really. |

## Design Decisions

- **Journalism theories over AI/ML concepts**: The platform is a newsroom tool. Journalism terminology resonates more deeply with the target audience (publishers/editors) than AI jargon.
- **Ticker + red accents**: Evokes breaking news broadcasts and live newsroom energy. Red (`#FF3C51`) matches the A47 brand identity.
- **All 12 entries**: Provides enough variety to be entertaining without feeling exhausting. The stagger animation turns quantity into a feature.
- **Auth-adaptive CTAs**: Removes friction — users are guided to their most relevant next action without irrelevant buttons.
- **CSS-only ticker**: No JavaScript animation logic for the ticker — pure CSS performance. Framer Motion only used for the one-time entry stagger.

## Prevention & Best Practices

### Next.js `not-found.tsx` Conventions
- File MUST be named exactly `not-found.tsx` (not `404.tsx`, not `NotFound.tsx`)
- Root-level `src/app/not-found.tsx` catches ALL unmatched routes across the app
- Must be `'use client'` if using React hooks (useState, useEffect)
- Individual route segments can also have their own `not-found.tsx` for more specific handling

### Auth-Adaptive Error Pages
- Always handle the loading state (`null`) — don't show incorrect CTAs during auth check
- Use a fixed-height placeholder during loading to prevent layout shift
- Don't block the main content render on auth — the humor/content should appear immediately
- Auth check is fire-and-forget (no error handling needed — worst case shows logged-out CTAs)

### Animation Performance
- CSS-only animations (`@keyframes`) for continuous effects like the ticker — no JS overhead
- Framer Motion for one-time entrance animations — acceptable since they only run once on mount
- Stagger delays should be short (50-100ms) to feel snappy, not sluggish

### Testing Checklist
- [ ] Navigate to non-existent URL (e.g., `/this-does-not-exist`)
- [ ] Verify ticker bar scrolls smoothly and loops without jumps
- [ ] Test logged-in state: Dashboard/Create buttons appear
- [ ] Test logged-out state: Log In/Sign Up buttons appear
- [ ] Check mobile responsiveness (404 text scales down, entries stack)
- [ ] Verify all 12 entries animate in with stagger effect
- [ ] Confirm CTA buttons navigate to correct routes

### Maintenance Notes
- If site navigation routes change, update the `Link href` values in the CTA section
- If auth routes change (e.g., `/auth/login` moves), update both logged-out CTAs
- To add/remove entries, modify the `entries` array — stagger timing auto-adjusts via index

## Related Documentation

- `docs/solutions/build-errors/next-dynamic-ssr-false-server-component.md` — Related Next.js App Router pattern (Server vs Client component constraints)
- FT.com inspiration: [Boing Boing article](https://boingboing.net/2018/01/26/grace-notes.html), [Hacker News discussion](https://news.ycombinator.com/item?id=28980927)
