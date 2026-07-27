# ENG-186 Phase A: Mission Control Routing Foundation

Date: 2026-07-27

## Decision

Phase A is limited to runtime-independent routing contracts and evaluation.
It does not modify the Vercel WorkflowAgent runtime under ENG-19.

The production capability registry must extend the typed tool registry introduced
by ENG-19 after that work lands. Phase A therefore does not add another
production tool registry to current `main`.

## Repository audit

- The pre-existing checkout was on `feat/seedream-5-0-pro`, had diverged from
  its remote, and contained untracked user files. It was not pulled, reset, or
  stashed.
- A safe `git fetch --all --prune` established `upstream/main` at `824e563c`.
- No prior ENG-186 implementation branch or commit was found.
- ENG-19 already contains a typed tool registry covering tool schemas,
  execution classes, approvals, availability, credit ceilings, timeouts,
  retries, and operation checkpoints.
- At audit time the ENG-19 branch was 29 commits behind `upstream/main` and 53
  commits ahead, so implementing a competing registry on either branch would
  create avoidable conflict.

## Phase A deliverables

1. Versioned decision schema.
2. Stable application-level reason codes.
3. Versioned video-routing policy.
4. Versioned evaluation corpus.
5. Offline evaluation harness and regression metrics.

The capability deliverable is implemented as a derived routing view. It accepts
the minimum canonical registration surface expected from ENG-19 and enriches it
with product routing metadata. If a product capability references a tool absent
from the canonical registry, it fails closed as disabled.

## Boundary with ENG-19

Phase A owns:

- normalized routing inputs;
- candidate eligibility and safe application-level rationale;
- selected route or clarification result;
- policy, corpus, and schema versions;
- offline measurements.

ENG-19 owns:

- durable execution and checkpoints;
- task and event persistence;
- approval waits;
- effect claims and paid-tool idempotency;
- retry, resume, and reconciliation.

Phase B will attach a committed `decisionId` to the durable tool call after the
ENG-19 interfaces are stable.

## Non-goals

- Recording private chain-of-thought.
- Replacing Vercel WorkflowAgent.
- Adding OpenAI Agents SDK to production.
- Rewriting `generate_video`.
- Enabling the planned paper-explainer route.
- Applying database migrations.
