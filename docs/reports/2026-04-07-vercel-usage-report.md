# A47 Media Workbench - Vercel Usage Report

**Date**: 7 April 2026
**Generated**: 7 April 2026
**Project**: `a47-newsroom-platform-andre`
**Team**: `a47-media`
**Scope**: operational usage snapshot from Vercel project metadata, deployment history, runtime logs, and toolbar threads

---

## Executive Summary

The Vercel project is active and healthy in production, with a steady stream of deployments and recurring cron-driven traffic. The strongest signal from the current snapshot is that **production deploys are succeeding**, while **preview deploys fail intermittently** on active feature branches.

From the live data pulled on **April 7, 2026**:

- The current project is `a47-newsroom-platform-andre` on team `a47-media`
- The **latest deployment overall** is a **failed preview deployment**
- The **latest production deployment** is **healthy**
- In the most recent **40 deployments captured** (March 30 to April 7), there were:
  - **23 successful production deployments**
  - **10 successful preview deployments**
  - **7 failed preview deployments**
  - **0 failed production deployments** in the captured window
- Runtime traffic is dominated by:
  - recurring cron routes
  - dashboard page loads
  - internal app APIs such as notifications, carousel rendering, and AI workflows
- There are **no unresolved Vercel toolbar threads** for this project at the moment

This looks like a project with healthy production release flow, but some preview/build instability and a small number of runtime issues that are worth tightening up.

---

## 1. Project Context

### Current Vercel Project

| Field | Value |
|---|---|
| Team | `a47-media` |
| Team ID | `team_hialrdkGP6J2fhQlIwTXEYdU` |
| Project | `a47-newsroom-platform-andre` |
| Project ID | `prj_bYTig3V6cV1MBbABVF4ptOW9Lul0` |
| Framework | `nextjs` |
| Node version | `24.x` |
| Domains | `www.a47media.com`, `a47media.com`, project `vercel.app` aliases |

### Current Deployment Status

| Item | Status |
|---|---|
| Latest deployment overall | `ERROR` |
| Latest deployment branch | `feat/social-post-creator` |
| Latest production deployment | `READY` |
| Latest production deployment ID | `dpl_4SXcBD67xQfpXBBgu2bMX217pDVa` |

The latest failures are both preview deployments from the same branch, while production remains healthy.

---

## 2. Deployment Usage Snapshot

### Captured Window

This report includes the most recent **40 deployments** returned across two Vercel deployment pages, covering approximately **March 30, 2026 to April 7, 2026**.

### Deployment Breakdown

| Deployment Type | Ready | Error | Total |
|---|---|---|---|
| Production | 23 | 0 | 23 |
| Preview | 10 | 7 | 17 |
| **Total** | **33** | **7** | **40** |

### Key Read

- **Production deployment flow is currently stable** in the captured window
- **Preview environments are the unstable segment**
- The failed preview deploys appear clustered around active feature work, especially:
  - `feat/social-post-creator`
  - `feat/template-creation`

### Most Recent Deployment Pattern

Recent production activity suggests a high iteration rate:

- multiple production deploys on April 4-7
- several documentation-triggered deploys to `main`
- active preview deploys for feature branches and PRs
- redeploy usage present on production for at least one deployment chain

This indicates Vercel is being used as an active release platform, not just an occasional host.

---

## 3. Runtime Usage Snapshot

### High-Frequency Runtime Activity

The sampled runtime logs show recurring successful traffic on:

- `/api/cron/automation`
- `/api/cron/ai-video-queue`
- `/api/cron/ai-video-reupload`
- `/api/cron/poll-dashscope`
- `/api/cron/classify-articles`
- `/dashboard/*` routes
- `/api/notifications`
- `/api/carousel/*`
- `/api/runs/*/render-figma-slides`

### What This Suggests

Vercel is currently serving three distinct usage patterns:

1. **Core web app traffic**
   - dashboard loads
   - landing pages
   - authenticated app routes

2. **Cron orchestration**
   - automation execution
   - AI video queue draining
   - video reupload processing
   - polling and article classification

3. **App-side workflow APIs**
   - notifications
   - carousel rendering
   - run-based content operations

This means the Vercel project is doing meaningful orchestration work in addition to frontend hosting.

---

## 4. Error Signals

### 7-Day 404s

The sampled 7-day runtime logs show **26 captured 404s**, mostly from crawler or expected missing-file requests:

- `/robots.txt`
- `/sitemap.xml`
- `/.well-known/traffic-advice`
- random bot probes such as Magento/Joomla paths

### 7-Day 500s

The sampled 7-day runtime logs show **1 captured 500**:

- `GET /api/notifications`

### 7-Day 504s

The sampled 7-day runtime logs show **2 captured 504s**:

- `GET /api/cron/automation`

### Error Log Themes Seen in Sampled Runtime Logs

- repeated `TypeError: Cannot create pr...` on:
  - `/`
  - `/contact`
  - `/auth/login`
  - `/dashboard/*`
  - `/api/notifications`
- `AuthApiError` signal on auth-related flows
- `[byteplus-accounts]` failure inside AI video polling path
- `OpenRouter API attempt 1 failed` in article classification cron
- repeated AI image generation failures on `/api/ai-images`

### Interpretation

The most important issues from the sampled logs are:

1. **Preview deployment failures**
   - this is the clearest deploy-health issue

2. **Automation cron timeouts**
   - `/api/cron/automation` hitting `504` twice in the sampled week suggests the cron is near or over its runtime budget under some conditions

3. **Possible auth/session or middleware issue**
   - the repeated `TypeError: Cannot create pr...` across both public and authenticated routes looks like a shared runtime error worth investigating

4. **Missing SEO infrastructure files**
   - `robots.txt` and `sitemap.xml` requests are showing up repeatedly and returning `404`

---

## 5. Collaboration Signals

### Toolbar Threads

| Metric | Value |
|---|---|
| Unresolved Vercel toolbar threads | 0 |

There is no unresolved toolbar feedback backlog on the Vercel side right now.

---

## 6. Current Risk Assessment

| Area | Status | Notes |
|---|---|---|
| Production deploy health | Good | No production deployment failures in the captured 40-deploy window |
| Preview deploy health | Needs attention | 7 preview deployment failures in the captured window |
| Runtime stability | Mixed | Mostly healthy, but some recurring shared runtime errors and cron 504s |
| SEO/file hygiene | Needs attention | `robots.txt` and `sitemap.xml` repeatedly 404 |
| Team feedback backlog | Good | No unresolved toolbar threads |

---

## 7. Recommendations

### Immediate

1. Investigate the failing preview branch `feat/social-post-creator`
   - The two latest deployments both failed there, making it the most current Vercel issue.

2. Investigate the shared `TypeError: Cannot create pr...`
   - It appears across public pages, auth pages, dashboard routes, and notifications, which suggests a common code path rather than isolated route bugs.

3. Review `/api/cron/automation` runtime budget
   - Two sampled `504`s in a week are enough to justify checking `maxDuration`, upstream waits, and whether the cron should split work into smaller units.

4. Add `robots.txt` and `sitemap.xml`
   - These are low-effort fixes that will reduce noisy 404 traffic and improve baseline crawl behavior.

### Near-Term

5. Add a lightweight deploy-health dashboard or periodic report
   - Production is healthy, but preview failures are frequent enough that a weekly summary would be useful.

6. Separate “expected auth redirects” from real runtime errors in logging
   - Several 401/307/auth-login sequences are likely normal, but they’re mixed with genuine runtime error signals.

---

## 8. Important Limitation

This report is an **operational Vercel usage report**, not a billing report.

The available Vercel tools exposed:

- project metadata
- deployments
- runtime logs
- build logs
- toolbar threads

They do **not** expose invoice-grade usage metrics such as:

- bandwidth totals
- function execution duration totals
- edge request totals
- build minute totals
- spend by service

If you want, the next pass can turn this into a **billing-oriented usage report template** and we can fill it with data exported from the Vercel dashboard.
