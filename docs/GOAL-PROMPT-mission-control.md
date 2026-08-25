# /goal prompt — Mission Control agent runtime + brand kit

*Scratch file for Andre. Not tracked, not committed. Delete when done.*

---

## Before you start the new session

1. **Merge PR #306** → https://github.com/A47-AI/a47-newsroom-platform-andre/pull/306
   Docs only (the plan + a `CLAUDE.md` gotcha block). **Without this the plan file does not exist on `main` and the goal fails on its first step.**
2. On `main`: `git pull`
3. Confirm the file is there:
   `ls docs/plans/2026-07-14-003-feat-mission-control-agent-runtime-brand-kit-plan.md`

---

## The prompt — paste this into `/goal`

```
Implement docs/plans/2026-07-14-003-feat-mission-control-agent-runtime-brand-kit-plan.md to its Definition of Done.

Scan the headings first — do not read the whole document up front. Read the Goal Capsule, then read "Corrections from the 2026-07-14 review". That section records four claims an earlier draft of this plan got wrong; the corrections are load-bearing architecture, not commentary, and two of them are the reason the runtime is shaped the way it is. Then work the Implementation Units in dependency order, reading each unit's cited KTDs as you reach them.

Each unit's Dependencies line is the ordering contract — not the phase headings. U-IDs are stable and deliberately do not run in numeric order.

Run the plan's Verification Contract gates and satisfy each unit's test scenarios. Track progress outside the plan file.

Repo conventions and CLAUDE.md override anything the plan merely implies. Where the plan defines a landing strategy, follow it; where it does not, use the repo's. Surface a genuine blocker — anything that changes scope or contradicts the plan — rather than guessing. Use your own judgment on details the plan deliberately leaves open.
```

**Why it's this short.** It points at the plan instead of repeating it, so it can't go stale as the plan changes. The one instruction it *does* carry is the non-obvious one: sequencing follows each unit's **Dependencies** line, not the phase headings — U28/U29 sit in Phase 0 despite their numbers, and U30/U31 sit in Phase 3.

---

## What it will start with

- **U0** — one day: why did credit purchases stop on 24 May? (The Studio is the only thing making money.)
- **U1** — the ten-file fix that binds content to its client. This is *the* unlock: the pipe is laid end to end and one foreign key is never written, which is why the content feed shows nothing. Everything else depends on it.

---

## Loose end, not the goal's job

**Rotate the Apify token.** It was pasted in plaintext in the planning session. The plan only ever refers to it as the env var `APIFY_TOKEN`, so a new token just goes into Vercel + your local env — no code changes.

---

## The decisions already locked in the plan (you don't need to re-answer these)

| | |
|---|---|
| **Sequence** | Phase 0 first — ship client #1 on surfaces that already exist. Runtime after. |
| **Runtime** | Trigger.dev v4. **U18 is a 2-week spike, not a build** — it compares LangGraph-on-Trigger against Trigger's own ready-made agent product, and writes down the answer before anything is built on top. |
| **Independence** | All code in this repo. No `deepagents`. Both Agency OS repos deletable on day one — CI-enforced. |
| **Scope** | Text + graphics only. Video / Reels / avatars / audio deferred. |
| **Brand kit** | The Editorial Guideline — already built, hidden behind a 3-entry array. (Was 19 sections when this was written; ENG-241 cut it to the 7 sections / 15 fields the writer agent reads.) |
| **Demand gate** | **Rejected.** You build the runtime regardless. Recorded honestly as the plan's largest assumption (R-P1), not buried. |
| **Client #2** | Pure Health — `instagram.com/purehealthae`. Not a regulated workspace. |
| **Money** | ~$77/mo Trigger + a $5 hard ceiling per agent job. |

## The four claims that broke, and are now fixed

These are at the top of the plan. A fresh session must read them — two of them are *why* the architecture looks the way it does.

1. **"A crash resumes where it left off"** — false. Trigger never retries a crashed job, so the safety net was never reached. → machine size, auto-retry on out-of-memory, and a janitor that restarts dead jobs.
2. **"We'll never pay twice"** — false. The platform's protection caches *success only*, and switches off on the exact failure that costs money. → we write "about to spend" into our own database first. *(The earlier plan had this. I removed it. The review put it back.)*
3. **"There's a bug in the credit system"** — there isn't. Already fixed months ago. Claim removed.
4. **"Step one: change seven files"** — there are **ten**, and the missed one was the main one. You'd have done the work and nothing would have changed.
