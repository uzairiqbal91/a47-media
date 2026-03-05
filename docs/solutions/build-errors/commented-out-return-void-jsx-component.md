---
title: "Commented-out JSX return makes component void, breaks build"
problem_type: build-error
severity: high
component: BrandNewsDiscovery
file_path: src/components/rag/BrandNewsDiscovery.tsx
symptoms:
  - "Vercel production deployment fails with TypeScript error"
  - "Type error: 'BrandNewsDiscovery' cannot be used as a JSX component. Its type '() => void' is not a valid JSX element type."
  - "4 consecutive deployment failures (production + preview)"
root_cause: "Component JSX return fully commented out (~80 lines), function implicitly returns void instead of ReactNode"
date_resolved: "2026-03-03"
tags: [typescript, react, vercel, build-error, commented-code, jsx-component-type]
---

# Commented-out JSX Return Makes Component Void, Breaks Build

## Problem Symptom

Vercel production deployment failed with:

```
./src/app/dashboard/brand-rag/page.tsx:110:14
Type error: 'BrandNewsDiscovery' cannot be used as a JSX component.
  Its type '() => void' is not a valid JSX element type.
    Type '() => void' is not assignable to type '(props: any, deprecatedLegacyContext?: any) => ReactNode'.
      Type 'void' is not assignable to type 'ReactNode'.
```

4 consecutive deployments failed (production + preview). Last successful production deploy was ~10 hours prior.

## Investigation Steps

1. Ran `vercel ls` — saw 4 consecutive `Error` deployments
2. Ran `npm run build` locally — reproduced the exact TypeScript error
3. Read `src/components/rag/BrandNewsDiscovery.tsx` — found the entire JSX return block (lines 119-197) was commented out with `//` line comments
4. The function had hooks, state, callbacks, and helpers but no return statement

## Root Cause

The `BrandNewsDiscovery` component had its entire JSX return statement commented out:

```typescript
export function BrandNewsDiscovery() {
  const [results, setResults] = useState<BrandNewsResult[]>([])
  // ... hooks, state, callbacks, helpers ...

  // return (
  //   <div className="bg-card rounded-2xl border p-6">
  //     {/* ~80 lines of commented-out JSX */}
  //   </div>
  // )
}
```

With no return statement, TypeScript infers `() => void`. React requires components to return `ReactNode` (which includes `null`). The parent page at `brand-rag/page.tsx:110` used `<BrandNewsDiscovery />`, triggering the type error at build time.

## Solution

Replaced the commented-out JSX block with `return null`:

```typescript
export function BrandNewsDiscovery() {
  const [results, setResults] = useState<BrandNewsResult[]>([])
  // ... hooks, state, callbacks, helpers ...

  return null
}
```

This makes the component a valid React component that renders nothing, matching the intent of the commented-out code.

## Verification

1. `npm run build` passed locally with no TypeScript errors
2. Committed and pushed to `main` to trigger Vercel auto-deployment

## Prevention Strategies

1. **Use `return null` instead of commenting out JSX** — TypeScript validates `return null` but ignores comments entirely
2. **Remove component usage from parent** when fully disabling — keeping `<Component />` in JSX creates a type contract that must be satisfied
3. **Run `npm run build` locally before pushing** — catches type errors immediately instead of discovering them after failed deployments
4. **For long-term disabling**: remove the component file entirely (git history preserves it) or wrap in a feature flag

## Key Takeaway

Commented-out JSX returns disable functionality invisibly to TypeScript. Always use `return null` or remove the component usage entirely.

## Related Documentation

- [Next.js 16: `ssr: false` not allowed in Server Components](next-dynamic-ssr-false-server-component.md) — another Vercel build error from component boundary issues
- [Brand Knowledge Page: Document-Driven Refactor](../architecture-decisions/brand-knowledge-page-document-driven-refactor.md) — the refactor that modified BrandNewsDiscovery's architecture
