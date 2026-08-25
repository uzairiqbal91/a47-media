# U29 — Does anyone use the chat?

*Measured against production, 2026-07-14. Measurement only: this gates nothing (Decision #14, R-P1).*

## The number

**Nine user messages, ever. From one human.**

| | |
|---|---|
| User messages, lifetime | **9** |
| Distinct humans who have ever sent one | **1** |
| Conversations | 7 |
| Client workspaces touched | 3 of 9 |
| Staff who *could* have used it | 10 |
| First message | 2026-06-28 |
| Last message | **2026-07-14** — today, while this plan was being written |

## The plan's read of this was right in outcome and wrong in mechanism

The plan says: *"Zero of seven `agent_tasks` ever completed, and `agent-loop.ts:305` marks an iteration-exhausted run `completed` — **it lies about finishing.** So the silence may mean 'nobody wants this,' or it may mean 'the two people who could reach it hit a product that didn't work.'"*

Three corrections, all from the data:

**1. It was one person, not two.** `SELECT count(DISTINCT triggered_by) FROM agent_tasks` → **1**.

**2. Zero tasks completed — but not from iteration exhaustion.** All nine `agent_tasks` are in exactly one state:

```
status  | n |   first    |    last
--------+---+------------+------------
paused  | 9 | 2026-06-28 | 2026-07-14
```

`paused` is what `agent-loop.ts` writes when the model replies in text and calls no tool (TRIAGE #290 — the multi-turn conversation state). The iteration-exhaustion path the plan cites — the one that marks a run `completed` when it merely ran out of loop iterations, and *does* lie about finishing — **has never fired.** Not once. The lie is real code, and it is worth removing, but it is not what happened here.

**3. And the agent was not broken. It called tools.**

```
role   | message_type |  n
-------+--------------+----
agent  | text         | 25
agent  | tool_call    | 22
user   | text         |  9
```

**Twenty-two tool calls across nine turns.** The agent searched, generated, listed. It worked. It simply never called `complete_task`, so every turn ended `paused` rather than `completed` — which, for a chat, is arguably correct behaviour being read as a failure by a status enum that was designed for jobs.

## So what does the silence mean?

**It means one person tried it nine times and nobody else could.** Both halves matter:

- **Eight of ten staff got a 404** the moment they opened a colleague's workspace and used its chat — the `created_by` gate (fixed in U3). They could *see* the workspace; the chat's own endpoints refused them. The demand signal was never allowed to form.
- **The agent's tools returned nothing worth having.** `list_content_feed` and `publish_content` filter on `content_outputs.client_workspace_id`, which had **zero writers**. Measured today, before this plan's fix ships: **0 of 1,500 content_outputs are bound to a client** — and **0 automations** carry a `client_workspace_id` at all. The agent could search articles and generate content, but the moment it looked at the client's own feed, it saw an empty workspace and said so.

That is not "nobody wants this." That is *nobody could have wanted this yet.* The product told its one user, nine times, that their client had produced nothing.

## What this changes

**Nothing about whether to build the runtime.** Andre decided that regardless (Decision #14). This was never a gate.

**What it should be tuned for**, which is the question U29 actually exists to answer:

> *If staff don't converse but automations run constantly, the runtime should be tuned for unattended background work, not for chat.*

The honest answer today is **we still cannot tell**, and now we know exactly why: the confound was not one bug but three, and all three are only now removed —

1. cross-staff access (U3),
2. content bound to its client (U1),
3. a brand voice that is the approved one (U4).

**Re-measure after client #1 has been running for two weeks.** That is the first moment this number will mean anything. Until then it measures the bugs, not the demand.

## The one qualitative signal available

**Ask the person who sent the nine messages.** They are the only human who has ever used this surface, they used it as recently as today, and they hit every one of the three bugs above. Ten minutes with them is worth more than another month of this table.

## Reproduce

```sql
SELECT
  (SELECT count(*) FROM agent_messages WHERE role = 'user')                     AS user_messages_ever,
  (SELECT count(DISTINCT triggered_by) FROM agent_tasks)                        AS distinct_humans,
  (SELECT count(*) FROM content_outputs WHERE client_workspace_id IS NOT NULL)  AS bound_to_a_client,
  (SELECT count(*) FROM content_outputs)                                        AS content_outputs_total,
  (SELECT count(*) FROM automations WHERE client_workspace_id IS NOT NULL)      AS client_automations;

SELECT status, count(*) FROM agent_tasks GROUP BY status;
SELECT role, message_type, count(*) FROM agent_messages GROUP BY role, message_type;
```
