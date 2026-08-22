# DashScope Qwen-Audio voice-cloning pilot

**Status: NO-GO — live pilot intentionally skipped on 2026-08-21.**

This is the required redacted evidence record for enabling Qwen-Audio voice-clone
creation. It contains no API key, recording, object path, signed URL, provider voice ID,
or raw provider response. The implementation is deployed-safe only while
`QWEN_AUDIO_VOICE_CLONING_ENABLED=false`.

## Required evidence before a GO decision

Run this only with a disposable, consented 10–20 second English or Bahasa Melayu sample
that is not a customer recording. Store it in the existing private
`voice-clone-samples` bucket and use a signed URL that expires within ten minutes.

| Check | Required record | Current result |
| --- | --- | --- |
| Singapore registration | Redacted endpoint, request ID, accepted prefix rules, and `create_voice` result | Not run |
| Private URL retrieval | Signed-URL expiry and provider HTTP fetch result; bucket remains private | Not run |
| Lifecycle | Redacted terminal status and polling timing | Not run |
| Synthesis | One short phrase converts to the Voice Studio audio contract | Not run |
| Deletion | Provider deletion succeeds before the pilot closes | Not run |
| Cost | Registration and synthesis line items, billable unit, maximum 10–60 second sample cost | Not run |
| Pricing decision | Approved whole-credit amount, approver, and date | Not approved |

## Decision

There is no GO decision. Do not set the creation flag to `true`, change
`VOICE_CLONE_COST`, or describe Qwen-Audio cloning as available until every row above has
dated evidence and a named pricing approver.

## Evidence-record template

When the gate is authorised, append only redacted values:

```text
Date and operator:
DashScope Singapore endpoint (redacted host/path only):
Request IDs:
Accepted prefix constraints:
Signed URL expiry (seconds) and provider fetch result:
Status transition and elapsed time:
Synthesis format result:
Deletion result:
Provider registration cost / synthesis cost / billable unit:
Approved creation credits, approver, and date:
GO or NO-GO:
```

