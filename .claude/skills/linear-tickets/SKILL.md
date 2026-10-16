---
name: linear-tickets
description: >-
  Creates and updates Linear tickets for A47 work. Use at the start of every
  new request or new fix, before writing code, so the team can see who is
  working on what.
---

# Linear tickets

## Rule: every new request gets a ticket

When the person you are working with gives a **new request or a new fix**, create a Linear ticket **before you start the work**. Do not wait to be asked. Follow-ups that stay inside the same request update the existing ticket instead of creating a new one.

Tell the person the ticket ID and link in your first reply.

## Defaults

| Field | Value |
|-------|-------|
| Team | **Engineering** (`ENG`) |
| Project | Match the repo: **A47 Newsroom** here, **A47 News** for `a47news-nextjs`, **A47 Engine** for `a47-trigger` |
| Assignee | The person who asked (`me` in the Linear tools) |
| State | **In Progress** once you start |
| Label | `Feature`, `Improvement`, or `Bug` |
| Priority | Medium unless the person says otherwise |

## Title

Plain English, short, says what changes for the user. Start with the area when it helps, for example `Power Studio: …`.

## Description

Use these sections:

1. **What to change**: numbered, one item per change, in the person's own words where possible.
2. **Design**: Figma links and screenshots, if any.
3. **Where it lives**: the main files.
4. **Done when**: concrete, testable outcomes.
5. **Out of scope** or **Open question**: only when needed.

## While working

- Put the ticket ID in the branch, commit messages, and PR title (`ENG-1234: …`).
- Link the PR on the ticket.
- When the request changes mid-way, update the ticket so it stays the source of truth.
