/**
 * ENG-729 — the lease the `render-carousel` operation of `generate_full_pipeline` (modality
 * carousel) claims, in seconds. ONE home, dependency-free, so the executor that claims it and the
 * stranded-variant reaper whose fence must outlast it read the same number and neither restates it.
 *
 * A carousel render is two image stages back to back — a story picture per slide, then the
 * whole-slide painter — and each is sized against this lease through the operation's deadline
 * (ENG-616 for the painter, ENG-722 for the pictures). The lease is what the stages must finish
 * inside: the operation runs as its own workflow step (`/.well-known/workflow/v1/step`, whose
 * ceiling is the generated `maxDuration: 'max'` — 800 s on the current Fluid Compute plan, and
 * NOT pinnable from this repo — or the agent-effects route when an executor URL is set, 800 s
 * declared and pinned by its test), so the route is not the limit, the lease is. A plan that
 * resolved 'max' lower would cut the step under this lease; that is a plan fact to check, not
 * a code one.
 *
 * Why 600 (2026-09-18): at 330 s an 8-slide deck could have one stage or the other, never both.
 * 150 s a picture starved the painter to 41 s (eight template slides); halving it gave the painter
 * 124 s and every Seedream picture 62.5 s, and Seedream with references needs more than that in
 * production (0 of 7 drawn). At 600 s the content stage has 270 s — 135 s a picture across two
 * waves, taken at the lease's start; every second the search and matcher spend before it comes
 * off that — and the painter its full 240 s window. Half the remainder is the content stage's
 * share (`carouselContentStagePlan`); a deck of three or more waves still divides that share
 * further, and the 45 s skip floor is below what Seedream needs, which ENG-724 §5 reads.
 *
 * What the number costs: a render whose function dies HOLDS its claim for this long — the step's
 * own retries land inside the lease and see `EFFECT_BUSY`, so nothing inside that turn re-runs it
 * either way; the variant row waits for the stranded-variant reaper (`STRANDED_VARIANT_AFTER_MS`,
 * asserted to exceed this in its test). The old 120 s default could expire after the draft was
 * saved but before the render checkpoint settled, turning partial success into an indeterminate
 * effect and inviting a duplicate full-pipeline call — so the wider lease stays on this one
 * operation. Production runs the executor in-process, where no client abort applies. In the
 * isolated-executor topology (`AGENT_EFFECT_EXECUTOR_URL` set — nothing runs it today) the tool
 * client aborts at 300 s and `sendAgentEffectCommand` refuses a longer `timeoutMs`, so its step
 * would fail while the route painted on; that topology has to raise the client's cap with the
 * lease, or cap this lease at the client's timeout, before this number is honest there. The
 * agent-effects route's test pins this under its `maxDuration`.
 */
export const RENDER_CAROUSEL_LEASE_SECONDS = 600
