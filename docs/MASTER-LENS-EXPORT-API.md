# Master Lens Export API

Server-to-server endpoint for fetching a client workspace's **Definitive Master Lens** as raw Markdown. Designed for consumption by internal A47 apps (writer agents, downstream tooling, partner integrations under A47 control).

**Stability:** This is a `/v1/` stable contract. Body content matches the OUTPUT STRUCTURE in [`docs/master-lens-sysprompt.md`](master-lens-sysprompt.md). Breaking changes will ship as `/v2/`, with `/v1/` continuing to serve the existing shape.

**Source:** [`src/app/api/v1/clients/[workspaceId]/master-lens.md/route.ts`](../src/app/api/v1/clients/%5BworkspaceId%5D/master-lens.md/route.ts) — the route header is the canonical contract; this doc is its narrative companion.

---

## TL;DR — 5-minute integration

You need three things: the **base URL**, the **bearer token** (a team lead gives you this — never check it into source), and a **workspace UUID**.

```bash
curl -sSf \
  -H "Authorization: Bearer $MASTER_LENS_EXPORT_TOKEN" \
  "https://www.a47media.com/api/v1/clients/$WORKSPACE_ID/master-lens.md"
```

Success returns `200` with `Content-Type: text/markdown; charset=utf-8` and a Markdown body starting with `# <Publication> — Brand Voice & Editorial Profile`. Inspect `X-Lens-Version` (integer) and `X-Lens-Updated` (ISO 8601) headers to cache or detect changes.

Any non-`200` is JSON: `{ "error": "Unauthorized" | "not_found" | "server_error" }`.

That's the entire happy path. Read on for the contract details.

---

## Endpoint

```
GET https://www.a47media.com/api/v1/clients/{workspaceId}/master-lens.md
```

- **Method:** `GET` only. `POST`/`PUT`/`DELETE` return 405.
- **Path parameter:** `workspaceId` — a client workspace UUID (see [Finding a workspace UUID](#finding-a-workspace-uuid)).
- **Query parameters:** none.
- **Request body:** none.

Preview / non-production environments use the corresponding Vercel preview URL; the path shape is identical.

---

## Authentication

Send `Authorization: Bearer <token>` where `<token>` matches the server's `MASTER_LENS_EXPORT_TOKEN` environment variable. The server compares in **constant time** to prevent timing attacks.

### Strict header normalization

The check is intentionally strict. The following all return **401**:

| Variation | Why it fails |
|---|---|
| Missing `Authorization` header | No header to parse. |
| `bearer <token>` (lowercase `b`) | The literal ASCII prefix `Bearer ` (capital B, single space) is required. |
| `Bearer  <token>` (double space) | Same — only one space between `Bearer` and the token. |
| `Bearer <token>\n` (trailing whitespace/newline) | Constant-time compare requires exact length match. |
| Valid `Authorization` header but server env var unset | Server logs `MASTER_LENS_EXPORT_TOKEN is not set; rejecting all requests` and 401s every request. |

> **Cookies are ignored.** This endpoint does not consult Supabase sessions. A signed-in browser cannot reach it; only callers presenting the bearer token can.

### How to get the token

The token lives in Vercel's environment variable store. Ask the project lead for access, or pull it via the Vercel CLI if you have project access:

```bash
vercel env pull --environment=production /tmp/.env.prod
grep ^MASTER_LENS_EXPORT_TOKEN= /tmp/.env.prod
rm /tmp/.env.prod   # don't leave it on disk
```

**Never commit the token to source, log it, paste it into chat, or expose it to any browser bundle.** It grants read access to every Definitive Master Lens for every client workspace. If you suspect it leaked, follow the [Rotation runbook](#token-rotation-runbook).

---

## Finding a workspace UUID

Three reliable ways:

1. **Clients dashboard URL.** Open the workspace in the staff dashboard at `https://www.a47media.com/dashboard/clients/<uuid>/…` — the UUID is the second path segment.
2. **Supabase Studio.** `SELECT id, slug, name FROM client_workspaces WHERE archived_at IS NULL ORDER BY name;`
3. **From the slug.** If you know the slug, `SELECT id FROM client_workspaces WHERE slug = '<slug>' AND archived_at IS NULL;`. Slugs are not stable for API use — always resolve to a UUID and store the UUID.

---

## Response: 200 OK

```
HTTP/2 200
Content-Type: text/markdown; charset=utf-8
X-Lens-Version: 2
X-Lens-Updated: 2026-05-13T09:50:44.129Z
Last-Modified: Wed, 13 May 2026 09:50:44 GMT
Cache-Control: private, no-cache
```

| Header | Meaning |
|---|---|
| `Content-Type` | Always `text/markdown; charset=utf-8`. The body is UTF-8 Markdown — not JSON, not wrapped. |
| `X-Lens-Version` | Integer version number of the lens being served. Monotonically increasing per workspace. A new Definitive promotion bumps this. |
| `X-Lens-Updated` | ISO 8601 timestamp of when this version was created (NOT when it was promoted). Use this to detect "is the lens we have stale?" |
| `Last-Modified` | RFC 1123 HTTP date — the same instant as `X-Lens-Updated`. Standard HTTP form for cache validators. |
| `Cache-Control` | `private, no-cache` — do not store in shared caches. Revalidate every fetch. |

### Body shape

The body is the **Markdown document** described in [`docs/master-lens-sysprompt.md`](master-lens-sysprompt.md) under "OUTPUT STRUCTURE". Top-level sections:

```
# <Publication> — Brand Voice & Editorial Profile

> Card Summary (Tone, Topics, Audience, Editorial perspective, Primary success metric, Summary)

## Brand Voice & Personality
## Target Audience
## Topics Covered
## Tone & Style
## Editorial Perspective
## Content Goals
## Additional Context & Guardrails
  ### Terminology & vocabulary
  ### Words & framings to avoid
  ### Cultural & business context
  ### Cadence & workflow
## Voice Fidelity Sample
```

> **Legacy shape.** Lenses generated before May 2026 also contain a `## Metadata` block at the bottom (sample count, AM name, interview date, etc.). New lenses do not. **Consumers must tolerate both shapes** — don't assert "no `## Metadata` heading."

### Version selection semantics

The endpoint serves the row matching `is_definitive = true`. It **does not** filter on `is_current`. This is deliberate:

- A workspace can have a `is_current=true, is_definitive=false` draft alongside the prior promoted version (`is_current=false, is_definitive=true`). The promoted one is served.
- The promote RPC (`promote_master_to_definitive`) atomically clears `is_definitive` on prior rows before setting it on the target, so at most one row matches per workspace.
- Drafts never reach this endpoint. If a workspace has only drafts and no promoted version, you get **404**, not the draft.

---

## Response: errors

All errors return JSON with a stable `error` discriminator. Body shape is intentionally minimal — no internal detail leaks.

### 401 Unauthorized

```json
{ "error": "Unauthorized" }
```

Triggered by any of: missing/malformed `Authorization` header, token mismatch, or `MASTER_LENS_EXPORT_TOKEN` env var unset on the server. Treat as a configuration/auth bug, not a transient error — **do not retry without changing the request**.

### 404 Not Found

```json
{ "error": "not_found" }
```

The workspace UUID does not exist, is archived, or has no Definitive Master Lens. **The three cases share the same body shape** — this is intentional, to prevent a leaked token from being used to enumerate workspace UUIDs. Don't try to distinguish them from the response; if you need workspace existence checks, do it through a different (authenticated) channel.

### 500 Internal Server Error

```json
{ "error": "server_error" }
```

Indicates a server-side problem — env var misconfiguration, database error, or a Definitive row that exists but is missing the markdown payload (data integrity issue, logged loudly server-side). Treat as transient; **retry with backoff** is appropriate. If it persists, the team should check Vercel logs (the route logs structured error lines).

### Status code summary

| Code | When | Retry? |
|---|---|---|
| 200 | Success | n/a |
| 401 | Auth failure | No — fix the request or the env. |
| 404 | Workspace/lens not found or archived | No — verify the UUID. |
| 500 | Server-side fault | Yes, with backoff (exponential, cap at ~60s). |

There is no 429 today — the endpoint is not rate-limited, but please be considerate (see [Operational notes](#operational-notes)).

---

## Code samples

### curl

Minimal:

```bash
curl -fsS \
  -H "Authorization: Bearer $MASTER_LENS_EXPORT_TOKEN" \
  "https://www.a47media.com/api/v1/clients/$WORKSPACE_ID/master-lens.md" \
  -o lens.md
```

With header inspection:

```bash
curl -fsS \
  -D headers.txt \
  -H "Authorization: Bearer $MASTER_LENS_EXPORT_TOKEN" \
  "https://www.a47media.com/api/v1/clients/$WORKSPACE_ID/master-lens.md" \
  -o lens.md

grep -iE '^(x-lens|last-modified|cache-control)' headers.txt
```

The `-f` flag makes curl exit non-zero on any HTTP error, which is what you want in scripts. Without it, curl prints the JSON error body but returns exit code 0.

### TypeScript / Node.js (fetch)

Production-shaped client with timeout, typed responses, and distinct error handling. Targets Node 18+ (built-in `fetch`).

```ts
// master-lens-client.ts
const DEFAULT_BASE_URL = 'https://www.a47media.com';
const DEFAULT_TIMEOUT_MS = 30_000;

export interface MasterLens {
  workspaceId: string;
  version: number;
  updatedAt: Date;
  markdown: string;
}

export class MasterLensError extends Error {
  constructor(
    message: string,
    readonly kind:
      | 'unauthorized'
      | 'not_found'
      | 'server_error'
      | 'unexpected_status'
      | 'network'
      | 'timeout',
    readonly status?: number,
  ) {
    super(message);
    this.name = 'MasterLensError';
  }
}

export async function fetchMasterLens(
  workspaceId: string,
  opts: { baseUrl?: string; timeoutMs?: number } = {},
): Promise<MasterLens> {
  const token = process.env.MASTER_LENS_EXPORT_TOKEN;
  if (!token) {
    // Fail fast: this is a config bug, not a runtime error.
    throw new Error('MASTER_LENS_EXPORT_TOKEN is not set');
  }

  const baseUrl = opts.baseUrl ?? DEFAULT_BASE_URL;
  const url = `${baseUrl}/api/v1/clients/${encodeURIComponent(workspaceId)}/master-lens.md`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new MasterLensError('Request timed out', 'timeout');
    }
    throw new MasterLensError(
      err instanceof Error ? err.message : 'Network error',
      'network',
    );
  } finally {
    clearTimeout(timeout);
  }

  if (res.status === 200) {
    const markdown = await res.text();
    const versionHeader = res.headers.get('x-lens-version');
    const updatedHeader = res.headers.get('x-lens-updated');
    if (!versionHeader || !updatedHeader) {
      // Should never happen given the documented contract — fail loudly.
      throw new MasterLensError('Missing X-Lens-Version/Updated headers', 'unexpected_status', 200);
    }
    return {
      workspaceId,
      version: Number.parseInt(versionHeader, 10),
      updatedAt: new Date(updatedHeader),
      markdown,
    };
  }

  if (res.status === 401) throw new MasterLensError('Unauthorized', 'unauthorized', 401);
  if (res.status === 404) throw new MasterLensError('Workspace or definitive lens not found', 'not_found', 404);
  if (res.status >= 500) throw new MasterLensError('Server error', 'server_error', res.status);

  throw new MasterLensError(`Unexpected status ${res.status}`, 'unexpected_status', res.status);
}
```

Usage with a simple retry on 5xx:

```ts
import { fetchMasterLens, MasterLensError } from './master-lens-client';

async function getLensWithRetry(workspaceId: string) {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fetchMasterLens(workspaceId);
    } catch (err) {
      if (
        err instanceof MasterLensError &&
        (err.kind === 'server_error' || err.kind === 'network' || err.kind === 'timeout') &&
        attempt < maxAttempts
      ) {
        await new Promise((r) => setTimeout(r, 2 ** attempt * 1000));
        continue;
      }
      throw err;
    }
  }
  throw new Error('unreachable');
}
```

Notes:
- `401` and `404` are **not** retried — both are deterministic given the same input.
- `5xx`, network failures, and timeouts retry with exponential backoff.
- `encodeURIComponent` on the workspace UUID is defensive; UUIDs don't need it, but it removes a class of bugs if a non-UUID slips in.
- The token is read from `process.env` at request time — restart the consumer after rotation.

---

## Versioning & stability

This endpoint lives at `/api/v1/...`. The `/v1/` prefix is a contract:

- **Body shape will not break within `/v1/`.** New optional Markdown sections may be added (consumers should tolerate unknown sections gracefully). Existing sections will not be removed or renamed inside `/v1/`.
- **Response headers will not be removed within `/v1/`.** New headers may be added.
- **Error body shape will not break within `/v1/`.** New `error` discriminator values may be added; existing ones (`Unauthorized`, `not_found`, `server_error`) will not be renamed.
- **A breaking change ships as `/v2/`.** The `/v1/` endpoint continues to serve the existing contract until consumers have migrated.

The legacy `## Metadata` block (pre-May 2026 lenses) is the one shape variation that already exists. Tolerate it.

---

## Token rotation runbook

The token is a single shared secret. Rotate it on a regular cadence and immediately on any suspicion of leakage.

1. Generate a new token: `openssl rand -hex 32`.
2. Deploy the **consumer app** first with the new token configured. Verify it's sending the new token.
3. Update **this app's** `MASTER_LENS_EXPORT_TOKEN` on Vercel (`vercel env rm` then `vercel env add` — pipe via `printf '%s'`, not `echo`, to avoid trailing-newline corruption) and redeploy.
4. Remove the old token from the consumer app.

Expected outage window: ~1–3 minutes of possible 401s during step 3 if a request races the redeploy. Acceptable for a scheduled rotation; coordinate with consumers for zero-downtime.

**Reverse order (this app first, consumer second) is also valid** but the consumer will receive 401s until step 2 catches up. Choose the order based on whose 401s you'd rather absorb.

---

## Operational notes

- **Latency:** Typical 200 response is 400–700 ms in `iad1` (single DB roundtrip + payload streaming). No CDN cache — `private, no-cache` is set on every response.
- **No rate limiting today.** Be considerate: don't poll faster than the lens can plausibly change (a manual promotion is rare — hourly polling is more than enough; most consumers should cache via `X-Lens-Version` and refetch only on a version bump signal).
- **Logging.** Each request emits a structured log line with `workspace_id`, `status`, and `source_ip`. **The token is never logged. The body is never logged.** If you need to debug an integration, ask the team for the log line — sharing your own request body in a ticket is safe.
- **Source IP.** Pulled from `X-Forwarded-For` (first value) or `X-Real-IP`. Logged for forensic use only; the endpoint does not allow-list by IP.
- **No webhook.** This is a pull-only contract. To know when a lens changes, either poll `X-Lens-Version` or wire up your own notification on the platform side (out of scope for this doc).

---

## Sibling routes (not for external use)

For completeness — these exist but are **not** part of this contract:

- `GET /api/clients/{workspaceId}/master-lens.md` — same payload, cookie-session authenticated. Used by the staff-facing Clients dashboard to power the in-browser Download button. Don't call from external apps; cookies won't be present.
- `POST /api/clients/{workspaceId}/master-lens/generate` — synthesises a new draft Master Lens from the workspace's Sample + Q&A lenses. Staff-only, cookie auth, advisory-locked.
- `POST /api/clients/{workspaceId}/master-lens/{lensId}/save` and `…/definitive` — edit and promote a draft. Staff-only.

If a future use case needs programmatic write access, file a request — we'll either add `/v1/` bearer-authed siblings or extend the existing one. Don't try to hit the staff routes with bearer tokens; they'll reject.

---

## Changelog

- **2026-05-13** — Initial release with `/v1/` stable contract (PR #229).
