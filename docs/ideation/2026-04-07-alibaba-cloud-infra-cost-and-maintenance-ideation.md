---
date: 2026-04-07
topic: alibaba-cloud-infra-cost-and-maintenance
focus: Alibaba Cloud infra evaluation from cost and maintenance perspective
---

# Ideation: Alibaba Cloud Infra Cost and Maintenance

## Codebase Context

- A47 Media Workbench is a Next.js app deployed on Vercel, with Supabase for auth, database, and most storage. The main app already leans on managed platforms rather than self-hosted infra.
- Video generation is the exception: a separate PM2-managed `worker/` service runs on a Hostinger VPS, with manual SSH/backup/rollback steps documented in `docs/guides/vps-backup-and-rollback.md`.
- The video pipeline still depends on multiple providers: Hostinger for the worker, GCP for the YouTube proxy, Supabase for data/storage, Vercel for the app, and BytePlus/DashScope for generation APIs.
- Repo learnings say the dominant video bottleneck is external provider wait time, not local compute. Prior local analysis estimated code and concurrency fixes could save minutes, while an Alibaba ECS move would likely save only seconds of latency.
- The repo already has BytePlus TOS support behind `VIDEO_STORAGE_PROVIDER=tos|supabase` in `src/lib/storage/upload-video.ts`, so Alibaba storage is now a low-scope option rather than a greenfield migration.
- That said, prior TOS integration already exposed real provider-specific maintenance costs: endpoint mismatch (`bytepluses.com` vs `volces.com`) and credential coupling between TOS and ModelArk/OmniHuman credentials.
- Current official pricing signals support a selective, not wholesale, Alibaba posture:
  - Alibaba OSS storage plans start low for 100 GB scale, and official OSS outbound traffic in global regions is roughly in the same band as common managed storage/CDN options.
  - ECS pricing is more componentized than flat VPS hosting because instance, disk, bandwidth/EIP, and billing mode all vary separately.
  - Function Compute adds its own request, duration, and traffic billing, which is attractive for bursty glue code but less obviously attractive for the long-running FFmpeg/Chromium worker path.
- Net: Alibaba is already a meaningful infra dependency in the product, but the current repo does not show a strong cost or maintenance case for moving the entire stack there.

## Ranked Ideas

### 1. Keep the app on Vercel and Supabase; use Alibaba only where it already has clear leverage
**Description:** Treat Alibaba as a specialized provider for AI/video-adjacent workloads, not as the default home for the whole platform. Keep web/app hosting and primary data on the current managed stack.
**Rationale:** This captures the real benefit already visible in the repo: BytePlus APIs and optional TOS fit the video pipeline, while Vercel and Supabase keep the app low-ops. It avoids paying a large migration tax for little measured upside.
**Downsides:** Provider sprawl remains. Billing and incident ownership stay split across multiple vendors.
**Confidence:** 92%
**Complexity:** Low
**Status:** Unexplored

### 2. Turn on Alibaba TOS only if the goal is cheaper video storage, TTLs, or sponsor-credit utilization
**Description:** Use the existing `VIDEO_STORAGE_PROVIDER=tos` path for video files only, while leaving the rest of the platform unchanged.
**Rationale:** This is the lowest-risk Alibaba expansion because the code already supports it. It gives you built-in lifecycle tooling and same-ecosystem storage without forcing a compute migration.
**Downsides:** The cost win is incremental, not transformational, at your current scale. It also introduces more credential and endpoint management, which the repo has already shown can bite.
**Confidence:** 85%
**Complexity:** Low
**Status:** Unexplored

### 3. Do not move the video worker to Alibaba purely for speed; finish code/runtime optimization first
**Description:** Prioritize code and queue improvements before any worker-host migration decision.
**Rationale:** Local project docs say most latency comes from external API wait plus avoidable pipeline waste, while Alibaba ECS was expected to save only a small latency slice. From a cost perspective, a migration that saves seconds after a move that costs engineering days is weak.
**Downsides:** This does not reduce provider count or the manual VPS operating model on its own.
**Confidence:** 94%
**Complexity:** Low
**Status:** Unexplored

### 4. If you want Alibaba compute, move only the worker to ECS Singapore as a second-step migration
**Description:** Keep the main app on Vercel and data on Supabase, but relocate the `worker/` service from Hostinger to Alibaba ECS after the worker is better packaged and benchmarked.
**Rationale:** This is the only compute move that fits the repo cleanly. It isolates the one workload that already behaves like VM-style infrastructure, while giving you proximity to DashScope/BytePlus and a clearer GPU/instance upgrade path.
**Downsides:** Ongoing maintenance likely does not get easier. You still own Linux box operations, PM2/process health, backups, secrets, and deploys. It also does not eliminate the GCP YouTube proxy, because that dependency exists for bot-blocking reasons rather than simple proximity.
**Confidence:** 76%
**Complexity:** Medium
**Status:** Unexplored

### 5. Add a short cost-and-latency instrumentation pass before deciding on any compute migration
**Description:** Capture real numbers for video generation time breakdown, DashScope latency, storage egress, worker CPU saturation, and queue delay over a representative week.
**Rationale:** This produces the missing decision artifact: a real TCO and ops baseline. It is especially important here because official Alibaba compute pricing is calculator-driven and the repo already suggests external provider queues dominate some paths.
**Downsides:** It delays the migration decision and requires a little observability work first.
**Confidence:** 95%
**Complexity:** Low
**Status:** Unexplored

### 6. Reduce maintenance first by packaging the worker for provider-agnostic deployment
**Description:** Containerize and script the worker deployment, secrets, health checks, and rollback so the team can move it between Hostinger, ECS, or another VM target without bespoke manual steps.
**Rationale:** This is the highest-leverage maintenance improvement in the repo. It lowers operational toil regardless of cloud choice and makes any future Alibaba decision reversible instead of sticky.
**Downsides:** It is infrastructure work that does not immediately lower the cloud bill or ship a user-visible feature.
**Confidence:** 89%
**Complexity:** Medium
**Status:** Unexplored

## Rejection Summary

| # | Idea | Reason Rejected |
|---|------|-----------------|
| 1 | Move the entire platform to Alibaba now | Too expensive in scope; the app is still structurally tied to Vercel and Supabase. |
| 2 | Rehost the frontend/app server on Alibaba ECS | Higher ops burden with weak evidence of a meaningful cost or performance win. |
| 3 | Replace Supabase auth/database as part of this move | Not necessary for the stated goal and far too invasive. |
| 4 | Move the YouTube proxy from GCP to Alibaba | The repo shows this dependency exists because of bot-block behavior, not because GCP is a poor fit. |
| 5 | Use Function Compute for the video worker | Long-running FFmpeg/Chromium work is a weak fit for serverless-style packaging and billing. |
| 6 | Store only provider CDN URLs and skip owned storage | Cheap, but inconsistent with the product's durable library model. |
| 7 | Make Alibaba the default answer for all infra because BytePlus is already in the stack | Overstates the consolidation benefit; many core systems would still remain off-Alibaba. |
| 8 | Optimize purely around Alibaba sponsor credits | Credits help short-term spend, but they do not remove long-term maintenance costs or architecture coupling. |

## Session Log

- 2026-04-07: Initial ideation — 18 candidates generated, 6 survived
