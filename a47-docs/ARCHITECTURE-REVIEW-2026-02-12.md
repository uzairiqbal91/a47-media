# 🏛️ Architecture Review: A47 Media Workbench

**Review Date:** February 12, 2026
**Reviewer:** Claude Sonnet 4.5 (Architecture Review Specialist)
**Codebase Version:** Based on CLAUDE.md as of Feb 11, 2026

---

## Executive Summary

**System Type:** AI-Powered Content Automation Platform
**Architecture Style:** Monolithic Next.js Application with External Service Integration
**Overall Assessment:** ⚠️ **Medium Risk** - Functional foundation with scalability concerns

**Key Findings:**
- ✅ Clean separation of concerns in module structure
- ⚠️ Synchronous API-heavy architecture creates timeout/UX risks
- ⚠️ Missing background job infrastructure for automation
- ⚠️ External service coupling without resilience patterns
- ⚠️ Limited observability and error handling patterns

---

## 1. Current Architecture Analysis

### 1.1 Architecture Pattern: **Modular Monolith**

```
┌─────────────────────────────────────────────────────┐
│              Next.js 14 Application                 │
├─────────────────────────────────────────────────────┤
│  Dashboard UI → Wizard Flow → Content Generation   │
│       ↓              ↓                ↓             │
│   API Routes    AI Services    Template System     │
│       ↓              ↓                ↓             │
│   Supabase      OpenRouter     Figma API (ext)     │
│   (RLS/Auth)    (Claude)       n8n (ext)           │
└─────────────────────────────────────────────────────┘
```

**Assessment:** Appropriate for current scale, but hitting limits.

### 1.2 Identified Patterns

| Pattern | Implementation | Quality |
|---------|----------------|---------|
| **Layered Architecture** | `/lib`, `/components`, `/app` separation | ✅ Good |
| **Repository Pattern** | Supabase client abstraction | ⚠️ Partial |
| **Service Layer** | AI prompts in `/lib/ai`, template logic in `/lib/templates` | ✅ Good |
| **API Gateway** | Next.js API routes proxy external services | ✅ Good |
| **Barrel Exports** | `/lib/ai/index.ts` re-exports | ✅ Good |

---

## 2. Critical Architectural Issues

### 🔴 **HIGH SEVERITY**

#### 2.1 Synchronous Long-Running Operations

**Problem:** Content generation happens synchronously in API routes with 180s timeout.

```typescript
// Anti-pattern: /src/app/api/runs/[id]/content/refine/route.ts
// Long AI calls block HTTP request thread
const response = await callOpenRouter({ /* ... */ }); // Can take 60-120s
```

**Impact:**
- User waits indefinitely during generation
- Timeout errors force manual "Check Again" clicks
- n8n image generation (180s) hits limits regularly
- No progress indicators for multi-step AI chains
- Server resources tied up during AI inference

**Risk:** 🔴 **High** - Directly impacts UX and scalability

**Recommendation:**
```typescript
// Pattern: Job Queue with Polling
// 1. POST /api/runs/[id]/content/generate → Returns job_id
// 2. Client polls GET /api/jobs/[job_id]/status
// 3. WebSocket or Server-Sent Events for real-time updates

// Implement with Supabase Edge Functions + pg_cron:
CREATE TABLE generation_jobs (
  id UUID PRIMARY KEY,
  run_id UUID REFERENCES runs(id),
  status TEXT, -- 'queued', 'processing', 'completed', 'failed'
  progress JSONB, -- Step-by-step progress
  created_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);
```

---

#### 2.2 Missing Circuit Breaker Pattern

**Problem:** No resilience for external service failures (OpenRouter, n8n, Figma API).

**Current Behavior:**
- OpenRouter timeout → entire generation fails
- n8n webhook down → images never generate
- Figma API unavailable → template system breaks

**Impact:**
- Cascading failures across user sessions
- No graceful degradation
- Poor error messages ("Check browser console")

**Risk:** 🔴 **High** - Production readiness blocker

**Recommendation:**
```typescript
// /src/lib/resilience/circuit-breaker.ts
class CircuitBreaker {
  private failures = 0;
  private lastFailureTime?: number;
  private state: 'CLOSED' | 'OPEN' | 'HALF_OPEN' = 'CLOSED';

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state === 'OPEN') {
      if (Date.now() - this.lastFailureTime! > this.resetTimeout) {
        this.state = 'HALF_OPEN';
      } else {
        throw new Error('Circuit breaker is OPEN');
      }
    }

    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure();
      throw error;
    }
  }
}

// Wrap external calls:
const openRouterBreaker = new CircuitBreaker({ threshold: 5, timeout: 60000 });
const result = await openRouterBreaker.execute(() => callOpenRouter(params));
```

---

### ⚠️ **MEDIUM SEVERITY**

#### 2.3 No Background Job Infrastructure

**Problem:** "Automation Execution Logic" listed as High Priority but no scheduler exists.

**Current State:**
- User manually triggers all content generation
- No cron jobs, no task queue, no worker processes
- Automation UI built but no execution backend

**Impact:**
- Cannot implement scheduled automation
- No batch processing for multiple articles
- Manual intervention required for every run

**Risk:** ⚠️ **Medium** - Blocks key product feature

**Recommendation:**
```typescript
// Option 1: Supabase Edge Functions + pg_cron (serverless)
-- SQL:
SELECT cron.schedule(
  'automation-hourly',
  '0 * * * *', -- Every hour
  $$SELECT net.http_post(
    'https://<project>.supabase.co/functions/v1/run-automations',
    '{"type": "scheduled"}'
  )$$
);

// Option 2: Separate Worker Service (better for complex workflows)
// Deploy Node.js worker on Railway/Fly.io
// Use BullMQ + Redis for job queue
import { Queue, Worker } from 'bullmq';

const automationQueue = new Queue('automations');
new Worker('automations', async (job) => {
  const { userId, automationId } = job.data;
  // Select articles, generate content, notify user
});
```

---

#### 2.4 Database Schema Mixed Concerns

**Problem:** `news` table mixes editorial content and user-generated search results.

```sql
-- Current schema mixes two entities:
ALTER TABLE news ADD COLUMN source_type TEXT DEFAULT 'editorial';
ALTER TABLE news ADD COLUMN publisher_id UUID;
```

**Impact:**
- Privacy queries require `.or()` filters everywhere
- Risk of leaking user search history
- Difficult to optimize indexes
- Violates Single Responsibility Principle

**Risk:** ⚠️ **Medium** - Security and maintainability concern

**Recommendation:**
```sql
-- Separate tables for clear boundaries:
CREATE TABLE editorial_articles (
  id INTEGER PRIMARY KEY,
  title TEXT,
  body TEXT,
  -- Editorial-specific fields
  source TEXT,
  ingestion_timestamp TIMESTAMPTZ
);

CREATE TABLE user_searched_articles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id UUID REFERENCES auth.users(id),
  search_keyword TEXT,
  original_url TEXT,
  -- Common fields
  title TEXT,
  body TEXT
);

-- Unified view for wizard:
CREATE VIEW wizard_articles AS
  SELECT id, title, body, 'editorial' as source_type FROM editorial_articles
  UNION ALL
  SELECT id, title, body, 'user_search' as source_type FROM user_searched_articles;
```

---

#### 2.5 State Management in Component State

**Problem:** Wizard state (6 steps) lives entirely in React component state.

**Current State:**
```typescript
// /src/components/wizard/ContentWizard.tsx
const [selectedArticle, setSelectedArticle] = useState<NewsArticle>();
const [selectedLens, setSelectedLens] = useState<HouseLens>();
// ... 6 steps of state
```

**Impact:**
- Browser refresh loses all progress
- Cannot resume partial workflows
- No draft/autosave mechanism
- Difficult to debug user issues

**Risk:** ⚠️ **Medium** - Poor UX for long workflows

**Recommendation:**
```typescript
// Pattern: Persistent Draft State
CREATE TABLE wizard_drafts (
  id UUID PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id),
  current_step INTEGER,
  state JSONB, -- Entire wizard state
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

// Auto-save on step change:
const saveProgress = useDebouncedCallback(async (state) => {
  await supabase.from('wizard_drafts').upsert({
    user_id: userId,
    current_step: currentStep,
    state: state
  });
}, 2000);

// Restore on mount:
useEffect(() => {
  const draft = await fetchDraft(userId);
  if (draft && confirm('Resume previous session?')) {
    restoreState(draft.state);
  }
}, []);
```

---

### 💡 **LOW SEVERITY**

#### 2.6 Limited Observability

**Problem:** "API timeout handling needs progress indicators" listed as Low Priority.

**Current Gaps:**
- No structured logging
- No APM/tracing for AI calls
- No performance metrics dashboard
- Error messages in browser console only

**Risk:** 💡 **Low** - Impacts debugging and monitoring

**Recommendation:**
```typescript
// /src/lib/observability/logger.ts
import { createClient } from '@supabase/supabase-js';

export const logEvent = async (event: {
  type: 'ai_generation' | 'api_error' | 'user_action';
  metadata: Record<string, any>;
  duration_ms?: number;
}) => {
  await supabase.from('audit_logs').insert({
    ...event,
    timestamp: new Date().toISOString(),
    user_id: (await supabase.auth.getUser()).data.user?.id
  });
};

// Wrap AI calls:
const start = Date.now();
try {
  const result = await callOpenRouter(params);
  await logEvent({
    type: 'ai_generation',
    metadata: { model: params.model, tokens: result.tokens },
    duration_ms: Date.now() - start
  });
} catch (error) {
  await logEvent({
    type: 'api_error',
    metadata: { error: error.message, stack: error.stack }
  });
}
```

---

## 3. Architecture Strengths ✅

### 3.1 Clean Module Boundaries
- **`/lib` for business logic**: AI prompts, templates, utilities
- **`/components` for UI**: Proper separation from data layer
- **`/app` for routing**: Next.js App Router structure
- **Barrel exports**: Clean public API via `/lib/ai/index.ts`

### 3.2 Type Safety
- TypeScript throughout
- Database types in `/src/types/database.ts`
- JSON schema validation in AI prompts

### 3.3 Security by Default
- Supabase RLS on all tables
- Server-side API routes for secrets (OpenRouter, n8n)
- Service role client properly scoped (`createServiceClient()`)

### 3.4 Pragmatic AI Integration
- Prompt versioning in dedicated files
- Fallback JSON extraction (`parseAIResponse()` regex)
- Template selection at runtime (no hardcoded templates)

---

## 4. Scalability Analysis

| Resource | Current Bottleneck | Scale Limit | Mitigation |
|----------|-------------------|-------------|------------|
| **API Routes** | Synchronous AI calls (60-180s) | ~10 concurrent users | Move to job queue |
| **OpenRouter** | Rate limits + latency | Unknown quota | Implement caching + batching |
| **Supabase** | RLS overhead on complex queries | ~10k req/min | Index optimization + materialized views |
| **n8n Webhook** | Single external endpoint | Unknown capacity | Circuit breaker + retry queue |
| **File Storage** | Individual file uploads | Supabase limits | Batch uploads + CDN |

**Projected Capacity:**
- **Current:** ~10 concurrent users generating content
- **With Job Queue:** ~100 concurrent users
- **With Microservices:** ~1000+ concurrent users

---

## 5. Security Assessment

### 5.1 Strengths ✅
- ✅ RLS enforced on all tables
- ✅ Server-side API key management
- ✅ User isolation for brand_kits and user_templates
- ✅ Safe ID generation for user-searched articles (epoch-based)

### 5.2 Concerns ⚠️
- ⚠️ No rate limiting on API routes (vulnerable to abuse)
- ⚠️ No input sanitization on AI prompts (prompt injection risk)
- ⚠️ n8n webhook URL hardcoded in env (if leaked, anyone can trigger)
- ⚠️ No audit logging for sensitive operations

**Recommendations:**
```typescript
// 1. Rate Limiting
import { ratelimit } from '@/lib/redis';
const { success } = await ratelimit.limit(`user:${userId}`);
if (!success) return new Response('Too Many Requests', { status: 429 });

// 2. Input Sanitization
const sanitizePrompt = (input: string) => {
  // Remove system prompt injections
  return input.replace(/system:|assistant:|<\|.*?\|>/gi, '');
};

// 3. Webhook Authentication
const signature = hmac('sha256', process.env.N8N_SECRET, payload);
if (req.headers['x-webhook-signature'] !== signature) {
  return new Response('Unauthorized', { status: 401 });
}

// 4. Audit Logging
await logEvent({
  type: 'sensitive_operation',
  action: 'delete_template',
  user_id: userId,
  metadata: { template_id }
});
```

---

## 6. Technical Debt Inventory

| Debt Item | Severity | Effort | Impact if Ignored |
|-----------|----------|--------|-------------------|
| **Synchronous AI calls** | 🔴 High | 2-3 weeks | Cannot scale beyond prototype |
| **No job queue** | 🔴 High | 2 weeks | Automation feature blocked |
| **Mixed news table** | ⚠️ Medium | 1 week | Security risk, slow queries |
| **Component state wizard** | ⚠️ Medium | 1 week | Poor UX, lost work |
| **No circuit breakers** | 🔴 High | 1 week | Cascading failures in prod |
| **Limited observability** | 💡 Low | 1 week | Difficult to debug issues |
| **Multiple GoTrueClient warning** | 💡 Low | 1 day | Cosmetic console noise |

**Total Estimated Remediation:** ~8-10 weeks for critical items

---

## 7. Recommended Architecture Evolution

### **Phase 1: Resilience (2-3 weeks)** 🎯 **High Priority**

```typescript
// 1. Implement Job Queue
// - Move AI generation to background jobs
// - Add polling UI with progress indicators
// - Implement retry logic with exponential backoff

// 2. Add Circuit Breakers
// - Wrap OpenRouter, n8n, Figma API calls
// - Implement fallback strategies
// - Add health check endpoints

// 3. Improve Error Handling
// - Structured error responses
// - User-friendly error messages
// - Centralized error logging
```

**Expected Outcomes:**
- ✅ Users no longer blocked by 180s timeouts
- ✅ External service failures don't cascade
- ✅ Clear error messages without "check console"

---

### **Phase 2: Automation Infrastructure (2 weeks)** 🎯 **High Priority**

```typescript
// 1. Deploy Background Worker
// - Supabase Edge Functions OR separate Node.js service
// - pg_cron for scheduling OR BullMQ for advanced queuing

// 2. Implement Story Selection Algorithm
// - Query articles matching user criteria
// - AI-driven angle selection
// - Batch content generation

// 3. Notification System
// - Email/in-app notifications on completion
// - Slack/webhook integrations for failures
```

**Expected Outcomes:**
- ✅ Scheduled automation runs without user intervention
- ✅ Batch processing for multiple articles
- ✅ Users notified when content is ready

---

### **Phase 3: Data Model Refactoring (1-2 weeks)** ⚠️ **Medium Priority**

```typescript
// 1. Split news table
// - editorial_articles (read-only, n8n ingestion)
// - user_searched_articles (user-owned, keyword search)

// 2. Add wizard_drafts table
// - Persistent state for in-progress wizards
// - Auto-save with debouncing

// 3. Optimize indexes
// - Composite indexes for privacy filters
// - Materialized views for dashboard queries
```

**Expected Outcomes:**
- ✅ Simpler RLS policies
- ✅ Better query performance
- ✅ Clearer data ownership

---

### **Phase 4: Observability (1 week)** 💡 **Medium Priority**

```typescript
// 1. Structured Logging
// - audit_logs table for all operations
// - Performance metrics for AI calls

// 2. APM Integration
// - Sentry for error tracking
// - PostHog/Mixpanel for user analytics

// 3. Health Checks
// - /api/health endpoint
// - External service status dashboard
```

**Expected Outcomes:**
- ✅ Easy debugging of production issues
- ✅ Performance bottleneck identification
- ✅ Proactive alerting on failures

---

## 8. Architecture Decision Records (ADRs)

### ADR-001: Move to Asynchronous Job Processing

**Status:** 🎯 **RECOMMENDED**

**Context:**
- Current synchronous AI calls timeout at 180s
- Users experience poor UX waiting for generation
- Cannot implement automation without background processing

**Decision:**
- Implement job queue with polling UI
- Use Supabase Edge Functions + pg_cron OR BullMQ + Redis
- Add generation_jobs table for status tracking

**Consequences:**
- ✅ Improved UX with progress indicators
- ✅ Enables automation features
- ✅ Better scalability
- ⚠️ Additional infrastructure complexity
- ⚠️ Need to implement polling mechanism

---

### ADR-002: Separate Editorial and User-Searched Articles

**Status:** 🎯 **RECOMMENDED**

**Context:**
- Current news table mixes two distinct entities
- Privacy requires `.or()` filters everywhere
- Risk of data leakage

**Decision:**
- Create editorial_articles and user_searched_articles tables
- Use unified view for wizard (wizard_articles)
- Migrate existing data with source_type column

**Consequences:**
- ✅ Clearer data ownership
- ✅ Simpler RLS policies
- ✅ Better performance (targeted indexes)
- ⚠️ Need data migration script
- ⚠️ Update all queries to use new tables/view

---

### ADR-003: Implement Circuit Breaker Pattern

**Status:** 🎯 **RECOMMENDED**

**Context:**
- External services (OpenRouter, n8n, Figma) can fail
- No graceful degradation currently
- Cascading failures impact all users

**Decision:**
- Implement circuit breaker wrapper for all external calls
- Configure thresholds: 5 failures → OPEN for 60s
- Add fallback strategies (cached responses, queue for retry)

**Consequences:**
- ✅ Prevents cascading failures
- ✅ Better error messages
- ✅ Automatic recovery
- ⚠️ Need to tune thresholds per service
- ⚠️ Requires monitoring dashboard

---

## 9. Implementation Roadmap

### 🚀 **Immediate Actions (Week 1-2)**

1. **Add Circuit Breakers**
   - Files: `/src/lib/resilience/circuit-breaker.ts`
   - Wrap: `callOpenRouter()`, n8n webhook, Figma API
   - Test: Simulate failures, verify OPEN state

2. **Implement Basic Job Queue**
   - Table: `generation_jobs`
   - API: `POST /api/jobs`, `GET /api/jobs/[id]/status`
   - UI: Polling component with progress bar

3. **Add Structured Logging**
   - Table: `audit_logs`
   - Function: `logEvent()` wrapper
   - Integrate: All API routes and AI calls

---

### 🎯 **Short-Term (Week 3-6)**

4. **Deploy Background Worker**
   - Choose: Supabase Edge Functions OR Railway/Fly.io
   - Implement: Story selection, batch generation
   - Test: Scheduled runs via pg_cron

5. **Refactor news Table**
   - Create: `editorial_articles`, `user_searched_articles`
   - Migrate: Existing data
   - Update: All queries to use new structure

6. **Add Wizard Draft State**
   - Table: `wizard_drafts`
   - Feature: Auto-save every 2s, restore on mount
   - UX: "Resume previous session?" prompt

---

### 📈 **Long-Term (Month 2-3)**

7. **Implement Rate Limiting**
   - Add: Redis for rate limit counters
   - Protect: All API routes
   - Configure: Per-user limits (10 req/min)

8. **Add APM Integration**
   - Setup: Sentry for errors, PostHog for analytics
   - Instrument: All AI calls, page views
   - Dashboard: Performance metrics

9. **Consider Microservices (if needed)**
   - Extract: AI generation service
   - Extract: Template rendering service
   - Communication: Event bus (NATS/Kafka)

---

## 10. Risk Assessment

| Risk | Probability | Impact | Mitigation |
|------|------------|--------|------------|
| **AI timeout crashes** | 🔴 High | 🔴 High | Implement job queue |
| **OpenRouter outage** | ⚠️ Medium | 🔴 High | Circuit breaker + fallback |
| **Data leak (user searches)** | 💡 Low | 🔴 High | Refactor news table |
| **n8n webhook failure** | ⚠️ Medium | ⚠️ Medium | Retry queue + alerts |
| **Scale beyond 100 users** | 💡 Low | ⚠️ Medium | Monitoring + capacity planning |

---

## 11. Final Recommendations

### **Critical Path (Do First)** 🎯

1. ✅ **Implement job queue with polling UI** (2-3 weeks)
   - Immediately solves timeout issues
   - Unblocks automation feature
   - Highest ROI for user experience

2. ✅ **Add circuit breakers for external services** (1 week)
   - Prevents cascading failures
   - Production readiness requirement
   - Low effort, high impact

3. ✅ **Structured logging and error handling** (1 week)
   - Essential for debugging production issues
   - Foundation for observability

### **Next Steps (After Critical Path)** ⚠️

4. Refactor news table for clearer data ownership
5. Add wizard draft state for UX improvement
6. Deploy background worker for automation

### **Future Considerations** 💡

7. Rate limiting and security hardening
8. APM integration and performance monitoring
9. Evaluate microservices if scale exceeds 1000 users

---

## Summary

**Current State:** Functional prototype with clean code structure but architectural constraints limiting scalability.

**Primary Bottleneck:** Synchronous AI operations block user experience and prevent automation.

**Recommended Focus:** Asynchronous job processing + resilience patterns (circuit breakers) as foundation for growth.

**Timeline:** 8-10 weeks to address critical technical debt and enable key product features (automation).

**Next Action:** Review roadmap with team, prioritize Phase 1 (Resilience) for immediate implementation.

---

## Appendix: File Path Reference

### Critical Files for Refactoring

**AI Integration:**
- `/src/lib/ai/openrouter.ts` - Needs circuit breaker wrapper
- `/src/app/api/runs/[id]/content/refine/route.ts` - Convert to job queue
- `/src/components/wizard/Step7GenerateContent.tsx` - Add polling UI

**Database:**
- `/src/types/database.ts` - Update for new table structure
- Schema migration needed for `editorial_articles`, `user_searched_articles`, `generation_jobs`, `wizard_drafts`

**External Services:**
- `/src/app/api/webhook/n8n-images/route.ts` - Add circuit breaker
- `/src/lib/figma/api.ts` - Add circuit breaker
- `/src/app/api/figma/*` - Add circuit breaker

**New Files to Create:**
- `/src/lib/resilience/circuit-breaker.ts`
- `/src/lib/observability/logger.ts`
- `/src/app/api/jobs/[id]/status/route.ts`
- `/src/components/wizard/JobProgressPoller.tsx`

---

*This review is based on documentation in CLAUDE.md and git history. A full code audit may reveal additional issues or mitigating factors not captured here.*
