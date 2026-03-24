# A47 Media Workbench — AWS Infrastructure Migration Design

**Date:** 2026-03-13
**Status:** Draft
**Approach:** Modular Monolith + Event-Driven Workers (Approach A)
**Migration Strategy:** New environment build, then cutover (Option C)

---

## 1. Overview

Migrate A47 Media Workbench from a multi-provider setup (Vercel, Supabase, Hostinger VPS, n8n, GCP) to a consolidated AWS infrastructure designed for scale and reliability.

### Goals

- Consolidate core infrastructure onto AWS (compute, database, storage, auth, CI/CD, monitoring)
- Introduce proper CI/CD pipelines with checks and branch protection
- Replace fragile in-memory job queues with durable event-driven processing
- Enable auto-scaling for both web and worker tiers
- Implement production-grade security, networking, and observability
- Keep specialized external AI providers as-is (OpenRouter, DashScope, BytePlus, ElevenLabs)

### Non-Goals

- Full microservices decomposition (modular monolith with future extraction path)
- Multi-region deployment (single region to start)
- Replacing AI providers with AWS Bedrock

### Current State

| Component | Provider | Issue |
|-----------|----------|-------|
| Frontend + API | Vercel | No CI/CD, no checks, no staging |
| Database + Auth | Supabase | Vendor lock-in on RLS, limited scaling control |
| File Storage | Supabase Storage (10+ buckets) | Fragmented, tightly coupled to Supabase |
| Video Worker | Hostinger KVM2 VPS | In-memory queue, no auto-scaling, single instance |
| Image Generation | n8n on Hostinger | Separate system to maintain, webhook/callback complexity |
| YouTube Proxy | GCP Compute | Yet another provider |
| Cron | Vercel Cron | Limited, coupled to Vercel |

---

## 2. Network & Entry Point

```
Internet → Route 53 (DNS) → CloudFront (CDN)
                                ├→ /api/* → ALB → ECS Fargate
                                ├→ /_next/static/* → S3 (cached at edge)
                                └→ /media/* → S3 (user-generated content)
```

- **Route 53** for DNS with health-check-based failover and ACM SSL certs
- **CloudFront** in front of everything — single domain, single entry point
  - Static assets served from S3 at edge
  - API requests forwarded to ALB
  - Media assets served from S3 with content-type-based cache policies
- **ALB** routes to Fargate with health checks and HTTPS termination
  - **Idle timeout must be set to 300 seconds** (default 60s) — content generation and storyboard API routes make long-running AI calls (30-120s). The default 60s ALB timeout would kill these requests. This replaces Vercel's `maxDuration` export pattern.
  - **Stripe webhook note:** ALB must preserve raw request body for `/api/webhook/stripe` — Stripe HMAC signature verification requires the unmodified body. ALB does not modify request bodies by default, so this works out of the box, but must be verified during testing.
- **Auto-scaling** on Fargate: min 1, max 10 tasks, based on CPU/memory

**Estimated cost:** ~$30-50/mo

---

## 3. Compute — Application Tier

```
ECS Fargate Cluster
  └→ Service: "a47-web" (Next.js modular monolith)
        ├→ Task: 0.5 vCPU / 1GB RAM (scales to 1 vCPU / 2GB)
        ├→ Container: next start
        └→ Auto-scaling: CPU > 70% scale out, CPU < 30% scale in
```

### Internal Module Structure

The application is a single deployable unit with clearly separated internal modules:

| Module | Responsibility |
|--------|---------------|
| `articles` | Article management, search, scraping |
| `content` | Wizard, angles, storyboards, generation |
| `carousel` | Carousel generation, editing, image gen dispatch |
| `video` | Video job dispatch, status polling |
| `audio` | TTS, podcast generation |
| `automations` | Scheduling, execution pipeline |
| `social` | OAuth flows, posting to platforms |
| `brand` | Lenses, brand kits, templates |
| `billing` | Credits, Stripe integration |

Modules communicate through well-defined function interfaces, not by reaching into each other's database tables directly. Any module can be extracted into its own service later when pain justifies it.

### Shared Infrastructure Layer

All modules share:
- Aurora client (database)
- S3 client (file storage)
- SQS producer (job dispatch)
- Cognito client (auth)
- CloudWatch client (logging/metrics)

**Estimated cost:** ~$15-30/mo (1 task baseline)

---

## 4. Compute — Worker Tier

```
EC2 Auto Scaling Group ("a47-media-workers")
  ├→ Instance: c6i.xlarge (4 vCPU, 8GB RAM)
  ├→ Spot instances with on-demand fallback
  ├→ Min: 0, Max: 3, Desired: 0 (scales to zero)
  └→ Scale trigger: SQS queue depth
```

### Worker Capabilities

- Node.js + FFmpeg + Remotion + Chromium
- Polls SQS for jobs
- Per-job isolated working directory (`/tmp/a47-worker-{jobId}/`)
- Uploads results to S3
- Updates job status in Aurora
- Sends completion events to EventBridge

### Pre-baked AMI

- Node.js 24, FFmpeg (with codecs), Chromium, worker application code
- Remotion webpack bundle is built at first job execution and cached on disk (existing `bundle-cache.ts` mechanism) — saves 15-30s on subsequent renders. The AMI does NOT pre-bake the bundle because it depends on application code which changes per deploy
- Instances ready in ~60 seconds (no install-on-boot)

### SQS Queues

| Queue | Purpose | Visibility Timeout | DLQ Retries |
|-------|---------|-------------------|-------------|
| `a47-video-jobs` | Video generation | 30 minutes | 2 |
| `a47-image-jobs` | Carousel/infographic image gen (external GPU) | 15 minutes | 3 |
| `a47-audio-jobs` | TTS synthesis | 5 minutes | 3 |

All queues have dead letter queues for failed jobs.

### Improvements Over Current Setup

| Aspect | Current (Hostinger VPS) | New (EC2 ASG + SQS) |
|--------|------------------------|----------------------|
| Queue | In-memory (lost on restart) | SQS (durable) |
| Concurrency | 1 job at a time | Multiple instances, parallel |
| Scaling | Manual VPS upgrade | Auto-scale 0→3 on demand |
| Cost | ~$15/mo always-on | ~$0 idle, ~$0.06/hr active |
| Failure recovery | Job lost | Auto-retry + DLQ |

**Estimated cost:** $0/mo idle, ~$50-100/mo with moderate usage (spot pricing)

---

## 5. Database & Auth

### Aurora Serverless v2 (PostgreSQL 15+)

**Version note:** The Aurora PostgreSQL version must match or exceed Supabase's current version to avoid migration issues. Check Supabase's PostgreSQL version before provisioning (`SELECT version();`). Aurora supports PostgreSQL 13-16.

```
Cluster: "a47-production"
  ├→ Writer instance (primary)
  ├→ Reader instance (auto-added when needed)
  ├→ ACU range: 0.5 → 16
  ├→ Storage: auto-scales 10GB → 128TB
  └→ VPC-only access
```

#### Schema-Level Separation

Logical separation within a shared database (not separate databases):

| Schema | Tables |
|--------|--------|
| `public` | publishers, news, runs, artifacts, lenses, lens_versions, saved_articles, format_specs |
| `content` | content_outputs, content_output_posts, carousel_copy, carousel_structure, templates, user_templates |
| `media` | video_types, presenters, tts_voices, cloned_voices, ai_video_generations, podcast_episodes, podcast_episode_articles, social_uploads |
| `automation` | automations, notifications, scheduled jobs |
| `brand` | brand_kits, brand_documents (with pgvector embeddings — see note below) |
| `billing` | credits, stripe_events |

**pgvector note:** The codebase uses Supabase's `pgvector` extension for RAG/vector search on brand documents (`/src/lib/rag/vector-store.ts`). Aurora PostgreSQL supports `pgvector` — it must be explicitly enabled on the cluster via `shared_preload_libraries`. Vector indexes and embedding columns will migrate via `pg_dump`/`pg_restore` without modification.

#### Connection Management

- **RDS Proxy** for connection pooling — critical for Fargate where tasks scale up/down
- **IAM authentication** — no hardcoded database passwords

#### Backup & Recovery

- Continuous backups with point-in-time recovery (35-day retention)
- Cluster snapshots before migrations
- Cross-region snapshot copy for disaster recovery

#### Migration from Supabase

- `pg_dump` / `pg_restore` for schema + data
- RLS policies → application-level authorization
- Supabase Storage URL references → S3 URLs (batch migration)

### Amazon Cognito

```
User Pool: "a47-users"
  ├→ Email/password sign-up
  ├→ JWT tokens for API auth
  ├→ User attributes: publisher_id, role
  └→ Hosted UI or custom UI via Cognito SDK
```

#### Authorization Pattern

- Middleware extracts Cognito JWT → validates → attaches user to request
- Application-level checks replace Supabase RLS: `WHERE publisher_id = :currentUserId`
- Service-level operations skip user check (same as `createServiceClient()` today)
- OAuth tokens (YouTube, Meta, TikTok) stored encrypted in Aurora

**Estimated cost:** ~$45-80/mo (Aurora ~$43 min, RDS Proxy ~$15, Cognito free <50K MAU)

---

## 6. Storage & CDN

### S3 Buckets

| Bucket | Access | Contents |
|--------|--------|----------|
| `a47-media-assets` | Public via CloudFront | `/images/carousel/`, `/images/infographic/`, `/images/uploads/`, `/images/hero/`, `/videos/pipeline/`, `/videos/ai/`, `/audio/`, `/avatars/profile/`, `/avatars/brand/` |
| `a47-templates` | Private (signed URLs) | `/figma/{userId}/{templateId}/` |
| `a47-internal` | Private (no public) | `/worker-logs/`, `/backups/`, `/brand-documents/` |

Consolidated from 10+ Supabase buckets to 3 with prefix-based organization.

#### Supabase Bucket → S3 Prefix Mapping

| Supabase Bucket | S3 Bucket | S3 Prefix |
|----------------|-----------|-----------|
| `ai-generated-images` | `a47-media-assets` | `/images/carousel/` and `/images/infographic/` |
| `ai-generated-images/uploads/` | `a47-media-assets` | `/images/uploads/{userId}/` |
| `image_automation` | `a47-media-assets` | `/images/carousel/{runId}/` |
| `hero-images` | `a47-media-assets` | `/images/hero/` |
| `videos` | `a47-media-assets` | `/videos/pipeline/` |
| `ai_videos` | `a47-media-assets` | `/videos/ai/{userId}/` |
| `audio-files` | `a47-media-assets` | `/audio/{userId}/` |
| `profile-avatars` | `a47-media-assets` | `/avatars/profile/{userId}/` |
| `avatars` (brand kit) | `a47-media-assets` | `/avatars/brand/{userId}/` |
| `figma_templates` | `a47-templates` | `/figma/{userId}/{templateId}/` |
| `video_logs` | `a47-internal` | `/worker-logs/` |
| `brand-documents` | `a47-internal` | `/brand-documents/{userId}/` |

During migration, all stored Supabase URLs in Aurora (carousel_copy, content_outputs, etc.) must be batch-updated to the new S3/CloudFront URLs.

### Lifecycle Rules

- **Intelligent-Tiering** on `/videos/` — auto-moves cold videos to cheaper storage
- **90-day expiry** on `/tmp/` prefix — intermediate processing files
- **30-day transition to Glacier** on `a47-internal`

### Access Patterns

- **Public assets:** CloudFront → S3 (users never hit S3 directly)
- **Uploads:** App generates pre-signed S3 URLs → client uploads directly to S3
- **Private assets:** App generates short-lived signed CloudFront URLs
- **Worker outputs:** Worker uploads directly to S3 with IAM role

### CloudFront Cache Behaviors

| Path | Origin | Cache |
|------|--------|-------|
| `/_next/static/*` | S3 | 365 days (hashed filenames) |
| `/media/*` | S3 | 7 days images, 1 day video/audio |
| `*` (default) | ALB | No cache (pass-through) |

**Estimated cost:** ~$5-20/mo

---

## 7. Event-Driven Architecture

### EventBridge

#### Scheduled Rules (replaces Vercel Cron)

| Rule | Schedule | Action |
|------|----------|--------|
| `automation-scheduler` | Every 1 minute | Lambda: query due automations → dispatch to SQS |
| `stale-job-cleanup` | Every 15 minutes | Lambda: fail stuck jobs >30 min |
| `daily-metrics` | Every 24 hours | Lambda: aggregate usage stats |

#### Application Events (bus: "a47-events")

| Event | Consumer |
|-------|----------|
| `content.generation.requested` | SQS → content pipeline |
| `video.generation.requested` | SQS → video worker |
| `image.generation.requested` | SQS → EC2 worker → external GPU API |
| `audio.generation.requested` | SQS → Lambda → DashScope/ElevenLabs (< 5 min) |
| `content.generation.completed` | Lambda → update status, notify |
| `video.generation.completed` | Lambda → update status, upload S3 |
| `social.post.requested` | SQS → post to platforms |
| `credits.consumed` | Lambda → decrement credits |

#### Event Schema

```json
{
  "source": "a47.content",
  "detail-type": "video.generation.requested",
  "detail": {
    "jobId": "uuid",
    "userId": "uuid",
    "runId": "uuid",
    "payload": { }
  }
}
```

### Processing Flow — Video Generation

1. User clicks "Generate Video"
2. Next.js API validates request, deducts credits
3. Inserts job row in Aurora (status: `pending`)
4. Publishes `video.generation.requested` to EventBridge
5. Returns jobId to client immediately
6. EventBridge routes → SQS `a47-video-jobs`
7. EC2 worker polls SQS, picks up job
8. Updates Aurora status → `processing`
9. Runs pipeline (script expand → TTS → I2V → FFmpeg → Remotion)
10. Uploads final video to S3
11. Publishes `video.generation.completed` to EventBridge
12. Lambda updates Aurora → `completed`, stores S3 URL
13. Client polls `GET /api/video/{jobId}` → returns status + URL

### Processing Flow — Image Generation (replaces n8n)

1. Content generation produces `carousel_copy`
2. Publishes `image.generation.requested` per slide to EventBridge
3. EventBridge → SQS `a47-image-jobs`
4. EC2 worker picks up job, calls external GPU API (Alibaba PAI-EAS / RunPod) with ComfyUI payload
5. Polls external API for completion (may take 5-15 min — too long for Lambda's 15-min limit with safety margin)
6. Downloads result → uploads to S3
7. Publishes `image.generation.completed`
8. Completion Lambda updates `carousel_copy` with S3 URLs
9. Client polls for image progress (same UX as today)

### What This Eliminates

- n8n webhooks and callbacks → SQS + EventBridge events
- Fire-and-forget fetch calls → durable SQS messages
- In-memory job queue on VPS → SQS (never loses a job)
- Vercel cron → EventBridge scheduled rules
- Polling with `callbackSecret` → event-driven completion notifications

**Estimated cost:** ~$5-15/mo

---

## 8. CI/CD Pipeline

### GitHub Actions

#### On Pull Request (`ci.yml`)

1. Checkout code
2. Install dependencies (`npm ci`, cached `node_modules`)
3. Lint (`eslint`)
4. Type check (`tsc --noEmit`)
5. Build (`next build`)
6. Build Docker image (validates containerization)

All steps must pass before merge is allowed.

#### On Merge to Main (`deploy.yml`)

1. Build Docker image (multi-stage: install → build → production)
2. Push to ECR (tagged: git SHA + `latest`)
3. Update ECS task definition with new image
4. Deploy ECS service (rolling update — new task starts, health check, old task drains)
5. Build worker AMI via Packer (only if `worker/` changed — detected via `paths` filter in GitHub Actions workflow or `git diff --name-only` check)
6. Update ASG launch template
7. Post deploy notification (optional)

#### Branch Protection

- Require CI to pass before merge
- Require 1 approval (when team grows)
- No direct pushes to main

### Docker

```dockerfile
# Multi-stage build
FROM node:24-slim AS deps     # Install dependencies
FROM node:24-slim AS builder  # next build
FROM node:24-slim AS runner   # next start (production, ~200MB)
```

### Rollback

- **Automatic:** ECS rolls back if new task fails health checks
- **Manual:** Re-deploy previous ECR image tag

### ECR Lifecycle

- Keep last 10 images
- Expire untagged after 7 days

### Secrets

- All secrets in AWS Secrets Manager (not `.env` files, not in Docker images)
- ECS tasks and EC2 instances pull secrets at runtime via IAM roles

**Estimated cost:** ~$5-10/mo

---

## 9. Monitoring & Observability

### CloudWatch Logs

| Log Group | Source | Retention |
|-----------|--------|-----------|
| `/ecs/a47-web` | Next.js app | 30 days |
| `/ec2/a47-worker` | Video worker | 30 days |
| `/lambda/a47-*` | Lambda functions | 30 days |
| `/aurora/a47-production` | Slow queries, errors | 30 days |

After 30 days, auto-archived to S3 for long-term storage.

### Dashboards

**"A47 Operations"** — is anything broken?
- ECS: CPU, memory, task count, request count
- Aurora: ACU utilization, connections, query latency
- SQS: queue depth, messages in flight, DLQ count
- EC2 workers: instance count, CPU, job processing time
- S3/CloudFront: bandwidth, cache hit ratio, error rates

**"A47 Business"** — is the product working?
- Content generations per hour/day
- Video jobs completed vs failed
- Average generation time by format
- Active users
- Credit consumption rate

### Alarms (SNS → email/Slack)

| Severity | Condition |
|----------|-----------|
| CRITICAL | ECS task count = 0 |
| CRITICAL | Aurora ACU > 12 for 10 min |
| CRITICAL | DLQ message count > 0 |
| CRITICAL | 5xx error rate > 5% for 5 min |
| WARNING | SQS queue depth > 50 |
| WARNING | ECS CPU > 80% for 5 min |
| WARNING | Aurora connections > 80% max |
| WARNING | S3 4xx error rate spike |
| INFO | Deployment completed |
| INFO | Worker auto-scaled |

### Custom Application Metrics

- `a47.content.generation.duration` (by format)
- `a47.video.pipeline.duration` (by stage)
- `a47.ai.api.latency` (by provider)
- `a47.ai.api.errors` (by provider)
- `a47.credits.consumed` (by user, format)

**Estimated cost:** ~$10-25/mo

---

## 10. Security & Networking

### VPC ("a47-production")

```
Public Subnets (2 AZs):
  ├→ ALB
  └→ NAT Gateway

Private Subnets (2 AZs):
  ├→ ECS Fargate tasks
  ├→ EC2 worker instances
  ├→ Lambda functions (VPC-attached)
  └→ RDS Proxy + Aurora
```

### Security Groups

| Group | Inbound | From |
|-------|---------|------|
| `alb-sg` | 443 | CloudFront managed prefix list only |
| `app-sg` | 3000 | `alb-sg` only |
| `worker-sg` | None | Outbound only |
| `db-sg` | 5432 | `app-sg` + `worker-sg` + `lambda-sg` |
| `lambda-sg` | None | Outbound to `db-sg` + internet |

### Secrets Manager

| Secret | Contents |
|--------|----------|
| `a47/database/credentials` | Aurora connection (auto-rotated) |
| `a47/api/openrouter` | OPENROUTER_API_KEY |
| `a47/api/dashscope` | DASHSCOPE_API_KEY |
| `a47/api/byteplus` | BYTEPLUS_AK, SK, MODELARK_KEY |
| `a47/api/elevenlabs` | ELEVENLABS_API_KEY |
| `a47/api/stripe` | STRIPE_SECRET_KEY, WEBHOOK_SECRET |
| `a47/api/pexels` | PEXELS_API_KEY |
| `a47/social/youtube` | CLIENT_ID, CLIENT_SECRET |
| `a47/social/meta` | APP_ID, APP_SECRET |
| `a47/social/tiktok` | CLIENT_KEY, CLIENT_SECRET |

### IAM Roles (Least Privilege)

| Role | Access |
|------|--------|
| `a47-web-task-role` | Aurora (RDS Proxy), S3 (media + templates), SQS (send), EventBridge (put), Secrets (api/*, social/*), CloudWatch, Cognito |
| `a47-worker-role` | Aurora (RDS Proxy), S3 (media + internal), SQS (receive/delete), EventBridge (put), Secrets (api/* only), CloudWatch |
| `a47-lambda-role` | Aurora (RDS Proxy), S3 (media), SQS (receive/delete), EventBridge (put), CloudWatch |

**Estimated cost:** ~$35-40/mo (NAT Gateway ~$32, Secrets Manager ~$3-5)

---

## 11. Cost Summary

| Component | Low (current) | Medium (growth) | High (scale) |
|-----------|--------------|-----------------|--------------|
| CloudFront + Route 53 | $10 | $25 | $60 |
| ALB | $20 | $25 | $35 |
| ECS Fargate (web) | $15 | $45 | $120 |
| EC2 Workers (spot) | $5 | $50 | $200 |
| Aurora Serverless v2 | $45 | $80 | $200 |
| RDS Proxy | $15 | $15 | $30 |
| S3 Storage | $5 | $15 | $50 |
| SQS + EventBridge | $2 | $5 | $15 |
| Lambda | $1 | $5 | $15 |
| Cognito | $0 | $0 | $0 |
| NAT Gateway | $32 | $35 | $45 |
| CloudWatch | $10 | $20 | $40 |
| Secrets Manager | $3 | $5 | $5 |
| ECR | $1 | $2 | $5 |
| **Total** | **~$165** | **~$325** | **~$820** |

Current multi-provider cost: ~$80/mo. The increase buys: durable job queues, auto-scaling, zero-downtime deployments, CI/CD, monitoring, proper security, and an architecture that handles 10x growth.

---

## 12. Migration Strategy

**Approach:** Build new AWS environment from scratch, then cut over (Option C).

### Phase 1 — Foundation

- Set up VPC, subnets, security groups, NAT Gateway
- Provision Aurora Serverless v2 cluster
- Set up Cognito user pool
- Create S3 buckets + CloudFront distribution
- Set up ECR repositories
- Configure Secrets Manager

### Phase 2 — Application

- Dockerize Next.js app
- Replace Supabase client with Aurora (pg/Drizzle/Prisma) + Cognito SDK
- Replace Supabase Storage calls with S3 SDK
- Implement SQS job dispatch (replacing direct worker calls and n8n webhooks)
- Set up ECS Fargate service behind ALB
- Deploy worker to EC2 with SQS polling

### Phase 3 — CI/CD & Observability

- GitHub Actions workflows (ci.yml, deploy.yml)
- Branch protection rules
- CloudWatch dashboards and alarms
- Custom application metrics

### Phase 4 — Data Migration & Cutover

- Migrate Supabase PostgreSQL data to Aurora (including pgvector indexes)
- Migrate Supabase Auth users to Cognito (password hashes cannot be migrated — users will need password reset on first login, or use a custom migration Lambda that validates against old hashes during a transition period)
- Migrate Supabase Storage files to S3 (batch script: iterate buckets → download → upload with new key structure per mapping in Section 6)
- Batch-update all stored Supabase URLs in Aurora to new S3/CloudFront URLs
- **Update social OAuth callback URLs** — Instagram, LinkedIn, X/Twitter, YouTube, Meta callback URIs must be updated in each platform's developer console to point to the new domain/infrastructure before cutover
- Update DNS (Route 53) to point to new infrastructure
- Monitor for 48 hours, then decommission old providers

### Infrastructure Cost Optimization

- **VPC Endpoints for S3 and ECR** (Gateway endpoints, free) — worker instances upload large video files (8-100MB) to S3. Without a VPC endpoint, this traffic goes through the NAT Gateway at $0.045/GB. With a VPC endpoint, S3 traffic is free. Same for ECR image pulls.
- **VPC Endpoint for Secrets Manager** (Interface endpoint, ~$7/mo) — optional, only if secrets access volume is high

---

## 13. External Dependencies (Unchanged)

These specialized providers remain external:

| Provider | Service | Why |
|----------|---------|-----|
| OpenRouter | AI (Claude, Grok, Llama) | No AWS equivalent for full model range |
| DashScope (Alibaba) | TTS, T2I | Specialized models (Qwen3-TTS, Wan 2.6) |
| BytePlus | OmniHuman, Seedance | Proprietary video models |
| ElevenLabs | TTS (optional) | Specialized voice synthesis |
| Alibaba/RunPod | ComfyUI GPU | Serverless GPU compute (replaces Figma VPS ComfyUI) |
| HeyGen | Video generation (scripts, avatars) | Proprietary API for video with avatars |
| Stripe | Billing | Industry standard, no reason to change |
| YouTube/Meta/TikTok/Instagram/LinkedIn/X | Social APIs | Platform-specific, no alternative |

#### Services Absorbed Into AWS

| Current Service | Current Host | Absorbed Into |
|----------------|-------------|---------------|
| Figma template rendering | Hostinger VPS (`72.62.254.27:8200`) | EC2 worker tier (same instances handle template conversion + video) |
| YouTube proxy (yt-dlp) | GCP Compute (`136.113.202.246:3200`) | EC2 worker tier (yt-dlp installed in AMI, proxy logic folded into worker) |
| n8n image generation | Hostinger (`n8n.srv1078519.hstgr.cloud`) | Eliminated — replaced by SQS + EC2 worker calling external GPU API |

---

## 14. Future Evolution Path

When pain justifies it, modules can be extracted:

1. **Content Engine** → separate Fargate service (when AI generation load dominates)
2. **Social Posting** → separate Lambda-based service (when posting volume grows)
3. **DynamoDB** → add for job state, rate limiting, session cache (when needed)
4. **Multi-region** → Aurora Global Database + CloudFront multi-origin (when user base is global)
5. **EKS** → migrate Fargate to Kubernetes (when team/service count justifies orchestration)
