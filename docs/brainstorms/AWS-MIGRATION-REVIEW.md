# AWS Migration Architectural Review

**Date**: February 19, 2026
**Status**: Deferred — address specific gaps incrementally
**Reviewer**: Architecture Review (Claude)

---

## Executive Summary

Assessment of migrating the A47 Media Workbench from Vercel + Supabase to AWS. **Recommendation: Stay on current stack and address infrastructure gaps incrementally.** The migration cost (4-6 weeks) exceeds the current pain; targeted fixes solve immediate issues without splitting development focus.

---

## Current Architecture

| Component | Current Provider | Notes |
|---|---|---|
| App hosting | Vercel (serverless) | Next.js 14 App Router |
| Database | Supabase PostgreSQL | RLS on all tables, triggers for image uploads |
| Auth | Supabase Auth | Email/password, JWT cookies, PKCE, `@supabase/ssr` |
| File storage | Supabase Storage | 5 buckets (avatars, figma_templates, A47, audio-files, infographics) |
| Cron | Vercel Cron (`vercel.json`) | Every 5 min → `/api/automation/execute` |
| Analytics | `@vercel/analytics` | Vercel-proprietary |
| Edge middleware | Vercel Edge Network | Auth session validation on every request |
| LLM | OpenRouter (Claude Sonnet 4.5, Grok 4.1 Fast) | HTTPS REST, bearer token |
| TTS | DashScope (Qwen3-TTS) | HTTPS REST, bearer token |
| Graphic generation | n8n (external hosted) | Fire-and-forget webhook + callback |
| Figma backend | Bare IP `72.62.254.27:8200` | Plain HTTP, no TLS |
| Image scraper | Bare IP `72.60.237.157:5002` | Plain HTTP, no TLS |

---

## AWS Equivalents

| Current | AWS Equivalent | Migration Complexity |
|---|---|---|
| Vercel hosting | App Runner, ECS Fargate, or Amplify | Medium |
| Vercel Cron | EventBridge Scheduler + Lambda | Low |
| Supabase PostgreSQL | Amazon RDS PostgreSQL | High (triggers, RLS policies) |
| Supabase Auth | Amazon Cognito (or keep Supabase) | Very High |
| Supabase Storage | Amazon S3 + CloudFront | Medium |
| Supabase DB triggers | RDS triggers or EventBridge Pipes | Medium |
| Vercel Edge Middleware | CloudFront Functions / Lambda@Edge | Medium |
| `@vercel/analytics` | CloudWatch RUM or third-party | Low |
| Bare-metal services | ECS Fargate behind ALB + TLS | Medium |
| n8n (external) | Step Functions, or self-host n8n on ECS | High |

---

## What AWS Would Improve

### 1. Execution Timeouts
The `/api/automation/execute` cron performs 3+ sequential LLM calls (estimated 30-90s per automation). Vercel caps function execution at 10s (Hobby) / 60s (Pro). AWS Lambda allows 15 minutes; ECS has no limit.

### 2. Background Job Infrastructure
Currently a single cron endpoint with no queueing, retry logic, or dead-letter handling. AWS Step Functions or SQS + Lambda provides proper orchestration, retries, and observability.

### 3. Security Posture of Internal Services
The Figma backend and image scraper run on plain HTTP bare IPs. Containerizing on ECS behind an ALB with TLS would improve security significantly.

### 4. Cost Predictability at Scale
If usage grows, AWS reserved pricing can beat Vercel Pro at higher volumes.

---

## What AWS Would Cost

### 1. Massive Migration Effort (4-6 Weeks)
Replacing Supabase Auth, Storage, Realtime, triggers, Vercel Cron, analytics, and Edge Middleware is not a port — it's a partial rewrite of core infrastructure.

### 2. Operational Overhead
Vercel + Supabase is fully managed. AWS means owning: VPCs, security groups, IAM policies, RDS backups, ECS task definitions, CloudWatch alarms, certificate management.

### 3. Developer Experience Regression
Vercel provides preview deployments, instant rollbacks, zero-config HTTPS. AWS Amplify/App Runner approximate this but are less polished for Next.js specifically.

### 4. Split Brain Risk
Keeping Supabase for some services while hosting on AWS creates split infrastructure that's harder to debug and monitor holistically.

---

## Architectural Risks

### Deep Supabase Coupling
The app uses Supabase Auth (cookies, middleware, PKCE), Storage (signed URLs, bucket triggers), and RLS extensively. Replacing these with Cognito + S3 + custom auth middleware is a rewrite, not a port.

### No Infrastructure-as-Code
Zero Terraform, CDK, or CloudFormation exists in the repo. Building AWS infra from scratch without IaC adds significant risk and makes the environment hard to reproduce.

### Premature Optimization
The platform is in active feature development (audio pipeline just shipped, automation logic is new). Migrating infrastructure mid-feature-development splits attention and slows delivery.

### Critical Security Issue (Fix Regardless)
The Figma backend at `72.62.254.27:8200` receives `SUPABASE_SERVICE_ROLE_KEY` in plain HTTP request bodies. This is a critical security vulnerability independent of hosting platform.

---

## Recommendation

### Short Term (Now) — Stay on Vercel + Supabase

| Action | Impact |
|---|---|
| Upgrade Vercel to Pro | 60s function timeout for automation cron |
| Add TLS to Figma backend and image scraper | Reverse proxy (Caddy/nginx) with Let's Encrypt |
| Stop passing `SERVICE_ROLE_KEY` in HTTP bodies | Let Figma backend hold its own credentials; use a shared secret for auth |
| Adopt Inngest or Trigger.dev for automation pipeline | Proper retries, observability, long-running tasks on Vercel |

### Medium Term (Users + Revenue)

| Action | Impact |
|---|---|
| Move automation pipeline to AWS Step Functions + Lambda | Proper orchestration for multi-step AI workflows |
| Containerize Figma backend and scraper on ECS Fargate | Managed containers with ALB, TLS, auto-scaling |
| Keep Supabase for auth, DB, and storage | Migration cost not justified; Supabase works well |

### Long Term (At Scale)

| Trigger | Action |
|---|---|
| Monthly Vercel bill > $100 | Evaluate full AWS hosting |
| Enterprise compliance needed (SOC2, HIPAA) | Plan full migration with IaC (CDK), CI/CD, dedicated platform engineer |
| Supabase limits become blockers | Migrate to RDS + Cognito + S3 |

---

## Architecture Decision Record

| Field | Value |
|---|---|
| **Decision** | Defer full AWS migration; address specific infrastructure gaps incrementally |
| **Status** | Accepted |
| **Context** | Early-stage platform with active feature development, small team, deep Supabase coupling |
| **Rationale** | Migration cost (4-6 weeks) exceeds current infrastructure pain; targeted fixes solve immediate issues |
| **Trade-offs** | Accepts Vercel/Supabase vendor lock-in in exchange for development velocity |
| **Review trigger** | Revisit when monthly Vercel bill > $100, enterprise compliance needed, or Supabase limits become blockers |
