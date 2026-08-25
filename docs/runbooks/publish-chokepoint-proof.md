# Runbook — prove the publish chokepoint

*U11. Do this BEFORE client #1, not after. Discovering the publish path is broken at the finish line is the worst possible time to discover it.*

**33 posts, lifetime. The last one was 19 April.** Nothing has published through this path in three months, so "it worked before" is not evidence that it works now.

---

## What is already proven, automatically

`npm run test:integration` asserts the database half against a real Postgres. These are not mocks — they call the actual `append_compliance_audit_and_transition` RPC on production's schema:

| | |
|---|---|
| A **self-approval** is refused | `separation of duties: approver may not be the creator or last editor` |
| A **staff member who is not a configured approver** is refused | `is_staff is never sufficient` — the RPC says so in its own comment |
| A **different, configured approver** succeeds | piece → `approved`, audit row written **with a `prev_hash`** — a chain, not a log line |
| The gate RPC is **un-executable as `anon` and `authenticated`** | an open grant would let any signed-in user forge an approval, and the chain would faithfully record the forgery as genuine |

**Run them first.** If any of these are red, stop — nothing below will mean anything.

```bash
npm run test:integration
```

---

## What only a human can prove

The database refuses the wrong approver. That does not tell you the **OAuth token still works**, that **Post for Me still accepts our account**, or that the **caption we send is the caption that ships**. Those need one real post to one real account.

> **Before you start:** connecting any social account was **broken in production** until the U5 fix ships — three routes upserted against a UNIQUE constraint the migration had already dropped, and Postgres answered `42P10` every time. If you are reading this before that deploy lands, **connect nothing; you will only prove the bug.**

### Step 0 — an internal workspace, not a client

Use an A47-owned workspace and an A47-owned social account. If this runbook is going to discover something broken, it should discover it on us.

### Step 1 — make the workspace regulated

`/dashboard/clients/<workspaceId>/compliance`

- Set a **jurisdiction** (any value makes it regulated — `UAE` is fine).
- Add **one approver who is not you.** You cannot appoint yourself; the form and the database both refuse it.

> **The order matters.** `enforce_jurisdiction_set_no_exempt_pieces` refuses a jurisdiction if the workspace already holds `not_regulated` or `legacy_exempt` pieces. **Configure compliance before the workspace produces anything.** If you hit this, the error tells you exactly what to resolve.

### Step 2 — connect the account, for the workspace

`/w/<workspaceId>/integrations` — **not** `/dashboard/settings`.

Settings connects *your own* account. This page connects the **client's**, and the two are now genuinely different rows. Connect LinkedIn (it is the platform the Definition of Done names).

Confirm it landed on the right one:

```sql
SELECT platform, client_workspace_id, connected
FROM social_connections
WHERE publisher_id = '<your-user-id>';
```

You should see **two** LinkedIn rows if you also have a personal one: yours with `client_workspace_id = NULL`, the workspace's with the id. That is the whole point of U5 — before it, this was unrepresentable.

### Step 3 — produce a piece

Run an automation bound to the workspace, or use the wizard. Then confirm the FK actually landed — this is the thing that was silently NULL for 1,500 rows:

```sql
SELECT count(*) FROM content_outputs WHERE client_workspace_id IS NOT NULL;  -- > 0
```

### Step 4 — try to publish it. It must FAIL.

Publish before anyone approves. **Expect a rejection**, `no_compliance_piece` or `not_approved`.

**If it publishes, stop everything.** The gate is not gating, and every assumption in this plan about an LLM not being able to reach a client's account is false.

### Step 5 — approve it as yourself. It must FAIL.

`/dashboard/clients/<workspaceId>/approvals` — the queue disables Approve on your own piece, but that is cosmetic. **Prove the server refuses it**, not the button:

```bash
curl -X POST "$APP/api/compliance/<pieceId>/approve" -H "cookie: <your session>"
# expect 403 — separation of duties
```

### Step 6 — approve it as the other human. It must SUCCEED.

Have the approver from Step 1 open the queue and approve. Then:

```sql
SELECT status FROM compliance_pieces WHERE id = '<pieceId>';       -- approved
SELECT seq, action, prev_hash IS NOT NULL AS chained
FROM compliance_audit_log
WHERE client_workspace_id = '<workspaceId>' ORDER BY seq;           -- chained = t, every row
```

### Step 7 — publish. It must go live.

Post it. Then **look at LinkedIn.** Not at our database — at the actual post, on the actual account, with the actual caption.

```sql
SELECT platform, status, external_id FROM content_output_posts WHERE content_output_id = '<id>';
```

---

## Record the result here

| | |
|---|---|
| Date | |
| Workspace | |
| Approver (≠ creator) | |
| Step 4 rejected (unapproved) | ☐ |
| Step 5 rejected (self-approval) | ☐ |
| Step 6 approved + audit chained | ☐ |
| **Step 7 — post URL** | |

**Only when Step 7 has a URL in it is the chokepoint proven.** Everything above it is the database agreeing with itself.
