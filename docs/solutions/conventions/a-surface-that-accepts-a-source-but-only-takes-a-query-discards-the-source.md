---
title: "A surface that accepts a source but only takes a query will discard the source and still look successful — silent substitution is the failure mode to design against"
date: "2026-07-26"
last_updated: "2026-08-18"
category: "conventions"
module: "src/lib/ai/research-topic.ts, src/lib/agent/agent-tools.ts, src/lib/ai/read-operator-url.ts"
problem_type: "convention"
component: "agent_tooling"
severity: "high"
applies_when:
  - a user can hand the system a specific artifact (a URL, a file, an id, a document) through a free-text channel
  - the tool that receives it takes a QUERY, a TOPIC, a DESCRIPTION, or any other lossy re-encoding
  - designing a tool surface for an LLM agent that must honour a user-supplied input verbatim
  - reviewing a feature where "the model will pass it through" is the mechanism
tags:
  - silent-failure
  - agent-tools
  - source-fidelity
  - provenance
  - tool-design
  - eng-176
---

## The shape

Give a model a tool whose only input is a **query** and a user who supplies a **source**, and the model
will convert one into the other. It has no other move. The conversion is lossy and irreversible, and —
this is the part that makes it dangerous rather than merely wrong — **it succeeds**. The tool returns
a real result, the pipeline produces real content, and every status in the system says the run worked.

Measured on the A47 agent (ENG-176, 2026-07-25). Across all workspaces, 25 chat messages carried a
URL. Seven were YouTube links, which a dedicated tool handled. Of the remaining 18:

- **5 produced an honest refusal.** x.com, instagram.com, vimeo.com — the agent said it could not read
  the link and asked for the text. Annoying, visible, safe. **This is the half that got reported.**
- **13 produced no refusal at all.** Every news-article host. The agent replied *"Let me first research
  this topic"*, discarded the URL, invented a search query from it, and called `research_topic`. The
  operator believed their article had been read. It never was.

The visible failure was reported by a user within hours. The invisible one — 2.6× more common, and the
one that puts an unrelated source's facts under a byline — went unreported for months, and was only
found by querying `agent_messages` for URL-bearing user messages. One paste of a `thestar.com.my`
article about a named living person's cancer diagnosis produced a piece citing `google.com` and a
different outlet.

**A refusal is a bug report. A substitution is not.** Design accordingly: the failure mode you will
hear about is not the one that costs you the most.

## Why "the model should pass it through" is not a mechanism

Three fixes look sufficient and are not:

1. **Prompt guidance** ("when the operator pastes a link, read it"). The measured failure IS the model
   electing not to. A default the model can decline is not a default.
2. **A new dedicated tool** (`read_url` beside `research_topic`). A new capability is OPT-IN while the
   defect is a DEFAULT. The model called `research_topic` on 13 of 13 pastes; a second door it can
   ignore leaves substitution as what happens when it does.
3. **A guard on the tool that refuses a URL-shaped argument.** Necessary, not sufficient: it fires only
   when the URL literally survives into the argument. A URL the model has already turned into
   `"former minister diagnosed with stage 3c lung cancer"` is undetectable at that boundary — the
   evidence is gone by the time the guard runs.

What actually works is **widening the tool the agent already reaches for** so the source has a
lossless channel (`source_urls` beside `topic`), plus a **per-turn state machine the model cannot
write to**: the loop detects URLs in the operator's message at turn start — before the model has said
anything — and no content-producing tool may run while one is unresolved. The obligation then exists
whether or not the model notices the link, and anything the model *asserts* about the URL is a tool
argument, which by construction cannot resolve it.

## The generalisable rules

- **If a user can hand you a specific artifact, the tool must accept that artifact's own type.** A
  URL passed as a topic, a file passed as a description, an id passed as a name — each is a lossy
  re-encoding, and the loss is invisible downstream.
- **Detect the obligation on the INPUT, enforce it on the OUTPUT.** Detection at turn start is cheap
  and model-independent. Enforcement belongs at the content-producing tools, in shared dispatch rather
  than in each executor — three executors that each remember to check is three places a fourth can be
  added without one.
- **Server-owned state, per turn, passed by reference.** This repo already had the pattern
  (`TurnResearchState`, ENG-90 U10) for exactly the same reason: a decision that must not be steerable
  by tool arguments has to be recorded from a tool's own RESULT.
- **Unresolvable must mean nothing ships.** With no excerpt there is no evidence to cite, so a
  degraded path is a piece citing something nobody read. Refuse, name what failed, and offer the two
  things the user can actually do (paste the text, send a screenshot). Never fall back to the query —
  the fallback *is* the bug.
- **When you find a visible failure, go looking for its invisible sibling.** The x.com refusal and the
  news-article substitution are the same defect (no URL reader) wearing two faces. Fixing only the
  reported one would have shipped a fix that left the larger half untouched.

## Related

- ENG-170 (`docs/solutions/conventions/a-harness-that-mirrors-production-inherits-the-bug-it-measures.md`)
  is the same class one layer later: there the writer read a *different fetch of the same URL* than the
  gate judged. Here the operator names the corpus and the corpus is swapped underneath them.
- ENG-334 (`docs/solutions/conventions/a-value-the-server-already-owns-must-never-be-recited-back-by-the-model.md`)
  is this rule turned inward, and the reason the third bullet above is not self-executing. The
  per-turn state pattern was in place and carried only the fact that motivated it — the research
  outcome — while the article's *identity*, the other server-known fact of the same tool result, was
  still recited back by the model. It was mistyped by one character in production on 2026-08-17.
- Plan: `docs/plans/2026-07-25-006-fix-eng176-pasted-url-source-fidelity-plan.md`.
