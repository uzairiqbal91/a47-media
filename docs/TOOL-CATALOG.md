# Chat tool catalog

Last updated: August 30, 2026

**Start here** if you are adding, hiding, or changing a chat tool. Deep runtime detail stays in [AGENT-ARCHITECTURE.md](./AGENT-ARCHITECTURE.md).

Chat tools are the actions the workspace agent can take (research, write, make a video, publish). They used to live in several lists. They now live in **one catalog**.

## One file

`src/lib/agent/tool-registrations.ts`

Each tool is one `register({...})` block. Change that block to add, hide, retire, or customize. Labels, unattended-run strips, prompt lines, and what the model is offered all follow from it.

## What the switches mean

| Switch | Options | Plain meaning |
| --- | --- | --- |
| `catalogStatus` | `active` / `hidden` / `retired` | Show it in chat, keep it runnable but invisible, or refuse it |
| `availability` | `default` / `gated` / `always` | On for every workspace, off unless a human turns it on, or always on |
| `headless` | `allowed` / `forbidden` | Can a cron (unattended) run use it? |
| `label` | a short phrase | What the operator sees while it runs (“Researching the topic”) |

**Offered to the model** = `active` AND the workspace allows it AND it is not stripped for that run.

**Still runnable when hidden** = replay of an old call, or an internal path such as `generate_video` routing to avatar. `retired` is refused.

## Before vs now

**Before:** registry + labels map + unattended strip list + prompt copy + adapters. Miss one, and chat still advertised a retired tool. Each message also paid a second saved pause just to reload which tools were allowed.

**Now:** one `register({...})`. The prompt step loads allowed tools at the same time. Avatar tools are `hidden` (not shown, still registered until safe removal).

## How to change a tool

| You want to | You do |
| --- | --- |
| Add | Put the name in `EXPECTED_AGENT_TOOLS`, add `register({...})`, add the handler |
| Customize | Edit that `register({...})` |
| Hide from chat | `catalogStatus: 'hidden'` |
| Turn fully off | `catalogStatus: 'retired'` |
| Delete | Remove the registration after handlers and data are gone |

Do not split `agent-tools.ts` as part of a catalog change. That file still runs the work.

**Before you add an import to `tool-registrations.ts`, check it is Node-free.** That file's static import graph is compiled into the workflow runtime, which has no Node.js built-ins and no package depending on them. The unit is the module edge, not the symbol — importing one constant admits everything its module imports — and a violation is invisible to `tsc` and to the whole test suite. Only `npm run build` reproduces it. Node-touching helpers belong behind the dynamic `await import()` in `agent-tools.ts`; `src/lib/agent/__tests__/workflow-safe-registry.test.ts` guards the boundary. See [one static import into the workflow-safe registry breaks the build](./solutions/build-errors/one-static-import-into-the-workflow-safe-registry-breaks-the-build.md).

## Read next

1. This page
2. The catalog file: `src/lib/agent/tool-registrations.ts`
3. [AGENT-ARCHITECTURE.md](./AGENT-ARCHITECTURE.md) — Tool Surfaces (full 22-tool table)
4. [Agent workflow runbook](runbooks/agent-workflow-runtime.md) — one operator message → one saved turn
5. [CLAUDE.md](../CLAUDE.md) — publish gates, sources, credits
