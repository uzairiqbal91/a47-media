# Concepts

Shared domain vocabulary for this project — entities, named processes, and status concepts with project-specific meaning. Seeded with core domain vocabulary, then accretes as ce-compound and ce-compound-refresh process learnings; direct edits are fine. Glossary only, not a spec or catch-all.

## Compliance gate

### Compliance gate
The fail-closed control a regulated content piece must pass before it can publish: mandatory disclaimer injection, an advisory rule-check, and a forced independent human approval, with the approved version pinned and re-checked at publish time.

### Compliance piece
A unit of regulated content tracked through the gate, carrying its own status and version and bound to a workspace and an underlying content output. A piece exists only for regulated workspaces; non-regulated content never enters the gate.

### Regulated workspace
A client workspace whose compliance jurisdiction is configured. Regulated-ness derives from the workspace jurisdiction (and from a piece already existing), never from request input; clearing the jurisdiction after a piece exists does not un-regulate that piece.

### Approved artifact
The exact editorial content a human approver signed off, pinned by a content fingerprint at approval and re-validated at publish so divergent bytes are refused.

The fingerprint covers the editorial copy and the rendered media. Fields supplied at publish time — most notably the social caption — fall outside it and must be gated separately at the publish chokepoint, or they ship unreviewed.

### Publish chokepoint
The single server-side check every publish path must call first. It refuses to publish a regulated piece without a live independent approval, an unchanged approved artifact, a fresh ruleset, and a caption clear of prohibited phrases; for non-regulated content it is a strict no-op.

### Advisory check
The automated prohibited-phrase scan over content. It flags (warn or fail) but never auto-approves or auto-blocks the binding decision — the binding control is the human approval. The one place a fail result hard-blocks is the caption pre-screen at the publish chokepoint.

### Ruleset
The effective set of compliance rules keyed by jurisdiction, format, and category — an A47 baseline that per-workspace overrides may tighten but never relax. A ruleset is pinned by snapshot to each approval and re-resolved at publish to detect drift; both disclaimers and prohibited phrases are ruleset entries.

### Disclaimer
Mandatory regulatory text keyed by jurisdiction and format, injected into the artifact and re-validated for content-equality at publish.

### Separation of duties
The rule that the binding approver must differ from the content's creator and last editor, enforced inside the database transition and never satisfied by staff status alone.

### Audit chain
The hash-chained, tamper-evident, append-only log of every gate transition — capturing prompts, edits, approver, decision, output hash, and ruleset version — written atomically with the transition. A chain-verification failure fails publishing closed.

### Checkpoint
The last audit-chain position an independent witness re-verified clean and pinned, so the publish chokepoint can re-verify only the entries after it instead of re-walking the whole chain from genesis each time.

A checkpoint advances only after a clean verify, and is invalidated the moment any verification detects a break — which forces the publish path back to a full from-genesis verify that re-detects and blocks. So a tamper at or below the checkpoint is never trusted just because it sits inside the already-verified region; and with no checkpoint at all, the publish path verifies the entire chain (fail-closed: more work, never less).

## Credits

### Credit
The prepaid usage unit a publisher spends to produce AI output; each generation (video, image, avatar, etc.) costs a number of credits priced to preserve margin over the underlying provider cost.

### Credit deduction
The act of charging a publisher's balance for a generation. It is **atomic and upfront** — committed by a Postgres function before the paid external call is made, never a read-balance-then-update in application code — so a timeout or concurrent request can neither overspend nor yield free output. An insufficient balance fails the operation (the caller surfaces it as a payment-required refusal) rather than letting the work proceed.

### Credit refund
The reversal of a deduction when a generation fails or is cancelled. It is **idempotent** — guarded so a given generation is refunded at most once — and must gate on whether the charge actually committed, not merely on whether a refund has happened yet, so a never-charged row can never mint credits. The refund amount is the stored charged amount, never recomputed from a rate that may have drifted.

## Story Studio

### Story project
The top-level Story Studio unit: a publisher's idea, brief, or chapter turned into a multi-shot vertical video. Its creation-time choices — genre (with an optional drama sub-genre), visual style, spoken language, aspect ratio, and narration voice — are locks that apply to every render in the project and are not edited later.

### Episode
A numbered chapter within a Story project, carrying the beat sheet and the wizard's current step. The episode is the unit that gets voiced and assembled into a finished film; a project may hold several, and a series shares the project's reference assets and style locks across all of them.

### Beat sheet
The ordered list of story beats for an episode — the narrative plan its scenes and shots are generated from.

### Scene
An ordered segment of an episode, holding a description and the script text that becomes the spoken voiceover narration for that segment. A scene owns its shots.

### Shot
The atomic render unit within a scene: one keyframe-driven video clip with its own motion prompt, duration, and transition to the next shot.

A shot carries two independent status concepts — a keyframe lifecycle (none → generating → ready → approved) and a video lifecycle (none → queued → rendering → completed → failed). Re-rendering an already-completed shot detaches its prior generation so the status reconciler cannot flip it back to completed before the new clip lands; the old clip survives as a selectable version.

### Reference asset
A project-scoped character, environment, or style image that conditions keyframe and video generation so look and identity stay consistent across shots. Regenerating a reference does not auto-regenerate the shots that already consumed it — they are flagged Stale instead.

### Keyframe
A shot's generated opening still — the frame the video model animates from. Approving the keyframe gates the video render. A match-cut transition adds an ending keyframe so the next shot can echo this shot's closing composition.

### Visual style
The project-level art-direction lock (e.g. cinematic, anime) injected into every reference image and keyframe so the whole project renders in one look. Enforcement is soft: it rests on reference-image conditioning, not a hard seed, so some drift between frames is expected.

### Transition
How a shot follows the previous one in narrative order: a continuous shared-frame handoff, a hard cut, or a match cut where the next shot's opening composition echoes this shot's ending frame.

### Stale
A status flag marking a scene or shot as out-of-date because an upstream input it consumed changed — a regenerated reference asset or a changed visual style. It prompts the user to regenerate the affected work rather than auto-spending credits, and any queued render on a staled shot is dequeued.

### Archive (on delete)
Story Studio's recoverable soft-delete for media: deleting a project or shot removes the database rows but moves the associated images, clips, and narration audio under an archive prefix instead of erasing them. It is best-effort — a storage failure never blocks the row delete.

## Relationships

- A **Compliance piece** belongs to one **Regulated workspace** and has at most one live **Approved artifact**.
- The **Ruleset** supplies both the **Disclaimer** set and the prohibited phrases the **Advisory check** scans for.
- The **Publish chokepoint** enforces the **Approved artifact**, the current **Ruleset**, **Separation of duties** (transitively, via the approval it requires), and a clean caption.
- The **Audit chain** is per workspace and records every transition of every **Compliance piece** in that workspace.
- The **Checkpoint** is the per-workspace trusted resume point into that workspace's **Audit chain**; the **Publish chokepoint** verifies only the chain past it, and a detected break revokes it.
- A **Story project** owns its **Episodes** and **Reference assets**; an **Episode** owns its **Scenes**; a **Scene** owns its **Shots**.
- A **Shot** draws on the project's **Reference assets** and **Visual style**, and its approved **Keyframe** drives its video render; because reference assets and visual style are project-scoped, they span every **Episode** of a series.
