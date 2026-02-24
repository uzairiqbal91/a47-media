---
title: "Vercel Turbopack Build Error: ssr:false Not Allowed in Server Components"
date: 2026-02-23
category: build-errors
severity: critical
component: src/app/dashboard/layout.tsx
tags:
  - next/dynamic
  - server-components
  - turbopack
  - vercel-deployment
  - ssr
  - client-components
  - next-js-16
resolved: true
resolution_time: "15 minutes"
affects: "Dashboard layout rendering, Vercel production deployment pipeline"
---

# Vercel Turbopack Build Error: `ssr: false` Not Allowed in Server Components

## Symptom

Vercel production deployment failed with a Turbopack build error. Multiple consecutive deployments (6+) showed Error status.

```
Error: Turbopack build failed with 1 errors:
./src/app/dashboard/layout.tsx:7:23
`ssr: false` is not allowed with `next/dynamic` in Server Components.
Please move it into a Client Component.
```

## Root Cause

The `src/app/dashboard/layout.tsx` file is an **async Server Component** (the default in Next.js App Router). It used `next/dynamic` with `{ ssr: false }` to lazy-load the `FAQChatWidget` component:

```typescript
import dynamic from 'next/dynamic'

const FAQChatWidget = dynamic(
  () => import('@/components/help/FAQChatWidget').then(mod => mod.FAQChatWidget),
  { ssr: false }
)

export default async function DashboardLayout({ children }) { ... }
```

In Next.js 16 with Turbopack, `{ ssr: false }` is a **client-side only concept** — it tells Next.js to skip server-side rendering and render only on the client. This doesn't apply to Server Components, which execute exclusively on the server. Turbopack enforces this boundary strictly.

## Solution

Replace the `next/dynamic` import with a direct import. Since `FAQChatWidget` already has the `'use client'` directive, Next.js automatically handles the client/server boundary.

**Before (broken)**:
```typescript
import dynamic from 'next/dynamic'
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { DashboardNav } from '@/components/dashboard/DashboardNav'
import { DashboardHeader } from '@/components/dashboard/DashboardHeader'

const FAQChatWidget = dynamic(
  () => import('@/components/help/FAQChatWidget').then(mod => mod.FAQChatWidget),
  { ssr: false }
)
```

**After (fixed)**:
```typescript
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { DashboardNav } from '@/components/dashboard/DashboardNav'
import { DashboardHeader } from '@/components/dashboard/DashboardHeader'
import { FAQChatWidget } from '@/components/help/FAQChatWidget'
```

**Why this works**: When a Server Component imports a Client Component (one with `'use client'`), Next.js automatically establishes the client/server boundary. The client component is hydrated on the client without needing a dynamic import wrapper.

## Verification Steps

1. Run `npm run build` locally — Turbopack compilation succeeds
2. Push to `main` — Vercel deployment status changes from Error to Ready
3. Navigate to `/dashboard` — FAQ chat widget appears and functions correctly
4. Check browser console — no client-side errors

## Prevention Strategies

### Import Rules for Server vs Client Components

**Server Components (default — no directive)**:
```typescript
// Direct import of client components
import { ClientComponent } from '@/components/ClientComponent'
```

**Client Components (`'use client'` directive)**:
```typescript
'use client'
import dynamic from 'next/dynamic'

// dynamic() with { ssr: false } is valid HERE
const HeavyChart = dynamic(() => import('@/components/HeavyChart'), {
  ssr: false
})
```

### When `dynamic()` with `{ ssr: false }` IS Appropriate

Only use in `'use client'` components for:
- Browser-only libraries (e.g., chart libraries that access `window`)
- Heavy components you want to code-split and load lazily
- Components that must not render during SSR

If you need `{ ssr: false }` but you're in a Server Component, create a client wrapper:

```typescript
// src/components/charts/PlotlyWrapper.tsx
'use client'
import dynamic from 'next/dynamic'

const ReactPlotly = dynamic(() => import('react-plotly.js'), { ssr: false })

export function PlotlyChart(props) {
  return <ReactPlotly {...props} />
}
```

### Detection

**Codebase audit** — find all dynamic imports:
```bash
grep -r "next/dynamic" src --include="*.tsx" --include="*.ts"
```

**Validate**: For each match, check if the file has `'use client'`. If not, replace `dynamic()` with a direct import.

**Build locally before pushing**: `npm run build` catches these errors immediately.

## Related Patterns

- **Server/Client boundary**: All App Router files are Server Components unless marked `'use client'`
- **Layout files**: `layout.tsx` files are almost always Server Components (they can be async and fetch data)
- **Turbopack strictness**: Next.js 16 Turbopack is stricter than Webpack about Server/Client boundaries

## Cross-References

- CLAUDE.md: "Next.js 16 constraint" in Vercel Deployment section
- Next.js docs: [Server and Client Components](https://nextjs.org/docs/app/building-your-application/rendering/server-components)
- Related solutions: `docs/solutions/security-issues/video-studio-monolith-security-refactor.md` (Server/Client split pattern)
