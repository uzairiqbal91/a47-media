# Infrastructure Evaluation Report for Engineering Head

**Date**: 7 April 2026
**Author**: Codex
**Project**: A47 Media Workbench
**Decision scope**: whether A47 should keep the current `Vercel + Supabase + worker` architecture, selectively expand Alibaba usage, or move more of the platform onto Alibaba Cloud

---

## Executive Summary

Based on the codebase, live Vercel project data, and the team’s own usage and cost documents, the strongest recommendation is:

1. **Keep the main application on Vercel + Supabase**
2. **Treat the platform as hybrid, not fully infra-heavy**
3. **Use Alibaba selectively for the media subsystem only when there is a measured reason**
4. **Do not move the entire platform to Alibaba now**

The core reason is simple:

- The **product app itself** behaves like a normal managed-web SaaS
- The **AI video subsystem** behaves like an infra-heavy media pipeline
- The current evidence shows the operational burden is concentrated in the worker/media side, not the entire platform
- The team’s own prior analysis says an Alibaba ECS move is likely to save **seconds**, while code/runtime changes save **minutes**

### Bottom-line view

| Area | Assessment |
|---|---|
| Main web app | Best fit remains `Vercel + Supabase` |
| Video/media worker | Most plausible place for Alibaba adoption |
| Full-platform Alibaba migration | Not justified by current evidence |
| Next best move | Instrument true infra cost and package the worker for provider-agnostic deployment |

---

## What Questions This Report Answers

This report answers:

1. Is the application infra/backend heavy?
2. At what point would Alibaba make more sense?
3. What does the current evidence say about cost and usage?
4. What should engineering leadership do next?

---

## Evidence Quality

This report separates evidence into two categories:

### Measured directly

- live Vercel project metadata, deployments, and runtime logs on **April 7, 2026**
- current-cycle Vercel billing export covering **March 14, 2026 to April 13, 2026**
- current-cycle Supabase usage export for the billing cycle **March 27, 2026 to April 21, 2026**
- repo architecture and implementation patterns
- internal activity report from **March 28, 2026**

### Estimated or modeled

- documented internal cost projections in brainstorms and hackathon docs
- official vendor pricing pages
- prior internal assumptions about instance cost and storage overage

This report now includes current-cycle usage exports from Vercel and Supabase. It still does not include invoice PDFs or a complete cross-vendor spend rollup for Hostinger, GCP, and BytePlus / Alibaba.

---

## 1. Current Architecture Reality

The current system is not a single simple SaaS stack. It is a mixed architecture:

### Product application layer

- `Next.js` app on **Vercel**
- auth, database, and most storage on **Supabase**
- dashboard, settings, templates, notifications, content flows, and app APIs all run in this layer

This is documented in:

- [README.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/README.md)
- [CLAUDE.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/CLAUDE.md)

### Infra-heavy media layer

- separate PM2-managed **video worker**
- runs on a **Hostinger VPS**
- uses FFmpeg, Remotion, external AI APIs, queues, and cron-driven follow-up work
- depends on a separate **GCP YouTube proxy**
- depends on **BytePlus / DashScope / Seedance / OmniHuman**

This is documented in:

- [VIDEO-PIPELINE.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/VIDEO-PIPELINE.md)
- [worker/scale.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/worker/scale.md)
- [vps-backup-and-rollback.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/guides/vps-backup-and-rollback.md)

### Conclusion

The application is **hybrid**:

- **not infra-heavy overall**
- **but definitely infra-heavy in the video/media subsystem**

That distinction matters because it means the right optimization target is the **worker and media path**, not the whole platform.

---

## 2. Operational Usage Evidence

### 2.1 Vercel project evidence

From the live Vercel project snapshot taken on **April 7, 2026**:

- Project: `a47-newsroom-platform-andre`
- Team: `a47-media`
- Framework: `nextjs`
- Node version: `24.x`

Operational signals from the most recent **40 deployments**:

| Deployment Type | Ready | Error | Total |
|---|---|---|---|
| Production | 23 | 0 | 23 |
| Preview | 10 | 7 | 17 |
| **Total** | **33** | **7** | **40** |

Interpretation:

- production deployment flow is healthy
- Vercel is actively used for release management
- instability is concentrated in preview/feature branches, not production

Runtime signals from the sampled logs:

- recurring cron usage on:
  - `/api/cron/automation`
  - `/api/cron/ai-video-queue`
  - `/api/cron/ai-video-reupload`
  - `/api/cron/poll-dashscope`
  - `/api/cron/classify-articles`
- app activity on:
  - `/dashboard/*`
  - `/api/notifications`
  - `/api/carousel/*`
  - `/api/runs/*/render-figma-slides`

This supports the claim that **Vercel is handling both frontend delivery and meaningful orchestration logic successfully**.

Source:

- [2026-04-07-vercel-usage-report.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/reports/2026-04-07-vercel-usage-report.md)

### 2.2 Extreme-usage event evidence

The strongest internal usage evidence comes from the hackathon activity report for **March 28, 2026**:

| Metric | Value |
|---|---|
| Active users | **261** |
| New signups | **284** |
| AI video generations | **3,261** |
| AI image generations | **2,328** |
| Credit transactions | **4,479** |
| Video completion rate | **93.3%** |
| Image completion rate | **96.3%** |

Additional platform signals:

- **99.8%** of completed videos were completed via webhook
- reupload pipeline success was **99.97%**
- average completed video time was **34.7 min**
- P50 video time was **30.1 min**
- P95 video time was **82.6 min**

Interpretation:

- the platform can survive burst traffic
- the stress is concentrated in the AI media pipeline
- the bottleneck is not basic web delivery

Source:

- [2026-03-28-platform-activity-report.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/reports/2026-03-28-platform-activity-report.md)

---

## 3. Existing Cost and Spend Evidence

### 3.1 Measured Vercel charges in the current export

The supplied Vercel CSV export spans **March 14, 2026 to April 13, 2026**. To stay aligned with the live operational snapshot used elsewhere in this memo, the numbers below use charges through **April 7, 2026**.

Across the `a47-media` team through **April 7, 2026**:

- total recorded Vercel charges in the export were **$90.83**
- of that, the `a47-newsroom-platform-andre` project accounted for **$27.87**
- that means the main app represented about **30.7%** of the team’s recorded Vercel charges in the same window

The important detail is what drove the app’s project-attributed cost:

| Metric | Charges through Apr 7 |
|---|---|
| Build Minutes | **$17.28** |
| Fast Origin Transfer | **$6.42** |
| Fluid Provisioned Memory | **$1.83** |
| Function Invocations | **$0.89** |
| Fluid Active CPU | **$0.85** |
| Web Analytics Events | **$0.42** |

Interpretation:

- about **85%** of the app’s project-attributed Vercel charges came from **build minutes plus origin transfer**
- runtime compute itself is relatively small in this export
- this does **not** read like an app that is already being punished by heavy server runtime economics on Vercel
- some Vercel spend is also shared and unattributed at the team level, especially **Pro plan** and **Additional Team Seats**, so project-attributed cost is only part of total Vercel spend

Source:

- [vercel-costs-mar14-apr14.csv](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/Infra-usage/vercel-costs-mar14-apr14.csv)

### 3.2 Measured Supabase usage in the current billing cycle

The supplied Supabase dashboard export states:

- organization is on the **Pro Plan**
- current billing cycle is **March 27, 2026 to April 21, 2026**
- **“You have not exceeded your Pro Plan quota in this billing cycle.”**

Current measured usage in that export:

| Metric | Usage |
|---|---|
| Storage Size | **54.654 / 100 GB** |
| Egress | **28.058 / 250 GB** |
| Cached Egress | **203.15 / 250 GB** |
| Monthly Active Users | **627 / 100,000** |
| Realtime Messages | **15,484 / 5,000,000** |
| Realtime Concurrent Peak Connections | **42 / 500** |
| Edge Function Invocations | **0 / 2,000,000** |

Compute-related usage shown in the export:

- **Small Compute Hours**: **293 hours** shown as **$6.04**
- **Micro Compute Hours**: **245 hours** shown as **$3.29**
- the same page also states that paid plans include **$10 in Compute Credits**

Interpretation:

- Supabase is currently **well inside plan** on the usage dimensions that typically trigger urgent migration conversations
- the strongest pressure signal in Supabase right now is **cached egress at 81% of included quota**, but it is still below limit
- storage, uncached egress, MAU, realtime, and edge function usage are all comfortably below plan ceilings
- based on the dashboard export alone, Supabase does **not** look like the immediate cost problem

Source:

- [Usage _ a47 projects _ Supabase.html](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/Infra-usage/Usage%20_%20a47%20projects%20_%20Supabase.html)

### 3.3 What the repo had already documented before these exports

The repo’s earlier internal cost references still matter because they describe where future pressure is expected to show up:

#### Worker and supporting infra

- Hostinger worker cost implied by internal planning:
  - Alibaba ECS at about **$25/mo**
  - described as only about **$13/mo more than Hostinger**
  - which implies Hostinger is roughly **$12/mo**
- GCP YouTube proxy is documented as roughly **$7/mo**

Source:

- [2026-03-02-video-pipeline-speed-and-alibaba-cloud-migration-brainstorm.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/brainstorms/2026-03-02-video-pipeline-speed-and-alibaba-cloud-migration-brainstorm.md)

#### Supabase storage overage during hackathon-scale video usage

Internal hackathon analysis estimated:

- likely Supabase storage/egress overage: **~$1**
- worst case documented in the same planning: **~$21**

Source:

- [hackathon.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/hackathon.md)
- [2026-03-13-byteplus-tos-migration-brainstorm.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/brainstorms/2026-03-13-byteplus-tos-migration-brainstorm.md)

#### Scale-modelled Supabase storage cost

The storage strategy brainstorm modeled Supabase storage at larger event scale:

| Scale | Supabase Cost Estimate |
|---|---|
| 1,000 users × 5 videos | within plan limits |
| 10,000 users × 5 videos | **~$380/mo overage** |
| 100,000 users × 5 videos | **~$3,300/mo** |

Equivalent Alibaba OSS/CDN modeling in the same doc estimates:

| Scale | Alibaba OSS/CDN Estimate |
|---|---|
| 1,000 users × 5 videos | **~$2.93/mo** |
| 10,000 users × 5 videos | **~$29.25/mo** |
| 100,000 users × 5 videos | **~$292.50/mo** |

Important caveat:

- these are **modeled** numbers from internal planning, not actual invoice exports

Source:

- [2026-03-11-video-storage-strategy-brainstorm.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/brainstorms/2026-03-11-video-storage-strategy-brainstorm.md)

### 3.4 What this cost evidence means now

The updated evidence suggests:

1. **The main app stack is not currently in cost distress**
   - measured Vercel app charges are real, but not extreme
   - measured Supabase usage is within plan across the main quota dimensions

2. **Current Vercel spend is driven more by delivery and build behavior than by backend heaviness**
   - build minutes and origin transfer dominate app-attributed Vercel cost
   - runtime CPU and function charges are comparatively modest

3. **The meaningful crossover risk still sits in media scale, not ordinary app hosting**
   - the modeled Alibaba advantage appears when video storage and media throughput become large and persistent
   - the current supplied usage does not show that the web app itself has outgrown Vercel + Supabase

4. **Alibaba remains a narrower storage/worker question, not yet a whole-platform question**
   - internal docs repeatedly support TOS as a selective cost lever
   - the measured exports do not yet establish a case for moving the whole product stack

---

## 4. What the Team’s Own Performance Analysis Says

The March 2 infrastructure brainstorm broke down video generation time like this:

| Component | Share of time |
|---|---|
| DashScope API wait | ~55% |
| BytePlus OmniHuman wait | ~20% |
| FFmpeg encoding | ~15% |
| Remotion bundle/render | ~10% |

The same doc’s explicit conclusion:

- **75% of total time is external API wait**
- code/runtime fixes save **35-70s** in one phase and **60-120s** in another
- Alibaba Cloud migration was expected to save only **5-15s** of latency

This is one of the most important findings in the repo.

It means:

- the worker is infra-heavy, yes
- but **migration alone is not the high-leverage fix**
- the highest-leverage actions are still:
  - code optimization
  - concurrency control
  - queueing and pipeline design

Source:

- [2026-03-02-video-pipeline-speed-and-alibaba-cloud-migration-brainstorm.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/brainstorms/2026-03-02-video-pipeline-speed-and-alibaba-cloud-migration-brainstorm.md)

---

## 5. Why Alibaba Does Not Yet Win for the Whole Platform

### Claim

Alibaba does **not** currently make sense as the default home for the whole application.

### Evidence

1. The app is structurally tied to Vercel and Supabase patterns
   - auth, DB, storage, app routes, cron orchestration, and deployment flow are already mature in this stack

2. Production on Vercel is healthy
   - **23/23** production deployments succeeded in the captured live deployment window

3. Cost pressure is concentrated in media paths
   - measured Vercel spend is concentrated in builds and transfer, not heavy runtime compute
   - measured Supabase usage remains inside plan limits
   - internal docs only model meaningful savings for storage and specialized worker placement
   - they do not show evidence that frontend/app hosting is the current spend bottleneck

4. Alibaba adds maintenance complexity
   - TOS endpoint mismatch issue
   - credential coupling issue between TOS and BytePlus keys
   - worker migration still leaves VM operations, PM2, backup, rollback, and GCP proxy management

Sources:

- [2026-04-07-vercel-usage-report.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/reports/2026-04-07-vercel-usage-report.md)
- [2026-04-07-alibaba-cloud-infra-cost-and-maintenance-ideation.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/ideation/2026-04-07-alibaba-cloud-infra-cost-and-maintenance-ideation.md)
- [byteplus-tos-video-storage-endpoint-mismatch.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/solutions/integration-issues/byteplus-tos-video-storage-endpoint-mismatch.md)
- [262-complete-p2-tos-credential-fallback-coupling.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/todos/262-complete-p2-tos-credential-fallback-coupling.md)

---

## 6. When Alibaba Would Start Making More Sense

Alibaba begins to make more sense under these conditions:

### 6.1 Worker-heavy future state

If the business shifts toward:

- always-on worker fleets
- sustained video volume
- high media egress
- GPU needs
- private networking between compute and storage

then Alibaba becomes more compelling for the **worker/media side**.

### 6.2 Storage-heavy future state

If video retention and playback scale well beyond the current event profile, the internal storage models already suggest Alibaba-style object storage can become materially cheaper than staying on Supabase storage forever.

### 6.3 Infra team maturity

Alibaba only wins cleanly if the team is ready to own:

- VM lifecycle
- networking and firewalling
- secrets rotation
- monitoring and alerting
- disk and instance management
- rollback and high availability

Without that, lower infra unit cost can be erased by higher operating cost.

### 6.4 The likely crossover point for A47

The evidence today suggests the crossover is **not**:

- “when we need a better web host”

It is more likely:

- “when video throughput, media storage, or worker operations dominate engineering pain and cloud spend”

---

## 7. Recommended Position for Engineering Leadership

### Recommendation

Adopt a **selective Alibaba strategy**, not a full migration strategy.

### Suggested policy

1. **Keep Vercel + Supabase for the product app**
   - It remains a good fit for app delivery, auth, data, and iteration speed.

2. **Treat the media worker as the infra decision surface**
   - This is where infra complexity and future cost concentration actually live.

3. **Prefer storage-first Alibaba adoption over compute-first adoption**
   - The internal evidence for TOS is stronger than the evidence for moving the worker to ECS immediately.

4. **Do not move compute before packaging the worker properly**
   - containerization, scripted deploys, health checks, and better rollback should come before any infrastructure relocation

5. **Instrument actual cost before making a strategic migration**
   - the Vercel and Supabase exports are a strong start
   - the remaining gap is cross-vendor allocation, especially:
     - Hostinger
     - GCP proxy
     - BytePlus / Alibaba
     - shared Vercel base costs versus project-attributed costs

---

## 8. Immediate Next Steps

### High-value next steps

1. Produce a 30-day actual infra spend table
   - by vendor
   - by workload
   - combining the supplied Vercel and Supabase exports with Hostinger, GCP, and BytePlus / Alibaba bills

2. Instrument the video pipeline for:
   - queue delay
   - worker CPU saturation
   - upload time
   - storage egress
   - provider wait time

3. Package the worker for provider-agnostic deployment
   - reduce the hidden ops tax before revisiting cloud placement

4. If leadership wants a low-risk Alibaba move, evaluate **TOS only**
   - not full-stack migration
   - not frontend migration

---

## 9. Remaining Data Gaps

The memo is stronger now because it includes current-cycle Vercel and Supabase usage evidence. To turn it into a finance-grade TCO comparison, the biggest remaining gaps are:

1. Last 3 months of **Vercel invoices**
   - especially to reconcile shared charges like **Pro** and **Additional Team Seats**
2. Last 3 months of **Supabase invoices**
   - mainly to confirm how compute credits and any non-usage fees landed on the bill
3. Current **Hostinger VPS plan price**
4. Current **GCP proxy monthly cost**
5. Current **BytePlus / Alibaba monthly credits used vs billed**
6. Approximate monthly counts for:
   - video generations
   - image generations
   - average retained video storage
   - monthly video playback/download volume

With those added, this can become a proper cross-vendor spend threshold memo rather than an engineering-led infrastructure recommendation.

---

## Sources

### Internal

- [README.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/README.md)
- [CLAUDE.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/CLAUDE.md)
- [VIDEO-PIPELINE.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/VIDEO-PIPELINE.md)
- [worker/scale.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/worker/scale.md)
- [vps-backup-and-rollback.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/guides/vps-backup-and-rollback.md)
- [2026-03-28-platform-activity-report.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/reports/2026-03-28-platform-activity-report.md)
- [2026-04-07-vercel-usage-report.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/reports/2026-04-07-vercel-usage-report.md)
- [vercel-costs-mar14-apr14.csv](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/Infra-usage/vercel-costs-mar14-apr14.csv)
- [Usage _ a47 projects _ Supabase.html](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/Infra-usage/Usage%20_%20a47%20projects%20_%20Supabase.html)
- [2026-03-02-video-pipeline-speed-and-alibaba-cloud-migration-brainstorm.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/brainstorms/2026-03-02-video-pipeline-speed-and-alibaba-cloud-migration-brainstorm.md)
- [2026-03-11-video-storage-strategy-brainstorm.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/brainstorms/2026-03-11-video-storage-strategy-brainstorm.md)
- [2026-03-13-byteplus-tos-migration-brainstorm.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/brainstorms/2026-03-13-byteplus-tos-migration-brainstorm.md)
- [hackathon.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/hackathon.md)
- [2026-04-07-alibaba-cloud-infra-cost-and-maintenance-ideation.md](/Users/leongshiwei/SWs_Stuff/04_Career/A47/a47-newsroom-platform-shiwei/docs/ideation/2026-04-07-alibaba-cloud-infra-cost-and-maintenance-ideation.md)

### External pricing references

- Vercel functions pricing: https://vercel.com/docs/functions/usage-and-pricing
- Vercel pricing: https://vercel.com/pricing
- Supabase pricing: https://supabase.com/pricing
- Alibaba Function Compute billing: https://www.alibabacloud.com/help/en/functioncompute/product-billing
- Alibaba OSS pricing: https://www.alibabacloud.com/en/product/oss/pricing
