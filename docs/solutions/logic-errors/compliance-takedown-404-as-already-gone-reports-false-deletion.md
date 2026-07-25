---
title: "Compliance takedown reported a post deleted that was still live: 404-as-already-gone plus routing on token presence instead of post provenance"
date: "2026-07-25"
category: "logic-errors"
module: "src/lib/social/platform-delete.ts"
problem_type: "logic_error"
component: "service_object"
symptoms:
  - "A compliance retract records a channel as taken down while the post is still live on the platform"
  - "retractPiece omits a channel from stillLive even though nothing was deleted"
  - "A LinkedIn delete is issued against a Post for Me post id that LinkedIn never issued"
  - "The no-stored-token branch is unreachable because the token loader throws instead of returning null"
root_cause: "logic_error"
resolution_type: "code_fix"
severity: "critical"
tags:
  - compliance
  - takedown
  - retract
  - postforme
  - idempotency
  - false-success
  - provenance
related_components:
  - background_job
---

# Compliance takedown reported a post deleted that was still live: 404-as-already-gone plus routing on token presence instead of post provenance

## Problem

After ENG-89 moved LinkedIn and X onto Post for Me, a compliance takedown of a LinkedIn or X post could report `{ deleted: true }` for a post that was still live. `retractPiece` then omitted that channel from `stillLive`, so the audit trail recorded a takedown that never happened.

## Symptoms

- Retract completes "successfully"; the post remains visible on the platform.
- The channel does not appear in `stillLive`, so no operator is prompted to remove it by hand.
- Nothing errors and nothing is logged — the failure is entirely silent.

## What Didn't Work

**Adding `linkedin` and `x` to the Post for Me platform set.** The first fix assumed the discriminator was "does the owner have a stored OAuth token" — no token means Post for Me manages it, so return the manual-takedown outcome:

```ts
const token = await downloadTokenData(client, ownerUserId, 'linkedin')
const access_token = token?.access_token
if (!access_token) return manualTakedown('linkedin')   // never reached
```

That branch is **dead code**. `downloadTokenData` *throws* when the object is missing — it does not return null — and the throw is caught by the caller's own `try/catch` and returned verbatim. The old message it replaced (`"LinkedIn token missing — reconnect required for delete"`) was equally unreachable for the same reason. The fix swapped one dead branch for another and changed nothing.

Worse, it left the dangerous half untouched: the branch that runs when the owner **does** still hold a legacy token. Production had 5 stored LinkedIn tokens and 2 X tokens, so that path was live.

## Solution

Route on the **post's provenance**, decided before any token lookup:

```ts
function isPostForMePost(externalId: string, payload?: Record<string, unknown> | null): boolean {
  if (payload && typeof payload.postforme_post_id === 'string' && payload.postforme_post_id) return true
  return externalId.startsWith('sp_')
}

// in deletePlatformPost, before the direct-API branches:
if ((platform === 'linkedin' || platform === 'x') && isPostForMePost(externalId, payload)) {
  return manualTakedown(platform)
}
```

`payload.postforme_post_id` is written at submission time; the `sp_` prefix is the fallback for rows that predate it. Legacy direct-integration posts (a `urn:li:` share or a numeric tweet id) still take the direct-delete path and still delete normally.

## Why This Works

Two independent defects had to line up, and the fix removes the coupling between them.

**1. `404` is deliberately treated as success.** For an idempotent retract that is correct — a post already removed should not fail the takedown:

```ts
if (res.ok || res.status === 404) return { deleted: true }
```

**2. Since ENG-89, a linkedin/x `external_id` is a Post for Me post id (`sp_...`), not a LinkedIn URN or tweet id.** So the direct path asked LinkedIn to delete an id LinkedIn never issued. LinkedIn answered `404`. Rule 1 read that as "already gone."

The 404 rule is only safe when the id being deleted is an id *that platform issued*. Provenance routing restores that precondition: the direct path now only ever sees ids from the integration that created them.

The token check could never have been the discriminator. Token **absence** is unobservable (it throws), and token **presence** says something about the *actor*, not about the *post* — an owner who happens to still hold a legacy token from months ago tells you nothing about how this particular post was published.

## Prevention

**Never let "the API said not-found" mean "the work is done" unless you can guarantee the identifier belongs to that API.** When an integration changes what an identifier means, every consumer that treats a not-found as success becomes a false-success reporter. Grep for `404` alongside a success return whenever a provider migration lands.

**Discriminate on the record, not on the actor.** The row carries what created it (`payload.postforme_post_id`, an id prefix); the actor's credential inventory is unrelated state that drifts independently.

**Check whether your "absence" branch is reachable.** A loader that throws on missing input makes every `if (!value)` branch below it dead. This one had been dead since before the migration and nobody noticed, because dead branches do not fail tests — they simply never run.

Regression coverage in `src/lib/social/__tests__/platform-delete-provenance.test.ts` asserts both directions, since fixing this in one direction can break the other:

```ts
it('never calls the LinkedIn API for a Post for Me post, even with a valid legacy token', async () => {
  const outcome = await deletePlatformPost(client, 'linkedin', 'owner-1', 'sp_gGk86cWl1AY2KsItpQix', {
    postforme_post_id: 'sp_gGk86cWl1AY2KsItpQix',
  })
  expect(outcome.deleted).toBe(false)          // the critical assertion
  expect(fetchSpy).not.toHaveBeenCalled()
})

it('still deletes a LEGACY direct-integration LinkedIn post through the LinkedIn API', async () => {
  const outcome = await deletePlatformPost(client, 'linkedin', 'owner-1', 'urn:li:share:12345', null)
  expect(outcome).toEqual({ deleted: true })
})
```

The second test matters as much as the first: a takedown that stops deleting posts it *can* delete is a compliance regression in the other direction.
