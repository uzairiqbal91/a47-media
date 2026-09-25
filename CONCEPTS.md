# Concepts

Shared domain vocabulary for this project — entities, named processes, and status concepts with project-specific meaning. Seeded with core domain vocabulary, then accretes as ce-compound and ce-compound-refresh process learnings; direct edits are fine. Glossary only, not a spec or catch-all.

## Clients & workspaces

### Client workspace
A staff-managed container for one client's brand setup, content, and agent configuration — the unit the Clients section and Mission Control are organized around. A Regulated workspace is a client workspace that additionally has a compliance jurisdiction configured.

Access follows a single predicate: a workspace may be acted on by its creator or by any staff member. Reads and writes use the same rule — an earlier model that kept writes creator-only while letting reads widen to all staff was the source of a recurring bug, because a surface that lists workspaces and a surface that opens them then disagree about who is allowed in (see Cross-staff visibility).

### Brand Book
The chaptered form of the workspace Brand tab — Voice, Rules, Look, Sound & Video under an identity header — planned as the canonical, editable, PDF-exportable brand document and the only post-live adjustment surface (`docs/plans/2026-08-26-1314-feat-onboarding-brandbook-redesign-plan.md`). Every edit made in it reaches subsequent generated content automatically; onboarding, by contrast, happens once and is never returned to.

### Build board
The planned live view of a client's onboarding pipeline: one row per generation step, each in a visible state (done, working, waiting on you, needs input, queued, failed, unknown, not applicable), derived on each poll from outcome tables plus per-step run rows rather than from a single stored status record. The only row that blocks on a human by design is the interview-transcript paste; the board completing becomes the Receipt.

### Receipt
The planned final onboarding screen: a plain-English summary of everything the system now knows about a client, whose one "Looks right — apply" click fires three existing idempotent writes — promote the Master Lens to Definitive, confirm the writer constraints, approve the editorial guideline — making it the sole transition that takes a workspace live. The click is a recorded review, never a read gate: the writer already reads the latest saved guideline.

### Sample Lens
The first brand-voice profile derived for a client workspace, extracted from a handful of the client's own existing pieces. It is the pipeline's starting point and a working draft, never the voice content is generated from — that role belongs to the Master Lens.

### Q&A Lens
The intermediate brand-voice profile produced from the client's answers to the onboarding interview, combining what the writing samples showed with what the client said about themselves. It is a step on the way to the Master Lens rather than a destination: the pipeline generates it and consumes it without surfacing it as something the account manager reviews.

### Master Lens
The brand-voice profile bound to a client workspace that governs how its content sounds, synthesized from the Sample Lens and the Q&A Lens. A workspace becomes production-eligible only once its Master Lens reaches the Definitive state; until then it has no lens or only draft versions.

What reaches a model is the **whole approved document**, through one shared assembly every generation consumer uses. It used to be a reconstruction from six structured fields, rebuilt independently at five call sites while the approved document sat unread in the same row — which measured out as the writer reading 59% of the lens, with a third to two-fifths of approved voice guidance reaching no model at all, the Voice Fidelity Sample among it. A lens version carrying no document falls back to the six-field reconstruction, and that fallback is keyed on the document's **absence** — never on its length or quality, since a short lens is what that client's lens is.

Assembly refuses rather than degrades: a document over its size budget, or a row read without the field naming which kind of lens it is, is an error and not something to trim or guess at. That refusal only stays visible if every caller keeps it visible — a caller that must not fail (see **Ops alert**) will absorb it, and the voice section is then omitted from the prompt entirely rather than marked as missing, which reads downstream exactly like a workspace that never had a lens.

### Lens version
An immutable snapshot of a lens's content. Every generation or edit writes a new version rather than mutating the previous one, so a lens is a series of versions rather than a single mutable document, and exactly one version of each lens is *current* at a time.

Status lives on the version, not on the lens: **current** means "the latest snapshot", while **Definitive** means "the one promoted into effect". The two are independent, which is what allows a Definitive version and a newer draft to coexist after a re-generation.

### Definitive
The status of the Master Lens version promoted to a workspace's canonical, in-effect brand voice, as opposed to draft versions. A client workspace surfaces in Mission Control only when its current Master Lens version is Definitive; a lens-less or draft-only workspace is gated out and lives in the Clients CRM instead.

Definitive is a property of a **version**, not of the lens, and promotion changes only that status — it never rewrites the version's content. Two consequences follow. Re-generating produces a new current version that is not Definitive, so a workspace can hold a Definitive version and a newer draft at once, and promotion is what moves the status forward rather than the act of generating. And because the content is untouched by promotion, a version's stored content is not evidence of its own status: anything deciding whether a lens is Definitive must read the status the promotion actually sets, not a copy of it embedded in the content. Promotion is also idempotent — re-promoting an already-Definitive version is a no-op that reports the existing state rather than an error.

The status is **Server-managed**: only the service identity may set it, and at most one version of a lens may hold it, both enforced at the database boundary rather than by the routes that happen to write it.

### The approved lens
The version of a workspace's lens that every reader must resolve to: its **Definitive** version, whether or not that version is also the current one. Currency is not part of the definition — after a re-generate the Definitive version is no longer current, and filtering on currency first is what once made the generation path refuse to run ("House Lens not found") while the agent's brand document served the newer unapproved draft as the client's voice.

Some lenses can never hold a Definitive version — only Master versions are promotable, and personal workspaces run on Sample and Q&A lenses. For those, and only those, the newest current version *is* the approved lens. A Master Lens that simply has not been promoted yet is a distinct state: it is awaiting promotion, not approved, and its draft is not served in place of one.

### Confirmed writer constraints
The numeric writing rules a named person has attested on a client's behalf — sentence and paragraph limits, whether an opening summary is required, how long an article may run. Distinct from the lens: the lens describes how the client *writes*, these are limits the finished piece is *held to*. Nothing is in force until a person confirms it, and the attestation records who and when.

They arrive in **groups read all-or-nothing**, and a group's emptiness is meaningful rather than merely absent: a confirmation whose whole group is unset is a valid older attestation, while a half-set group is not trusted. So a group's fullness carries a **mode** as well as values — populating a previously-empty member can change what the system *does*, not only what it knows (see **Capability switch**). Groups are independent of one another, and that independence does real work in both directions: it lets an older attestation stay valid when new rules are added, and it lets a harmful confirmation be undone by clearing one group without discarding the rest.

What a half-set group *costs* is decided per group, and the two dispositions are opposites on purpose. A group whose values rewrite a client's prose refuses loudly, because acting on a half-written rule would edit real work against a limit nobody attested. A group that merely judges the finished piece degrades to checking nothing, because refusing on a half-written rule would reject every article a half-configured client ever produces. Read a group's disposition off what its presence switches on, never off the fact that it is a group.

### Capability switch
A stored field whose **presence** — not its value — turns a behaviour on. In a form or a table it is indistinguishable from an ordinary value: it has a type, a sensible number in it, and a label describing a limit rather than a mode.

The hazard is that consent given to the *value* is silently taken as consent to the *behaviour*. Someone confirming a set of correct numbers has agreed to those numbers; they have not agreed to start a checker editing and flagging every future piece, and for a long time nothing in the interface said otherwise. Two rules follow. When one action writes a group of fields, ask of each member whether its presence selects a code path — and give any such member its own consent, its own explanation, and its own test. And read *zero occurrences in production* as a warning rather than a reassurance: a path nothing has ever entered has never been observed to work, and putting a better affordance in front of it raises the chance of entering it while changing nothing about what waits there.

The consent, where one has been added, discloses the *behaviour* that starts rather than the field that changes, says it in the operator's language, and is asked only while the behaviour is not already running — a confirmation that demands the same acknowledgement every time teaches people to click through the one that matters.

### Save-always disposition
The rule that no outcome of a post-generation checker may discard the piece: one repair attempt, then keep the original body, save it, and carry a flag or verdict forward. A checker whose repair fails produces a flagged article, never no article. The §15 compliance check was built to it; the article-requirements arm predates it and violated it — the contrast between a run that fails and a piece that is flagged is the whole disposition.

A flag written under it is a request for attention, not a refusal, and the distinction has to survive contact with the next engineer: it lands on a column that looks exactly like the ones every publish gate is required to read (see **Gate-read select**), so the reason it must not be read there belongs beside the column, the write, and the list it is being kept out of. A second rule travels with it: a stamp made before a later stage can still rewrite the piece must either be re-checked against what actually ships or say plainly which version it describes — otherwise a clean stamp quietly vouches for prose nobody checked.

### Article-shaped content
Prose that has the structure of a finished article — markdown headings plus reader-facing length — judged by that shape alone, never by how it is labelled. The distinction matters because the label is the author's own choice: the same gate-bypassing prose has arrived in chat presented as a finished article and, a day later, as "what I found from research". A prohibition or detector that keyed on the label would be routed around by rewording; one that keys on shape is not. Short quoting — a headline, an excerpt of a saved piece, a list of source titles — does not have the shape and is not covered.

### Mission Control
The staff cockpit for every client workspace. Its front page is a **launchpad** for account managers: a tile per live client that opens the workspace in one tap, a one-line health check above it, four fold-away rows with counts below it (Needs you, Onboarding, Test clients, Platform alerts), and a by-the-numbers strip last. The folds sit below the tiles rather than above them — the clients are what people come for.

**Live** means the workspace is unlocked — the same rule its own front door enforces — and not archived, not a personal scratch workspace, and not a Test client. It deliberately does *not* mean "Master Lens is Definitive": the two can disagree, and a Definitive-but-locked client would get a tile that bounces. The desktop sidebar's client list uses this same live rule, so the count and the grid agree; the broader Clients CRM lists all client workspaces regardless of either.

Below 1024px it shares the dashboard's bottom tab bar, with Mission Control pinned for staff.

### Test client
A client workspace staff have flagged with a stored switch (`client_workspaces.is_test`) as not a real client — a sandbox or QA workspace. The flag, not the name, decides it: a flagged workspace leaves the Mission Control launchpad grid, the health-check counts and the by-the-numbers totals, and lives only under the Test clients fold, whatever its onboarding state. Its stuck items still reach Needs you, sorted after the real clients, because a failed run on a sandbox still needs a person.

Set and cleared from the Add client and Edit client dialogs. Every flip is recorded in the client audit log — the flag makes a client vanish from where everyone looks, so it is not allowed to be silent.

### Needs you
The operator-facing name of the exception queue on Mission Control: everything across every client that is waiting on a human — content awaiting review, compliance approvals, failed runs and tasks, stuck agent work. On the launchpad it is a fold that groups its items **per client**, with a kind breakdown ("5 awaiting review · 1 failed run"), rather than listing one row per item.

It counts the true total while listing a capped set, and says so when the two differ. That total spans every client including Test clients — unlike the live-client and produced numbers beside it, which exclude them — because a failed run on a sandbox still needs a person. A third state matters as much as the count: when a lane's query fails the answer is "can't count what needs you", never "nothing needs you" — a zero produced by an outage is the most reassuring sentence the page could print, and the least true.

### Cross-staff visibility
The rule that any staff member can see, open, and act on every client workspace regardless of who created it. It is one half of the single access predicate, the other being the workspace's own creator.

The rule it encodes is that a surface listing workspaces and a surface opening them must share one access model. Splitting them — letting reads widen to all staff while writes stayed creator-only — meant staff could open a colleague's workspace and be refused the instant they used it. That split has shipped as a bug more than once, which is why the two halves are now one predicate rather than two models to keep in sync.

### Editorial guideline
The brand document for a client workspace — simultaneously the client's profile and the thing whose approval unlocks the workspace. **Since ENG-404 (2026-08-24) the writer reads its CURRENT SAVED version**, approved or not: a saved edit is live on the next piece, and a guideline that has never been approved reaches the agent in full rather than as nothing at all. Approval remains a recorded milestone and still unlocks the workspace; it no longer decides what the writer reads (see Edited since approval).

It is **not** the brand voice, and it is not the only thing carrying one. The voice is the Master Lens, which reaches the agent's brand document and every generation stage on its own path; the guideline reaches the agent's brand document — as a Generation view rather than in full — and the per-masthead anti-slop declaration, and no generation prompt at all. An instrumented trace of five live runs found zero guideline fields in any prompt. The glossary previously called it "the only form of the brand voice the agent is given", which was wrong in both directions: it overstated the guideline's reach and it erased the lens's.

It is also **not** the client's Visual identity, which belongs to the Brand kit. The guideline once carried a duplicate copy of it, read only by an unshipped module while every image the system produced was branded from the brand kit's copy. Three artifacts divide the client cleanly: the lens owns voice, the brand kit owns look, and the guideline owns the business rules a human must assert and no amount of the client's own writing could reveal.

### Config Seeder
The model pass that drafts a client's Editorial guideline — turning the Master Lens, the client's sample work, the onboarding interview and the workspace's own metadata into a filled-in set of guideline fields, each carrying a Status marker. It produces a draft for a human to correct, never a finished document: a field it cannot infer comes back explicitly marked as awaiting a person rather than guessed at or left ambiguously blank, and it is instructed never to mark anything confirmed on its own behalf.

It emits a structured payload against an exact field contract, and that contract is checked after generation rather than trusted from the model. Key matching is exact, with one bounded exception: a key the model shortened may be restored to the declared name it unambiguously belongs to, and never to a name the contract does not already declare — so the check can forgive a relabelling but can never invent a field, which is the difference between a loud refusal and a plausible wrong document. A run that fails the check writes nothing at all, so a rejected draft leaves the existing guideline untouched. A run that succeeds lands unapproved — and since ENG-404 that means it is LIVE and unapproved, not withheld until someone signs it off (see Edited since approval).

### Status marker
The per-field record of where an Editorial guideline field's value came from and how far it can be trusted — inferred by a model, taken from a documented default, confirmed by a named human, or explicitly still awaiting one. It travels with the value rather than beside it, so every field carries its own provenance and the document as a whole never has to be trusted or distrusted wholesale.

Two rules give the markers their force, and they are enforced very differently — which is itself worth knowing. A confirmed field is **protected in code** from later automated passes: research and re-inference may fill or refresh what is still inferred or defaulted, and cannot overwrite a human's correction. But the rule that a machine must never *set* a marker to confirmed is **only asked for, in prompt text** — the drafting model is told not to, and nothing downstream rejects a payload that disobeys. The asymmetry matters because the second rule is the one carrying the meaning: a marker a machine could set to confirmed would make the field indistinguishable from one a client had actually asserted, which is the whole distinction the guideline exists to carry (compare Red line, which is stated rather than inferred by definition). An unenforced rule of that weight is a standing liability, not a guarantee.

Part of it is now enforced at the write, and it is worth being precise about which part. A
machine-sourced save may declare only the non-confirmation markers, so nothing running without a
person can assert either confirmation marker on any field. What remains unenforced is the
human-sourced edit path, which still sets a confirmation marker on the field it touches without
anything checking that a person meant to confirm it. The Company fact sheet goes further than either
— see that entry — confirming per individual claim against a verified actor rather than per field.

### Generation view
The subset of an Editorial guideline that the writer agent is actually given, rendered as its own document. The full guideline remains the human-facing record and the export; the generation view is what a model sees, and the two are separate artifacts rather than two renderings resolved on demand.

Two properties make it worth naming apart from the guideline. It is a **snapshot taken at approval**, not a live projection — the agent reads what approval froze, so editing a guideline, or changing which fields the view includes, reaches no model until that guideline is approved again. And because the included field set is not fixed, the view has a *stale* state distinct from an absent one: a snapshot written under an earlier field set is populated, well-formed, and wrong. Anything deciding whether to refresh one must therefore compare it against a freshly rendered view; testing whether it exists answers a different question, and answers it confidently.

An approval predating the view falls back to the whole guideline, and that fallback is keyed on the view's **absence** alone — a view that exists but is empty serves nothing rather than falling back, because falling back there would restore the entire document on exactly the clients that asserted no rules.

### Edited since approval
*Avoid:* Edits since approval

The state of an Editorial guideline whose current version has been changed in place since it was last approved.

**As of ENG-404 (2026-08-24) this is a record, not a gap.** The writer reads the CURRENT SAVED version, so the client's newest words are live the moment they are saved. Approval is a recorded milestone — who signed off, and when — and no longer a switch that decides what the writer reads.

That reverses what this entry said before, and the reversal was the point. Under the old rule the agent kept serving the snapshot the last approval froze, so an operator who edited and did not re-approve got no effect and no signal: an instrumented trace found guideline edits reaching no model at all until re-approved. "My change did nothing" was frequently true and always invisible. KD7 settles the trade: steering speed wins, and the publish-time compliance gate is the backstop approval was standing in for.

Two consequences worth holding on to:

- **Creating a new version is no longer the severe case.** Regenerating a guideline or rolling back to an earlier one used to leave the agent with no guideline at all until someone approved again. The new version is now simply live. Both events — editing in place and creating a version — reach the writer the same way.
- **Unapproved and live is a real state, and it is surfaced rather than silent.** A client's rules can govern its output with nobody having signed them off. That still raises the never-approved signal and still shows in the writer-inputs panel; what changed is that the guideline is being read, not ignored.

### Company fact sheet
*Avoid:* Company facts, client facts, the research

A per-client list of factual claims about the client's own company — history, products, key people,
market position — each carrying the source URL it came from. Researched by an AI, and **inert until
a named human confirms it, one claim at a time**.

The confirmation is the whole concept. An unconfirmed fact reaches nothing: not the chat prompt, not
the writer prompt, not the rendered generation view. It is not "shown with a caveat" and not
"weighted lower" — it is absent, because the failure it prevents is a false statement about a real
company appearing in published work under that company's own masthead, which no caveat inside a
prompt can prevent.

Two properties follow from that and are easy to lose:

- **Each fact is its own item with its own marker.** Confirming one does not confirm its neighbours.
  A single marker over a field of five claims would make one person's judgment about one sentence
  into an endorsement of four they never read.
- **The research can never produce a confirmed fact, and cannot cite what it did not find.** A claim
  whose source URL is not among the ones the search actually returned is dropped, because a
  model-invented URL is indistinguishable from a real one to a human skimming the confirm screen —
  and if a fabricated citation could be stored, "cited" would mean nothing. Unlike the general rule
  described under Status marker, this one is enforced where the write happens rather than asked for
  in prompt text: a write with no human behind it cannot **create** a confirmed fact — a
  confirmation arriving without one is downgraded to pending, while an existing confirmation is
  carried forward untouched rather than re-attributed. One path is outside that guarantee: the
  initial drafting pass that seeds a guideline stores the model's payload as written, so the
  protection begins at the first edit rather than at creation.
- **A confirmation records who and when, and that record is load-bearing beyond audit.** The
  confirming person and the moment they confirmed are written from the verified session, never taken
  from the request that asks for the confirmation — the stamps *are* the audit record, and a
  forgeable audit record is worth nothing. Re-saving the sheet carries an existing confirmation
  forward untouched rather than re-attributing a colleague's judgment to whoever edited the form
  next. The timestamp then does a second job: the prompt block is capped, and it keeps the most
  recently vouched-for claims, so a confirmation with no time on it does not merely leave the trail
  incomplete — it silently randomizes which claims about the company reach the writer at all.

### Writer-inputs record
*Avoid:* Prompt log, input audit

A per-generation record of what the writer actually read: which lens version, which guideline
version, which brand kit, and which sections were absent. Stored as **references and hashes, never
copies** — the point is to say *which* document fed a piece, and a copy of a document is a second
truth that can drift from the first.

It exists because the question "did my edit reach the writer?" had no answer. An instrumented trace
found zero guideline fields in any generation prompt, so "my change did nothing" was frequently true
and always invisible.

The panel built on it reports its state by ASSEMBLING the real prompt rather than describing it — a
panel that describes what the writer probably reads is a second implementation of prompt assembly,
free to disagree with the first, and then the panel becomes a new way to be confidently wrong.

It distinguishes two states that must never render the same. **Not live** means the operator saved
something the writer will NOT read. **Awaiting first use** means they saved something the writer
WILL read, but nothing has been generated since — nothing is wrong. Collapsing them cries wolf on
the normal case and teaches operators to skim past the one that matters.

### Lens review
*Avoid:* Lens QA, lens check

An AI reading of a finished Master Lens against the material it was built from, reporting four kinds
of fault: the Lens contradicts itself, the client's own writing disproves a rule it states, something
the client said in the interview was dropped or reversed, or the guidance is too vague for a writer
to act on. It runs automatically after every Master Lens creation and on demand.

Nothing about it blocks anything (R24). It never gates promotion, never gates generation, and a
client whose review failed is exactly where they were before the feature existed. A **failed** review
is therefore a first-class state that must stay visible: "no findings" and "the review did not run"
are the same empty screen unless the interface insists on the difference, and the second is where an
operator wrongly concludes their Lens has been checked.

What earns it an operator's attention is one rule: every finding carries **verbatim quotes**, every
quote is checked against the source the model named, and one unmatched quote voids the entire run
rather than dropping that finding. A model that fabricated one quote was not reliably reading the
document for the others, and a card that says "your lens says X" is worth reading only while that has
never once been false.

Two calibrations inside that check are load-bearing in opposite directions. Whitespace runs are
collapsed before matching and **nothing else is** — "verbatim" has to survive markdown line wrapping,
or every long quote fails and the check becomes a random failure generator instead of a fabrication
detector; but case, punctuation and wording must match exactly, because those are what a fabricated
or tidied quote gets wrong. And a quote must appear in the source it **named**, not merely in some
source: a true quote under a false label reads as correct and sends the operator to edit a passage
that is not in the document they open, which is worse than a fabrication.

An operator walks the findings card by card and finishing applies the accepted rewrites as one new
lens version. That version inherits both `is_definitive` and the client's Confirmed writer
constraints from the one it replaces, so accepting a review never promotes a lens and never withdraws
what the client agreed to.

### Red line
A client's absolute prohibitions and requirements, stated in the Editorial guideline — the highest-authority instruction the client ever gives. They are what the client would treat as a breach if published, so unlike a stylistic preference there is no version of the piece that trades one away for a better sentence.

Two things distinguish a red line from every other instruction in the system. It is **stated, not inferred** — no amount of the client's own writing reveals it, which is why it lives in the guideline rather than the lens. And it is **not enforced by the prompt**: measured across seven live articles carrying an unfakeable literal red line, the writer honoured it four times, and hoisting it out of its buried position changed nothing. A red line is therefore a claim the finished piece must be checked against, not a rule the prompt can be trusted to carry. That check is a judged one and it starts **Detect-only**, because a red line is prose rather than a countable limit: the Enforcement loop can measure a sentence's word count and repair it, and nothing can measure "don't pick sides" without a model's judgment and that judgment's own error rate.

Detect-only is a starting posture, not a permanent one, and what licenses leaving it is the *disposition* of an adverse verdict rather than any improvement in the judgment's accuracy. A verdict that would discard the client's work must wait for a measured error rate; a verdict that merely withholds clearance — the piece is saved intact and publishing waits for a named human — costs an operator a delay rather than an article, and may ship while its own false-flag rate is still unmeasured. The two are routinely conflated, and the distinction is what decides whether an unproven judged check can enforce.

### Compliance verdict
The recorded outcome of judging a finished piece against its client's Red lines — the only durable evidence that the check ran at all, and the value the publish gate is designed to read. That gate is not shipped: nothing in the running system refuses on this value today, so the refusal semantics below describe the contract, not current behaviour.

Three properties make it easy to misread. **Only some non-judgements write a value.** A workspace that states no red lines is a real answer and is recorded as *not applicable*; a judge that failed is recorded as *judge failed*; a piece edited after an adverse verdict is recorded as *stale*. But a piece the check never entered — a format outside its seam, an article whose body could not be resolved, a workspace the enforcement switch excluded — records nothing at all, and neither does a piece created before the check existed. **An absent verdict is therefore not one state; it is at least four, and nothing on the piece distinguishes them.**

And **the check produces more than one finding, and only one of them can refuse.** The verdict is the
judged reading of the client's prose and nothing else; a countable limit — the length band — is
measured separately, recorded beside the verdict, and is advisory only. Both halves of that
arrangement are recent, and each reversed an earlier one: a limit breach used to decide the verdict
on its own, and the measurement behind it used to be discarded, so a piece could be stored as
adverse with nothing named at all. An adverse verdict now answers *whether* and *why* together.

There is a third kind of finding, and it is the one that does not follow from the verdict at all: an
**Ungrounded finding**, which the judge reported and the check then set aside because the piece does
not contain the passage the judge quoted. It is recorded rather than discarded, and it cannot refuse.
So a verdict that refuses nothing may still carry a record of what was declined, and a reader
counting only refusals will not find it.

Because that arrangement was reversed rather than merely clarified, **a stored verdict carries the
meaning the rule had when it was written**, and a rate computed across the reversal pools two
different definitions of the same word. While a row's column still disagrees with its own record,
the disagreement is itself the marker: it *contains* the rows the old rule refused and the new one
does not, alongside others a guard has to screen out. Retire them to agree with their record and no
trace of the old rule's **refusal** survives on them — the breach itself stays on the record, but
nothing then separates a retired refusal from a piece that merely ran long. Re-running the query
cannot recover that distinction; only knowing which decisions moved the boundary, and when, can.
This is why a rate over this column is re-derived over a freshly pulled population rather than
adjusted, and why the decisions that moved the boundary are enumerated alongside it.

The consequence for anything that reads a piece: **the verdict no longer mentions the countable
limit, so a surface keyed on the verdict will not see a limit breach at all.** A breach is found by
reading the recorded finding, never by inferring it from the verdict — and the same asymmetry
applies to the reverse case, since the record deliberately outlives a verdict voided by an edit. The
honest question a display asks is whether the record still describes the text on screen, which is a
different question from whether the piece was refused.

And **only an adverse verdict refuses** — the adverse verdict itself, and the *stale* state that survives an edit to it. Those two are deliberately paired: collapsing an adverse verdict to nothing when the body changed would make editing one character the cheapest way to publish the sentence that was refused. Everything else publishes, including an absent verdict, *not applicable*, and *judge failed* — a bad hour at the judge must not become an outage in every client's publishing. That disposition makes the absence cheap at publish time and expensive at measurement time: counting the pieces that carry no verdict as "never checked" pools by-design skips, pieces predating the check, and genuine gaps into a single number. Before an absence counts against the check, it has to be established that the piece could have been judged at all.

### Ungrounded finding
A violation the judge reported whose quoted passage cannot be found in the Judged body — a finding about text that is not there. It is kept on the record rather than discarded, but it never decides the verdict, is never handed to the repair, and can never refuse.

The class exists because a judge is given the client's Red lines and the piece in one prompt, and a red line commonly quotes the very phrase it bans. The banned phrase is therefore in the judge's input on every call, where it can be reported back as found in the piece — so a model's citation is a *claim about* the piece rather than evidence from it, and the claim is checkable against the piece by the code that consumes it. Two properties follow. The check is deliberately one-directional: it may only set aside a finding the judge itself quoted and the piece demonstrably lacks, so a finding with no quote — an absent required phrase has none to give — always stands. And setting findings aside is not a failure to judge: a reading in which every finding was ungrounded is a completed reading that found nothing real, which is a different fact from a judge that never ran, and the two must not pool.

### Judged body
The exact prose a compliance verdict was made about: the finished article as the judge read it, with the material the platform itself adds afterwards excluded. It is deliberately **not** the stored article.

The distinction exists because judging and publishing happen at different moments, and the platform writes to the piece in between — a provenance footnote listing the sources, and imagery inlined into the body after the piece is already saved. Neither is the client's writing and no client rule is about either, so both are excluded on every side that computes over a judged body. The exclusion is a fixed, named list rather than a heuristic: anything the platform adds that is *not* on that list stays inside, and any new mechanism that mutates a piece after judgment has to be added to the list in the same change that introduces it. Excising a block and truncating at its opening marker are different operations here, and only the first is safe — truncation would drop whatever follows out of every check that reads a judged body.

### Verdict binding
The cryptographic tie between a compliance verdict and the Judged body it was made about, so a verdict may be honoured only while the text it describes is still the text about to publish. Without it a verdict is merely a value stored beside a piece, and a piece's own owner can replace the prose while keeping the favourable verdict.

Three behavioural rules travel with it. It is **recomputed at publish, never trusted as stored** — the binding is a property of the data rather than a promise about which write paths were patched, which is what lets it cover edits that bypass the application entirely. A mismatch **refuses**, in both directions: a favourable verdict that no longer matches vouches for text nobody judged, and an adverse one that no longer matches is still adverse. And its failure direction is **total refusal**, which is safe but operationally cruel — a binding computed over the wrong material blocks every piece, and a gate blocking everything is indistinguishable from an outage, a bad deploy, or a judge failure, all of which are more plausible first hypotheses than "our own footnote is inside the digest". A binding is therefore only as correct as the agreement between the moment it is stamped and the moment it is checked; the two are separated in time, and everything the system does to the piece in between is part of its contract.

### Brand kit
The per-workspace record of how a client's content should look and sound in production — its Visual identity, reference imagery, watermark, video and voice configuration. One per workspace, and the artifact every generated image and video is branded from.

It is the counterpart to the Master Lens rather than a part of it: the lens says how the client writes, the brand kit says how the client's output looks. Unlike the lens and the Editorial guideline, it carries no approval step and no confirmation marker, so a value corrected by hand has nothing recording that a human chose it — re-running the ingest overwrites the fields it derives with what it observes, and cannot tell a human's correction from a stale inference.

### Visual identity
The description of a client's visual style — palette, typography, composition, photography style, mood, recurring subjects — derived by a vision pass over the client's own published imagery and held on the Brand kit.

It is inferred, not asserted: it describes what the client's existing output looks like rather than what anyone decided it should look like. That makes it the opposite of the guideline's fields, which exist precisely because no amount of observing the client could reveal them. Where an operator's judgement disagrees with the inference, the inference is what generation uses, and nothing in the record marks the disagreement.

### Onboarding gate
The rule that a client workspace stays locked to its onboarding flow — its chat, content and automation surfaces refusing to run — until its Master Lens reaches Definitive. Promoting the lens is what unlocks a gated workspace, and the same act records who took it live and when.

Approving the Editorial guideline used to be the gate and no longer is (U9a, 2026-08-05). The guideline became optional configuration: approving it arms the agent's brand document and the per-masthead anti-slop declaration, and a client may never approve one at all without being considered unfinished.

The gate now exists to make a different state impossible: an unlocked workspace with no voice anchor the writer agent can be held to. It binds only workspaces that pass through onboarding — clients predating the gate were grandfathered unlocked, and a workspace created around an already-graduated brand voice is born unlocked rather than gated and then released.

Whether a workspace is unlocked is asked through a single predicate that fails closed: anything other than the exact unlocked value is treated as locked. Both the server gate and every UI read go through it, because when they were spelled separately they disagreed in opposite directions on the same column and nothing could see the drift.

Its unlock status and attribution are Server-managed columns — a client able to set either could unlock their own workspace and forge the record of what authorized it, which is the gate's whole failure mode.

### Server-managed column
A field on a record that only the server may set, even where the client owns the record and may freely edit its other fields. Approval attribution, lifecycle status, generated-asset state, and a lens version's **Definitive** status are the recurring examples.

The set is wider than the one field that names the state. Anything a gate *reads* belongs in it too, or the gate is satisfiable sideways: pinning a lens version's Definitive flag while leaving its type, its lens's type, and its lens's owning workspace freely writable would just move the forgery one column over.

Enforcement belongs at the database boundary, as a rule that rejects the write unless the writer is the service identity. Two tempting alternatives do not work: revoking the client's privilege on the individual field silently does nothing while they hold a write grant over the whole record, and a check in the application route is bypassed entirely by a direct API call. The guard must cover every way a forged value can enter — a record *created* already carrying one is the same breach as one *edited* into that state.

Narrowing *who* may reach the record never substitutes for this. An access rule that admits fewer people is row-scoped by nature: it cannot distinguish one field from another, so whoever it still admits can write every field they hold a grant over — including the server-owned ones. The two are layers, and the field-level guard is the one that survives the access rule being loosened later.

Which write verbs that means turns on **what the legitimate creation writes**, not on who performs it — the creator is typically the owner's own client in either case, so identity does not tell the cases apart. Where the record is born carrying a value the guard can name — a fixed default — creation can and must be guarded, admitting that one value and rejecting every other. Where creation *is* the field's real authoring path, writing a value only the server could have decided, no rule can separate the legitimate creation from a forged one: creation goes unguarded and only later edits are guarded, leaving creation-time forgery an accepted residual rather than an absence of risk — one to state plainly, and to close by constraining the field's permitted *values* if it ever becomes load-bearing. Copying another guard's verb coverage is therefore unsafe in both directions: too narrow leaves a breach, too wide rejects every legitimate write and takes the feature down, and both fail silently. Record the reasoning alongside the guard — an unexplained verb scope is what the next guard copies.

A verb can also be too coarse *within itself*. Where the guarded field references another record and is defined to clear itself when that record is deleted, the database performs that clearing as an ordinary edit against the guarded row — indistinguishable, to a guard that only compares old and new values, from a client's forgery. A guard rejecting every edit therefore rejects the database's own cleanup and aborts the deletion that provoked it, disabling a capability the referenced record's access rules deliberately permit; and because the guard exempts unauthenticated sessions, the failure is invisible to any check run as plain administrative SQL. What separates the two cases is not the writer but whether the referenced record still exists: by the time the cleanup edit runs it is already gone, and a client cannot manufacture that state without first performing the deletion that would have cleared the field anyway. Enumerating verbs is thus necessary and not sufficient — the *causes* of a verb have to be enumerated too, and a guard is only proven by exercising both directions against a real database: the forged write rejected, and the legitimate deletion still succeeding.

One more thing hides inside a verb: the **transitions** the field can undergo. Where the field may be empty, an edit can fill it, empty it, or replace one value with another. The first two have names and threat stories — forging a record that never happened, erasing one someone relies on — so a proof built from just those two reads as symmetric and therefore complete. It is not. A guard reduced to *did this write cross the empty boundary?* satisfies both while leaving replacement open, and no input drawn from those two cases can tell that guard apart from one asking *did this value change at all?* The replacement case is also the worst of the three rather than the least: filling an empty field creates a record that did not exist before, emptying one leaves a visible absence, but replacing a value in place leaves a well-formed, plausible, wrong record that still reads as legitimate. How many transitions a field has follows from whether it may be empty: a field that always holds a value has only replacement, while one that may be empty has all three. So a proof shaped for always-populated fields is complete for them and silently short for the others, and neither of the two natural framings — *can this value be swapped?* and *can it appear or vanish?* — yields the full set on its own. Enumerate the ordered pairs of distinct values the field can hold, and exercise each.

### Gate-read select
The fixed column list a publish surface loads a piece through before deciding whether it may go out. A column left off that list arrives absent, reads as empty, and any gate depending on it passes — so membership of the list is part of the gate itself, not a detail of the query.

Two rules follow, and they point in opposite directions for different columns. A column whose empty value means *permitted* must appear on every such list, because omitting it fails open in silence: the result is typically force-cast on arrival, which hides the omission from the type checker and from every test that does not ask the database. An **advisory** column — one that describes a piece's quality without licensing a refusal — must appear on none of them, and the more closely it resembles its gating neighbours (same table, same write, same guard) the more deliberately that has to be enforced, because the wrong action is the one that pattern-matches. The asymmetry is invisible in the schema, so it is carried by a test that fails when any undeclared reader names the column, and by a warning at each place a person sweeping for consistency would be standing. The decisive question for a new signal is whether anything can ever clear it: a signal nothing can clear must never be allowed to refuse, because there would be nothing that could later permit.

### Refusal log
The insert-only record of publish-gate refusals — one row per refusal from the sources gate or the claim check, on any refusing surface, naming which gate refused and whether the piece was backed by a library article. It exists because a refusal that leaves no trace cannot be measured, and the decision to hold or soften a gate then rests on estimates.

It is observability, never authority: exactly one writer, zero gate readers (the advisory-column rule above, enforced by test), and the write is best-effort — a failed log write must never change the publish response it describes.

## Research pipeline

### Workspace feed source
A news feed one client workspace subscribes to, unioned into the existing feed-ingest cron rather than fetched by anything of its own. It is a subscription, not a store: articles land in the global `feed_articles` table, which deliberately carries no workspace column, and what makes a row *this* workspace's candidate is its **source slug** — a pure, deterministic function of the feed URL, identical in every workspace that subscribes to the same feed. Two workspaces on one feed therefore share one fetch and one set of rows; had the slug been per-workspace, the second workspace's insert would be swallowed by the article table's uniqueness on source URL and its morning run would report an empty day beside a feed list claiming perfect health.

Each source also carries a **jurisdiction tag**, which is a pool boundary rather than a label: the idea-card builder selects candidates by that tag, and every UAE workspace — regulated ones included — resolves to `UAE`, so a global wire tagged `UAE` would drop stories with no local nexus into every workspace's pool. Global feeds are tagged `GLOBAL`, which matches no workspace, and the routine reaches them by source slug instead.

A saved feed has been fetched and parsed, never merely reached: a 200 response carrying an HTML page is refused at the moment it is added, because the client is told they subscribed. Each fetch stamps every row sharing that URL with what happened, including the item count on success — "ok" alone cannot distinguish a feed carrying twenty stories from one that has quietly gone empty. Disabling a feed changes what that workspace reads, not what the platform ingests; removing one drops the subscription while leaving the already-ingested articles, which may be another workspace's candidates and are the evidence behind anything already planned from them.

### Widening ladder
The research search-and-verify loop that starts at the operator's requested recency window and widens it rung by rung until verified sources appear or the rungs run out. Every rung verifies its candidates under one shared byte-and-time budget, and the ladder stops early when that budget is spent. An early stop is a statement about the run's budget, never about the topic — it must surface as a retryable outage, not as the editorial verdict that no reliable sources exist.

## Compliance gate

### Compliance gate
The fail-closed control a regulated content piece must pass before it can publish: mandatory disclaimer injection, an advisory rule-check, and a forced independent human approval, with the approved version pinned and re-checked at publish time.

### Compliance piece
A unit of regulated content tracked through the gate, carrying its own status and version and bound to a workspace and an underlying content output. A piece exists only for regulated workspaces; non-regulated content never enters the gate.

### Review status
The non-regulated approval representation: a decided/draft/published state carried directly on the content output, distinct from the Compliance piece's status. It is the store the approval gate reads for non-regulated content — where no Compliance piece exists, so the Publish chokepoint proper is a no-op — set by a legacy review action that explicitly refuses to decide regulated content. Every surface that can post client content outward enforces that gate, and each reads the state from the content output itself rather than from anything the caller supplies; a surface that skipped it would void the gate for all of them, since the same operator can reach any of them.

Approval therefore lives in two disjoint stores keyed by regulated-ness: the Compliance piece for regulated content, the review status for everything else. Any action that must void approval on edit has to clear whichever store applies — voiding only the compliance piece leaves a non-regulated output approved and publishable, since the publish route still reads an untouched review status.

### Regulated workspace
A client workspace whose compliance jurisdiction is configured. Regulated-ness derives from the workspace jurisdiction (and from a piece already existing), never from request input; clearing the jurisdiction after a piece exists does not un-regulate that piece.

### Approved artifact
The exact editorial content a human approver signed off, pinned by a content fingerprint at approval and re-validated at publish so divergent bytes are refused.

The fingerprint covers the editorial copy and the rendered media. Fields supplied at publish time — most notably the social caption — fall outside it and must be gated separately at the publish chokepoint, or they ship unreviewed.

### Guard signal
A field derived straight from the presence of the hazardous data itself, which every safety check reads *instead of* the piece's coarse format label. The label is chosen by precedence — one shape wins when a piece carries several — so populating an unrelated field silently changes it, and a check keyed on the label then disarms while the hazard is still there. A guard signal cannot be steered that way, because it asks the only question that matters: is the dangerous thing present?

The distinction is not stylistic. The same bug has shipped twice off the same precedence expression, which is why the split is now absolute: the format label decides *which rules apply*, and never *whether a safety check runs*. A guard reading the label is treated as a defect until shown otherwise; the remedy is always to add another presence field, not to reorder the precedence.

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

The rule has a prior half that is easy to overlook, because the per-item comparison is the part that gets written down: the approver role itself cannot be self-granted. Enforcing only the per-item separation would let someone place themselves in the role and then bind everything they did not personally write — satisfying the letter of the rule while defeating what it is for. Both halves are enforced at the database boundary, but by different mechanisms, and conflating them misreads what protects which: the self-grant half is a **Server-managed column** trigger guard on the approver role, while the per-item comparison is a check *inside* the transition function itself, which is also the only thing that makes it atomic with the transition it gates. A review that reads the trigger inventory alone therefore sees only half the rule — and a new writer that reaches the transition by another path would satisfy that inventory while bypassing the comparison entirely.

### Audit chain
The hash-chained, tamper-evident, append-only log of every gate transition — capturing prompts, edits, approver, decision, output hash, and ruleset version — written atomically with the transition. A chain-verification failure fails publishing closed.

### Checkpoint
The last audit-chain position an independent witness re-verified clean and pinned, so the publish chokepoint can re-verify only the entries after it instead of re-walking the whole chain from genesis each time.

A checkpoint advances only after a clean verify, and is invalidated the moment any verification detects a break — which forces the publish path back to a full from-genesis verify that re-detects and blocks. So a tamper at or below the checkpoint is never trusted just because it sits inside the already-verified region; and with no checkpoint at all, the publish path verifies the entire chain (fail-closed: more work, never less).

## Credits

### Credit
The prepaid usage unit a publisher spends to produce AI output; each supported generation (video, image, voice, etc.) costs a number of credits priced to preserve margin over the underlying provider cost. Retired avatar records may still carry historical credit transactions.

### Credit grant
The act of adding credits to a publisher's balance, as the counterpart to a **Credit deduction**. Grants arrive from a completed purchase of a bundled tier, and from operator or signup allowances.

A purchase grant is **idempotent on a payment identifier**, because the payment provider may deliver the same completion notice more than once and a duplicate must be a no-op rather than a second grant. The identifier is the charge when one exists; a fully discounted order settles with no charge at all, so the identifier is derived from the order itself and namespaced to keep it from colliding with a real charge id. Treating "no charge" as "nothing to record" is the failure mode this shape exists to prevent — the order completes, the customer is told it succeeded, and the balance never moves. A purchase grant is authorised only by a provider-verified completion signal, never by the browser returning to a success page, which the customer controls.

### Credit deduction
The act of charging a publisher's balance for a generation. It is **atomic and upfront** — committed by a Postgres function before the paid external call is made, never a read-balance-then-update in application code — so a timeout or concurrent request can neither overspend nor yield free output. An insufficient balance fails the operation (the caller surfaces it as a payment-required refusal) rather than letting the work proceed.

### Credit refund
The reversal of a deduction — in full when a generation fails or is cancelled, or in part to reconcile an upfront cap-charge down to actual usage (see Cap-and-reconcile). It is **idempotent** — guarded so a given generation is refunded at most once — and must gate on whether the charge actually committed, not merely on whether a refund has happened yet, so a never-charged row can never mint credits. For a failure refund the amount is the stored charged amount, never recomputed from a rate that may have drifted.

The guard counts *events, not amounts*: it records only that this generation has been refunded, never how much or why. A partial reconcile refund and a full failure refund are therefore **mutually exclusive** — whichever fires first consumes the generation's single refund, and the other is silently declined as a duplicate. Because declining a duplicate is the guard working correctly, the decline is deliberately unalarmed, so a refund lost this way leaves no signal. Only a verified outcome licenses spending the refund: winning a Completion claim proves ownership of the generation, not that the work behind it succeeded, and reconciling on an unverified outcome forfeits the remainder the failure path would have returned.

### Cap-and-reconcile
The billing shape for a generation whose true cost is unknown until the provider responds: deduct the fixed maximum upfront (a full-length cap) so no client-supplied quantity can lower the charge, then issue a partial Credit refund down to the amount the provider reports it actually produced. Distinct from a failure refund — the trigger is success, and the reconciled amount is derived from a server-observed provider signal (e.g. output-token usage), never from request input. When that signal is absent the safe default is to keep the full cap, so a missing signal overbills rather than underbills.

The success trigger is load-bearing for money, not just for bookkeeping: because a generation gets only one Credit refund, reconciling one whose outcome was never verified spends that refund on the partial amount and leaves the failure path with nothing to return. Every leg that can reconcile must gate on the same verified-success signal, and a leg that reconciles without one is a defect even when the surrounding status transitions look correct.

### Drain
The recurring background pass that claims pending generation work and submits it to the paid provider. The drain trusts the pending state itself — it performs no charged-state check of its own — which is why work must never become drain-visible before its Credit deduction has committed (see Deduct-first). It claims each item with a compare-and-swap so a concurrent pass cannot submit the same work twice. Admission is bounded per provider, not globally (see Provider concurrency ceiling).

The claim decides ownership against the store, not against a deployment, so *whichever* process reaches a pending item first owns it — including one running different code from the one that queued it. Pending work is therefore addressed to the queue rather than to whoever created it, and cannot be reserved for a particular reader.

### Completion claim
The compare-and-swap by which exactly one of several concurrent handlers takes ownership of *finishing* a generation, as opposed to the Drain's claim on *starting* one. A generation can be completed by more than one route — a provider callback and a reconciling background poll both watch the same work — so each transitions the generation into a distinct in-flight state before doing completion work, and a handler whose swap matches nothing has lost the race and must stop.

The claim must move the generation to a state it was not already in; swapping a state onto itself always "succeeds" and so grants every racer ownership at once. What the intermediate state is named does not matter and has changed over time — that it is *distinct* is the whole mechanism. Winning the claim proves only ownership: it says nothing about whether the completion work then succeeded, so a claim is never sufficient licence for an irreversible follow-on action such as spending the generation's one Credit refund (see Cap-and-reconcile).

### Attempt clock
The timestamp a queued job's age is measured from, reset each time the job is attempted rather than
fixed at the row's creation. Any pass that reclaims stalled work — a stale sweep, a recovery scan, a
reaper — has to age the *current attempt* against this, never the row's birth.

The distinction is not bookkeeping. A job that retries or re-routes to a fallback is, against its
creation time, instantly older than any reasonable staleness bound — so a recovery pass measuring
from birth would treat a render that just started as abandoned, and fail-and-refund live work. The
same clock is what separates queue wait from execution time when either is being measured, which is
why it is stamped at admission rather than at submission.

### Provider concurrency ceiling
Each video provider's own bound on simultaneous in-flight work, which the Drain and submit-time admission count per provider — one provider's activity never consumes another's headroom, because the ceilings differ by orders of magnitude (hundreds for one provider, single digits for a prepaid package on another). A single global counter cannot express both: it either over-admits into the small ceiling or starves everyone behind the saturated one.

A ceiling is an **acceptance** number, not a throughput promise, and reading it as the latter is the
recurring mistake. A provider that admits fifty submissions may run them through far fewer workers, so
completions trickle out a couple at a time while every slot is legitimately occupied — which looks
exactly like a local queue that is failing to parallelise. Before concluding the platform is the
bottleneck, establish which side is holding the work: our own in-flight count against the provider's,
measured at the same moment.

### Sibling endpoint
A second endpoint offered by a provider we already call, which shares that provider's client, runner, cost model and name prefix — and does **not** share its input schema.

Distinct from a **Structural twin**, and the two are easy to confuse because both are "the other one". A twin is a second site of *ours* where a known invariant must also hold, so the fix is to apply the rule again. A sibling endpoint is a second contract of *theirs*, where the rule itself differs: the field that drives one endpoint may be meaningless to the other, and the provider is under no obligation to say so. Everything at the call site — one client, one helper, one cost cap, eight shared characters of name — argues that they are interchangeable, and nothing in a type system contradicts it, because the payload handed to a provider is an untyped bag by necessity. Before writing a new call, read an existing call site of the exact endpoint being called: where one exists, the input shape is a fact to copy rather than a decision to make.

### Billed empty run
A provider run that reports success, is charged for, and returns nothing.

It is a third outcome, not a variant of the other two, and collapsing it into either is the failure it is named for. A failed run says the work did not happen and can be retried; an honestly empty result says the world had nothing to offer and is editorial information. This one says we paid to ask a question the provider could not understand — most often because the request named something the endpoint does not accept — and it is indistinguishable from the honest empty at every point a human would look: no error, no alert, a well-formed response, and a cost ledger that is correct precisely because the charge was real. On an unattended path the tell is not any single run but the rate: a charged call that yields nothing on every subject, every day, is reporting a broken request rather than a quiet world.

Crossing a ceiling is not necessarily a rejection at submit: a provider may ACCEPT the work (a success response) and kill it asynchronously as over-limit. That failure classifies as retryable infrastructure, never a generation failure — the work returns to pending with its Credit charge held and its provider task identity cleared so the Drain resubmits it, and the user never sees a refusal for work that was simply queued too eagerly.

### Deduct-first
The mandatory ordering for paid generation work: mint the work's Dedupe id, durably link it to the parent record, commit the Credit deduction, and only then create the drain-visible pending work — so the Drain can never submit uncharged work (the Free-render window). The pre-charge link is load-bearing, not bookkeeping: it is what keeps a charge traceable if the process dies before the work record exists, letting a background heal find the landed charge by its Dedupe id and refund it exactly. A failure to persist the link aborts before any money moves; compensation errs toward the house keeping an extra charge, never toward a free render or a double refund.

### Dedupe id
*Not to be confused with* the caller-chosen key an Ops alert deduplicates on, which groups recurrences of one condition; this one guards a charge.

The identifier minted before a Credit deduction that serves three roles at once: the charge's replay guard (a repeat charge with the same id is a no-op, not an error), the eventual work record's identity, and the durable trace that lets a heal find a charge whose work record was never created. A retry is a new Dedupe id — and therefore a distinct charge — by design; only a same-attempt replay dedupes.

### Free-render window
The failure class Deduct-first exists to close: any interval in which drain-visible pending work exists whose Credit deduction has not committed. Inside the window, a crash — or ordinary Drain timing — produces provider output the publisher was never charged for. Its mirror image, an interval where a charge committed but the work record does not yet exist, is deliberately preferred: it errs toward overcharge, which the heal can find (via the Dedupe id) and reverse.

### Moderation fallback
The automatic re-routing of a video generation blocked by a provider's real-person moderation to the next model in a fixed chain, keeping the original charge rather than failing and refunding — so a photoreal render survives a face block instead of stranding the parent video, reel, or episode.

The charge is kept as a stated invariant, not because the models happen to cost the same. That distinction used to be invisible, because pricing was resolution-only and model-agnostic, so a re-route at the same length and resolution genuinely cost what the original did; the rationale and the rule agreed. Once some models became metered on provider-reported usage rather than priced per second, they stopped agreeing: a re-route can now carry a usage-shaped reservation onto a fixed-price model, and the reservation is kept anyway. What the invariant protects is the receipt — an automatic re-route the publisher never asked for must not silently recompute, top up, or partially refund what they were told they would pay. The cost of holding it is that a re-routed generation may keep a hold larger than its fallback would have charged, and it leaves the usage-settlement path (which selects on the original model) with nothing to settle.

A re-routed generation carries a fallback stage recording how far down the chain it has gone and which leg owns it; the re-route resets the attempt's clock, so every stale-cleanup and recovery pass must age the *current attempt*, not the generation's birth — a re-routed generation is "born stale" against its creation time the instant it re-routes, and a recovery pass that measures from birth would fail-and-refund a live render. The chain is bounded; exhausting it is the only path back to a genuine Credit refund.

### Video model registry
The single declaration of every video model the product offers — its provider, its provider-side identity, its option ranges and its capability flags — and the source the picker, the provider dispatch types, the display labels and the credit maths derive from rather than restate. A model exists for the product exactly when it has a row here; a **Moderation fallback** chain, a **Provider concurrency ceiling** and a **Cap-and-reconcile** rate are all keyed off one.

Adding a row is necessary and not sufficient, and the ways it falls short differ in how loudly they fail. A companion record places each model in the picker by family, version and mode, and is exhaustive by type, so a newly registered model fails the type-check until someone states where it belongs — the loudest of the three and the only automatic one. The other two announce nothing: the database's allowed-model constraint, which rejects generation rows naming a model it does not list, and the hand-stated assertions pinning the labels the picker offers (deliberately not derived — see **Unrun guard**). That constraint is a permanent **superset** of the registry and could never be generated from it, which is why widening it stays a hand-written step: a model can retire out of the registry entirely while its historical generation rows must still satisfy the constraint forever. Retirement therefore has two shapes, and only one keeps a row — a model can stay declared but hidden, or be deleted outright and survive only in the allowlist. Visibility is thus a separate axis from membership, so the number of rows, the number of ids the database accepts, and the number of things a publisher can choose are three different numbers, and none implies another. Derived surfaces need no edit when a model is added — where one still takes a hand-written entry, it is for models that have been *retired*.

Restating a row's contents elsewhere is the recurring way this breaks, and it is the quiet kind. A predicate written against a model's provider-side identity rather than derived from the registry keeps compiling and keeps passing after the provider reissues that identity, because the only thing that changed is a string the registry owns; a test that retypes the same identity drifts with it in lockstep, so the suite cannot be what notices. The failure surfaces as the provider rejection the predicate existed to prevent, returning silently and after the charge. This is why a provider's constraint belongs on the row as a capability flag and every layer reads it — a constraint written out per layer is not one rule enforced in several places but several rules that happen to agree today.

### Image model registry
The single declaration of every still-image model the product offers — its provider, its provider-side identity, its display copy and its per-model limits — and the source the picker, the request clamp and the user-facing cost copy derive from rather than restate. It is the still-image counterpart to the **Video model registry** and shares its central rule: a model exists for the product exactly when it has a row here, and the database's allowed-model constraint is a permanent superset that stays a hand-widened step.

Its limits are not preferences. How many images one request may ask for is arithmetic against how long a single invocation of that model can run inside the platform's ceiling: the request is charged **Deduct-first** and refunded from a handler the platform can kill, so a batch limit set above what one invocation can finish turns an ordinary slow request into a permanently **Stranded** row whose charge is never returned — and stranded rows keep consuming the per-user in-flight allowance, so the same user is degraded on every later request until a **Reaper** notices. A model's speed, not its quality tier, is what sets this number.

The quiet way the registry breaks is a limit written as an exception over a permissive default. Where a structure is exhaustive by type, a newly registered model fails the type-check until someone states its value; where the same limit is a defaulted conditional, an omission announces nothing and the new model silently inherits a value tuned for a model unlike it. Deriving a consumer from such a conditional does not fix this — it propagates the omission consistently to every surface, so the picker, the clamp and the help copy all agree and all mislead. Agreement across derived surfaces is evidence of shared provenance, never of a correct value (see **Anti-rot guard**).

### Strict-frame generation
A video request that pins a specific opening and/or closing image, as distinct from one supplying loose reference material or nothing but a prompt. A provider may treat the pinned frame as governing the output's proportions, in which case an explicitly requested aspect ratio is refused rather than honoured and the output inherits the frame's.

Whether a request is strict-frame is a property of the **payload**, never of the mode the operator selected: a picker set to frame mode with nothing attached submits an ordinary prompt-only request, which no such constraint applies to. Keying the rule on the mode instead of the attachments produces a request whose declared shape and actual shape disagree — and because the constraint is the provider's, only the payload is what it ever judges.

## Studio

### Studio
The staff-only generator inside Mission Control where a team member types an idea and gets a picture or a video back from a single external media gateway, with a handful of headline models in front and the gateway's whole catalogue behind them. It is separate from the publisher-facing AI video and image generators: its own queue, its own storage, and no Credit deduction — the cost comes out of the team's prepaid gateway balance, not a per-publisher charge. There is no daily spending ceiling (removed 2026-09-25): the Running Higgsfield balance is the only spend signal, and the gateway itself refuses work once that balance is gone.

### Studio job
One press of Generate: a row that is also the audit trail, and only one row however many times the press's request arrives. A press that did not come back with its job (a dropped or hung connection, a gateway error page, a server error) may already have made and sent it, so until a job confirms the press, pressing Generate again with the same draft re-sends the same press and gets that job back, labelled as such, rather than a second paid one; once a job confirms it, the next press is a new job. The row moves from waiting through rendering and saving to ready, or ending failed, canceled or unconfirmed. Unconfirmed is a paid submit the gateway never acknowledged (a timeout, a 5xx, or a request id that was never saved): the gateway takes no idempotency key, so the job may have run and been charged, and it is therefore never sent again. It waits in rendering for the gateway's callback, which names the job and so adopts it, and is escalated to unconfirmed if none arrives in time; a late callback still adopts it, and an unconfirmed job whose request id is known keeps being asked about while the gateway still holds its output. One such submit also holds the whole line for a few minutes, so a gateway that has stopped answering does not take one more paid job with every drain. The Drain admits waiting jobs against the Provider concurrency ceiling and the Per-person rendering limit, and a Completion claim decides which of the callback and the reconciling poll finishes each one. A job is ready only once its output has been copied into the team's own storage, because the gateway keeps its copy for a limited time; the saving state is that window, and a job reported finished by the provider but not yet copied is not ready.

### Link picture
A reference picture Studio took from a link pasted into the prompt, so a request like "this dress, in purple" is made from the exact item rather than a model's guess at it. Before Enhance or Generate, every unread link is read into its picture, stored with where it came from and what the page said about the item (name, brand, colour, material), and shown as a picture labelled with its site. A link that cannot be read (a robot check, a private post, a page with no picture of the item) stops the request with the plain reason and a suggestion to upload a screenshot; Studio never goes ahead on the words alone. At Generate, a link still in the prompt is replaced with a pointer to its picture, because a model cannot open a web address.

### Reference clip
A video or sound clip someone adds to a Studio job as a reference, for a model that can take one. It travels from the browser straight to storage, into a holding folder of the uploader's own, because a request through the app is capped at a few megabytes; Studio then checks it is really media, measures it, converts it to the one video and one sound format the media gateway accepts, and keeps it as that person's asset, removing the upload either way. A clip is at most thirty seconds, the most the model uses of any one kind of reference, and its measured length is what a job's price counts. Models differ in what a clip may be: one takes several clips of either kind, another takes a single video clip of three to ten seconds, and a clip there narrows the rest of the job (fewer pictures beside it, a shorter result, and no new sound, though the clip's own sound can carry over), so a clip that fits one model can be refused by the next.

### Per-person rendering limit
How many of one person's jobs may render at once (4 by default, admin-editable), so one person cannot hold the whole concurrency ceiling. A job over the limit is never refused: it waits in line and the Drain admits it when one of that person's jobs finishes.

### Running Higgsfield balance
What the media gateway's prepaid balance should read right now: the figure an admin last copied from the gateway's console, minus the estimated cost of every Studio job sent since that confirmation (or queued since it, while it still waits) that was or may still be charged, unconfirmed jobs included; a failed or refused job drops out, because the provider does not charge for it, except one the provider completed but sent no file for, which keeps its price. It is a running figure, not a live one, because the gateway exposes its balance only to a browser login and not to the API key; the admin re-confirms it from the settings panel whenever drift matters, and Studio hides the figure entirely until a first confirmation exists.

### Estimate probe
Asking the media gateway to validate and price a request through its side-effect-free pricing endpoint instead of the paid generation endpoint. It is the only probe Studio code may send: the generation endpoint is paid from the first byte and, for some models, accepts a request with no prompt at all and queues it, so "check whether this works" against the real path can cost money. The probe with a deliberately wrong-typed value returns the allowed set for that field, which is how a new model's options are confirmed; the probe with a valid body returns the price recorded on the job and subtracted from the Running Higgsfield balance — or, for token-metered models, a formula that the product prices from itself.

## Voice cloning

### Brand voice
The single voice a client's content is read in — every video voiceover and every audio piece alike. It is either a stock voice from the catalogue or that client's own **Voice clone**, and a workspace has at most one.

There is deliberately no precedence between the two kinds: choosing either *replaces* the other, so no piece can ever be read by a voice the operator did not last choose. Two rules follow from that. A clone that is not yet ready is not the brand voice — generation falls through to the stock narrator rather than failing the piece. And having no brand voice means *nobody chose one*, not *silence*: each output still has a house default to fall back on, which is why an unset brand voice is invisible in the result and has to be reported as unset on the setup surface instead.

Because the voice is stored alongside a client's other video settings but owned by neither the operator's screen nor any one control, only an explicit choice may move it; a surface that merely carries the current value must never be able to change it by re-sending what it last saw.

### Voice clone
A cloned voice, enrolled with the speech provider from a single short sample and then usable anywhere a stock voice is. Distinct from a stock voice in that it belongs to someone rather than to the catalogue, costs credits to create as well as to use, and can fail for reasons a stock voice cannot — the provider may refuse the enrollment, lose the voice, or leave it deploying indefinitely.

A clone has two owners, and they answer different questions. Its **creator** is whoever recorded it and whose credits paid for it — that is who a refund returns to, and it never changes. Its **client** is the workspace whose voice it actually is, and may be absent for a voice someone cloned for themselves. Anyone who can reach that client's workspace may use, hear, rename or delete the voice, because a client's voice cannot belong to whichever staff member happened to press record; destroying the workspace releases the voice rather than destroying it, since the creator was charged for it.

A clone is addressed by a provider-side identity that is not the name the creator typed, paired with the model it was enrolled against. A clone whose stored pairing no longer binds is not "no clone" — it is a clone that can no longer be reached. On the automation paths that substitute a stock voice, the result is a wrong-voice narration rather than an error; on a direct request it surfaces as the voice being unavailable. Because the quieter of those two is the default, the unbindable case has to announce itself rather than relying on the substitution being noticed.

### Clone reservation
The credit hold taken when a clone enrollment begins, later either committed (the enrollment succeeded) or released back to the balance (it did not). Distinct from a **Credit deduction**, which charges upfront and reverses through a **Credit refund**: a reservation is not yet a charge, so releasing one is not a refund and does not consume the generation's single refund guard.

A reservation has two terminal outcomes and one holding state for the case where the provider's answer never arrived (see **Ambiguous outcome**). Nothing may auto-resolve from that holding state — an unknown provider outcome is escalated for a human rather than guessed — because releasing a hold for an enrollment that actually succeeded gives a clone away for free, while committing one that failed charges for nothing.

### Ambiguous outcome
A clone enrollment whose provider-side result could not be confirmed — the request never returned, or returned something unreadable. Distinct from a definitive failure, where the provider clearly refused: a definitive failure is over, an ambiguous one may have quietly succeeded.

The distinction is load-bearing twice. Its **Clone reservation** is neither committed nor released but parked for reconciliation, so the money waits for a human instead of being guessed. And the attempt stays retryable only because the retry reuses the original clone identity (see **Retained attempt**) — retrying under a fresh identity would enroll a second voice and hold a second reservation for something that may already exist.

### Retained attempt
The record of an in-flight clone enrollment, held so the attempt outlives the interface that started it. It is what lets a retry be the *same* attempt rather than a new one, which is the only reason retrying an **Ambiguous outcome** is safe.

It is kept on an ambiguous outcome and released on a definitive failure, where the publisher may genuinely need a different sample or more credits and the next try is properly a new attempt. Discarding it early silently converts "retry this" into "start another"; and because the surfaces that offer the retry render from it, discarding it also removes the offer, so the failure becomes both unretryable and invisible at the same moment.

## Story Studio

> **Legacy vocabulary — retired August 20, 2026.** Story Studio is unsupported and outside the current product. These definitions remain only to interpret legacy code/data safely during incident containment and removal.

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

### Re-shape
Regenerating an episode's beat sheet from scratch, which invalidates everything built from the old beats: every downstream scene and shot is marked Stale, queued renders are dequeued, narration is reset, and any orphan scene left by a shorter or renumbered sheet is pruned. The destructive prune runs only after the new sheet is durably saved and is serialized per episode, so a failed or concurrent re-shape can never strand scenes under a sheet that was never persisted.

### Orphan scene
A scene whose number no longer maps to any beat after a re-shape shortened or renumbered the beat sheet — left behind because scene numbering is a 1:1 mirror of the beats. Orphan scenes are pruned (their media Archived, their shots cascade-deleted) so the scene set stays a faithful mirror of the current beat sheet; this is the only place scenes are deleted.

### Archive (on delete)
Story Studio's recoverable soft-delete for media: deleting a project or shot removes the database rows but moves the associated images, clips, and narration audio under an archive prefix instead of erasing them. It is best-effort — a storage failure never blocks the row delete.

## Reels

> **Legacy vocabulary — retired August 20, 2026.** Reels and Paper Explainer are unsupported and outside the current product. These definitions remain only to interpret legacy code/data safely during incident containment and removal.

### Reel
A short vertical (9:16) video the Reel generator produces from a script, brief, or URL and finishes through a local Handover rather than a server render. A reel is produced in one of a few formats — a presenter-led ad, a faceless voiceover-and-cutaway cut, or a Paper-explainer — that share one generation pipeline.

### Paper-explainer
A Reel format that turns a news-article URL into a vertical explainer: a suitability-screened script, a voiceover, and a Cut sheet of ink-engraving and torn-paper-collage visuals timed to that voiceover. It is the one format built from an external news source rather than the user's own script, and it gates on a human still-approval before any animated clips are spent.

### Cut sheet
The ordered, gap-free timeline a Paper-explainer is assembled from — every moment of the voiceover is covered by exactly one Cut, with no gaps or overlaps. Cut boundaries are set from the measured spoken time of the voiceover, not estimated, so the visuals stay locked to the narration.

### Cut
One timed segment of a Cut sheet, carrying a production Tier, its spoken line, and any on-screen text overlaid in post. A cut too brief to read on its own is absorbed into its neighbour rather than flashed on screen.

### Tier
The cheapest-sufficient production class of a Cut: a plain typographic card, a static still with a slow camera move, or a fully animated clip reserved for the few biggest story turns. The tier decides how much generation spend a cut is worth.

### Handover
The final assembly step shared by every Reel format: rather than rendering on a server, the generator emits a local recipe the user runs to stitch the clips, stills, cards, and voiceover into the finished video.

## Database

### Wholesale write
A write that replaces an entire JSON column with the object the caller sent, rather than merging the fields it named into what is already stored.

It is a reasonable default — it keeps stored objects minimal and avoids explicit nulls every reader would have to special-case — but it makes the *sender* responsible for every field in the column, including ones it does not display and cannot edit. That responsibility is unenforceable the moment two surfaces write the same column: each holds a copy from the moment it loaded, and neither is told when the other saves. A copy that has gone stale is then written back faithfully, which silently reverts whatever the other surface just set. The protection is not asking every sender to carry the whole object correctly, but denying them the chance: the server keeps the fields a caller does not own, and a field with more than one interested writer gets its own dedicated way to be changed, so an omitted or stale value can fail to update something but never overwrite it.

### Schema baseline
A verified snapshot of the production database's schema, restored to stand up a real Postgres for testing. It is deliberately **not** a migration: it already contains everything the historical migration deltas did, so replaying those deltas on top of it fails. New migrations stack on top of it by date; the historical ones become archival.

The baseline is only trustworthy if it reproduces production's *insecure* defaults as faithfully as its tables. This database automatically grants execute permission on every newly created function to the anonymous and signed-in roles, which is why revoking from the public pseudo-role alone never locks a **SECURITY DEFINER function** down. A baseline that quietly omits that behaviour would let a test certify a permission is revoked when in production it is not — a harness that certifies safety it does not have is worse than none.

### Schema-first migration
A schema change that must reach production **before** the code reading it deploys, because the application's data API rejects a read naming an unknown column outright rather than returning the field as empty — so the window between deploy and migration is a total outage of every path issuing that read, not a degraded mode.
*Avoid:* "apply after merge", "rollout migration"

Nothing in the deploy pipeline applies schema changes, so code and schema ship on two independent clocks and the merge starts only one of them. Inverting the order is safe only where the change is invisible to the code already running — a nullable column nothing selects yet, a constraint that admits the value every existing row holds, a guard whose protected set only widens. Where it is not invisible, neither order is safe alone and the change splits across two deploys. This is the ordinary case; a **Prepared migration** is the exception, and confusing the two inverts the rule.

Being applied is also not the same as being readable: the data API caches its own view of the schema and can still refuse a column the database already has, so the change is only proven by a round-trip through that API rather than by inspecting the database's own catalog.

### Prepared migration
A schema change staged as a file the deploy pipeline does **not** apply automatically — run by hand against production after the code depending on it ships, then *graduated* (moved from the staging area into the dated migration set) so a from-**Schema baseline** test rebuild performs the same change. Staging exists for DDL unsafe on the normal deploy path: a destructive drop, or a change whose live readers must be gone first.

Its after-the-code ordering is a property of *that* unsafety, not the house rule for hand-run schema changes; the additive case is a **Schema-first migration** and runs before. Reading this entry's ordering as general is how a migration comes to be documented in the exact reverse of the order it requires.

Graduating carries two parity obligations, because production and a baseline rebuild must end in the same shape. Applying only part of a prepared file by hand leaves production diverged from the graduated file — so the whole file is run, and production is then checked against every object class it touches (tables, functions, policies, triggers), not just the headline ones. And when the change drops baseline tables, it shifts the schema-shape counts the test harness asserts, which are rebased in the same graduation.

### SECURITY DEFINER function
A database function that runs with its owner's authority rather than the caller's. Because that owner also owns the tables, row-level security does not constrain it — so a SECURITY DEFINER function is the standard way to perform a privileged action, and the standard way to leak one.

Locking one down here takes more than the obvious revoke. This project auto-grants execute to the anonymous and signed-in roles whenever a function is created, so those grants are attached *directly* rather than inherited from the public pseudo-role — revoking the public role therefore changes nothing. The function is only closed by revoking from the anonymous and signed-in roles **by name** and granting solely to the service role. Whether a later edit re-opens it turns on a distinction worth holding: the automatic grant fires on *creation*, so replacing an existing function's body in place preserves the permissions it already had, while creating it fresh — or any change that drops and recreates it, which is what altering its signature does — re-opens it silently. The other way it re-opens is an explicit grant to the signed-in role carried forward in a copied migration body.

### SECURITY INVOKER function
A database function that runs with the caller's own authority — the default mode, and the counterpart to a **SECURITY DEFINER function**. Because it executes as whoever calls it, row-level security still applies to every table it touches, so wrapping a read in one does **not** let it see rows the caller could not; calling it from a signed-in client is exactly as RLS-constrained as the equivalent direct query.

This is why "route the check through the function" is not, by itself, a way to escape RLS. A read-only status helper written this way is safe to grant to signed-in callers — it takes no caller-supplied identity beyond the row it reads and performs no writes — and the reasons to prefer it over an inline query are robustness (a clean false for a missing row instead of an error) and one consistent call site, not privilege.

## Content generation

### Run
One end-to-end generation job for a single piece of content: source article → angle selection → storyboard → content output → post-steps (rendering, audio synthesis, compliance intake). A run is marked completed as soon as its content output is saved — decorative post-steps such as the hero image must never gate completion, because an interrupted post-step would otherwise strand a finished piece invisibly.

The exception is a post-step that produces the piece itself rather than decorating it: where the artifact *is* the output, the run stays in flight until that artifact lands, and completes only once it does. Such a run is not merely uncompleted, it is owed work, so it carries a status naming what it waits for and something outside the original request must be able to finish or fail it (the Reaper). The distinction to hold is decorative versus constitutive, not "post-step versus not" — reading it as the latter either completes a piece that does not exist yet, or strands one that does.

### Daily plan
The durable row a client's editorial routine writes each morning: the day's picks with their reasons, formats and slot times, the stories passed over with the gate each failed, and a set of researched backups the client may swap in. How many of each it carries is a setting, not a property of the plan. It is the contract between three separate pieces of work that never share a process — the unattended morning run that writes it, the card the client answers, and the execution run that makes and publishes what was decided — which is why its whole lifecycle has to be readable from the row alone rather than inferred from an agent task's status.

Its statuses distinguish outcomes that look alike from outside: **empty** is a thin day, a real editorial result, while **failed** means the morning run broke and nobody was told what today's plan was. Confirmation carries the same distinction — a plan confirmed by **silence** at the deadline is a day that went out unread, recorded as such per piece, and is not the same event as one a person confirmed.

### Candidate
A story from an ingested feed that the morning run may pick, and that a published piece may cite as its source.

A pick must *be* a candidate — nothing else carries an identity the plan's validator accepts as a source. So a morning holding **Leads** but no candidates is not a quiet news day, it is an input failure, and asking a model to choose from it buys a refusal it could have predicted. Distinguishing the two is what keeps "we could not read your sources" from reaching a client as "nothing was worth posting".

### Lead
A signal about what an audience is engaging with — a trending topic, or a post by an account the client watches — which may steer *which* candidate gets picked and can never be a pick's source.
*Avoid:* chatter

The guarantee is structural rather than instructed: a lead carries no identity the validator would accept, so nothing depends on a prompt asking nicely, and a second kind of lead inherits the guarantee by taking the same shape. It is also why leads do not count toward whether a morning has enough to decide on — a signal that cannot satisfy the decision is not substance for it. Leads are attributed to the account that *owns* a post, never the one that was queried; a platform surfaces collaborations and reposts under the account you asked about, so the two are different claims.

### Cleared account
A social account a client has named on their routine, carrying two independent permissions: whether we may read it for story ideas, and whether we may cut clips from it.

Being on the list is not itself clearance for either. The two are granted separately and neither implies the other — reading an account cleared only for clips spends a vendor call nobody asked for, and cutting from one cleared only for reading is a licence claim nobody made. An account named before the permissions were split is treated as granting both. "This client watches nobody", "they named accounts but none for ideas", and "we could not read the saved list at all" are three different facts, and only the first is theirs to act on.

### Effective pick
The pieces a daily plan will actually make: picks the client kept or left unanswered, plus any backup swapped in for a pick, at the position it inherited. An unanswered pick counts as kept because the routine's default is action — if nobody opens the card, the day still happens. Dropped picks, the picks a swap replaced, un-swapped backups, and the passed-over stories are all excluded. It answers what was *decided*, never what happened afterwards, so it reads no execution state; a decided piece can still be **held** rather than queued when the cap on what silence may publish is spent, or when it was risk-flagged and *nobody looked at it* — a pick the client explicitly kept, or a backup they swapped in, has been considered by a person and goes out even under a silent confirmation.

### Execution run
The unattended agent turn that makes ONE piece a daily plan already decided on. It is dispatched by the editorial sweep at most one at a time per workspace — the three durable compute slots are shared with live chat — and it carries a standing order naming the exact format, headline, angle and source URLs, with an instruction to stop and say why rather than substitute any of them. Its idempotency key is derived from the plan item, so a re-dispatch after a crash is handed the turn that already exists rather than generating the piece a second time.

What makes it different from the morning run is where the human sits. The morning run asks nothing because it writes a row for a person to answer; the execution run asks nothing because that answer has already been given, hours earlier, on the card. It never publishes: a piece is made, format-checked, approved from the recorded decision, and only then handed to the publisher at its slot time.

### Silence confirm
A day's picks locked in by the deadline passing rather than by anyone answering. It is recorded as its own kind of confirmation — never folded into a human one, and never attributed to a person — because the whole point of separating them is being able to count later how often nobody looked.

It reverses a product rule ("a human always approves") and is only defensible with the narrowings it was bought with: a risk-flagged pick nobody touched is **held** rather than published, silence may publish no more than a stated daily cap, and a **paused** routine confirms nothing at all — which is what makes "I am away this week" a different state from "I did not open the card". The approval it produces is stamped from the decision recorded on the plan row, never by the agent judging its own output, and it locks *which stories run* rather than declaring any piece good: every gate that judges the piece itself runs afterwards, unchanged.

### In-flight piece
A piece whose publish has already left the building: the post row is claimed and the provider may have accepted it, so what happens next is the provider's answer and not ours to decide. It is neither finished nor stoppable.

That makes it the one thing a pause cannot take back. Stopping a day cancels every piece it can, leaves this one alone, and says so — recording it as cancelled would be a false record while the post goes live, and it would also strand the submission, since only an in-flight piece is ever settled. "Nothing more will happen" and "something is already happening and only the provider can say what" are different states, and collapsing them is how a client's card and their account start disagreeing.

### Format fallback
A piece made in a different format from the one its plan named, with the swap recorded and shown to the client. Today it happens when a short clip cannot be licensed, fetched or assembled: the pick is not dropped and the client is not left with a gap, so the piece is made as a carousel instead.

The plan keeps saying what was PLANNED and a separate field records what was DELIVERED, because the two disagreeing is the fact worth having. That is the difference between a fallback and the silent substitution it exists to prevent — a piece delivered in a format nobody chose, with nothing anywhere saying so, is indistinguishable from the plan having asked for it.

### Content output
The produced piece a Run yields — its copy, caption, and the metadata describing any media attached to it. It is what the feed displays and what every publishing surface reads, and for non-regulated content it also carries the approval state the publish gate checks.

A run may accumulate several outputs across regenerations, of which exactly one is current; readers resolve the current one rather than the newest row, and writers that attach media or move approval state must target that same one. Where the media is constitutive rather than decorative, the output lands *before* the media does — so an output existing is not evidence that the piece is finished, and treating the two as equivalent is what lets a run report success with nothing to show.

### Pre-pass
A cheap call made *before* the main generation call, whose output is folded into that call's prompt — a
classifier deciding whether research is worth doing, a vision read of an attached image, a web lookup
for facts the model would not know. The inverse of **Best-effort**, which runs after the thing it
decorates and may fail without cost: a pre-pass runs first, and several may run concurrently before
the main call begins.

Its contract is to degrade to *nothing* rather than to fail. A pre-pass that errors, times out or
returns an unusable answer contributes empty context and the main call proceeds without it, so the
visible result is a blander output rather than an error — which means a pre-pass that has silently
stopped working looks exactly like one that correctly decided it had nothing to add. Anything gating
a pre-pass therefore needs its own measurement, because a gate stuck closed and a gate working
perfectly produce the same logs.

### Prompt guide asset
A block of prompt text kept as a file and read at run time rather than compiled into the code, so a
model's instructions can be edited without a deployment. Each one belongs to a specific generation
target, and the instructions a model actually receives are assembled from it.

Two consequences follow, and both have caught people. Editing one changes model behaviour, not
documentation — every byte is in the live system prompt, so it is code that happens to be prose. And
because it is resolved by path at run time, moving or deleting one breaks generation in a way no type
check or test import will catch, which is why the project treats their location as a standing
invariant rather than a convention.

### Best-effort
A decorative step that runs after the thing it decorates is already committed, and whose contract is that failing costs only itself. A best-effort step never blocks the write it follows, never fails the Run, and leaves the artifact exactly as it found it — so illustration, media linking, and archival cleanup are best-effort, while a step the piece is meaningless without is constitutive and is not.

Being best-effort is a property of the step's *failure handling*, not of its intent, and it holds only while the step is genuinely bounded. Work that can outlive the invocation it runs in has no way to degrade: the process dies mid-step, and the Run it promised not to endanger is Stranded anyway. So the guarantee is only as real as the ceiling — an unbounded best-effort step is a constitutive one that has not noticed yet. Bounding it means the step yields when its allowance is spent, shipping whatever it finished, rather than being cut off partway.

Scheduling is a third axis, independent of both and the one most often collapsed into them. Failure handling says a failure costs only itself; bounding says the step finishes inside its allowance; neither says the step is *waited for*. An unawaited step's only carrier is the invocation that is already ending, so the question that settles it is what will observe the outcome once the launcher looks away — a later reader, a sweep, a retry. Where something will, launching and walking away is a real design; where nothing will, the step is best-effort in name and lost in practice, and the loss is silent precisely because nothing was watching to notice it.

### Stranded
Work left in an in-flight state that nothing remaining will ever move. It is not slowness: the process that owed the transition is gone — killed at a serverless ceiling, deployed over, or never scheduled — so no amount of waiting resolves it. Stranded work is doubly costly because in-flight states are usually counted: they hold concurrency slots and suppress the guards that would start replacement work, so one stranded row can quietly halt a whole workspace's automation rather than merely losing its own piece.

### Reaper
The recurring pass that finalizes work nothing else will — the outside observer a Run's constitutive post-step depends on. It exists because any process that can be killed without running its own cleanup needs something beyond it to notice, so shortening the work only narrows the window rather than closing it.

A reaper's two failure directions are not symmetric, and the design follows from that: acting too late leaves a slot blocked a while longer, while acting too early destroys work someone is waiting for. So it measures from the clock of the *current attempt* rather than from when the row was born, it treats an unreadable clock and an unanswerable health check as reasons to leave the row alone, and it resolves work whose artifact actually landed as completed rather than failed. Where age alone cannot separate a dead servicer from a merely busy one — notably a queue served oldest-first, where the rows that age out are the ones next in line — it must additionally establish that the servicer is dead before acting. The evidence it reads for that has to outlive the transitions it is trying to detect; a marker the finishing write erases reports a healthy busy servicer as a dead one.

### Format spec
A catalog entry describing one fixed output format — its category, name, and structural details. Every run anchors to exactly one format spec, and the spec's own prompt is what guarantees the output's structure (slide shape, audio segments, graphic structure).

### Format intent
The operator's free-form format request carried on a run: a modality, the deliverable described verbatim, the operator's craft direction, and optional length targets (words, slides, seconds). Generation honors it as guidance layered over the anchored format spec. It is absent on every automation and wizard run, which is what keeps their legacy path unchanged.

The deliverable and the craft direction are two facts, not one. *What to produce* is the piece being asked for; *how to write it* is the angle, tone, structure, hook and reading level. Carrying only the first is how an operator's direction disappears without anyone noticing: the run still succeeds, the piece still reads well because the brand voice carries it, and nothing records that the direction was dropped.

Its values are bounded at intake and re-validated on every read — the stored copy is never trusted, and a malformed intent degrades the run to the legacy path rather than leaking into a prompt.

### Modality
Which generation machinery a free-form run uses: text, carousel, video, audio, or image. Distinct from the format spec's category (the catalog taxonomy) and from the requested format itself (a sonnet and a press release are both text). The agent infers it from the operator's request.

### Preset anchor
The pattern that keeps free-form runs renderable: a free-form run still anchors to the nearest preset format spec — chosen honoring the format intent's numeric hints — so the pipeline keeps the output structure its renderers require, while the intent overlays the operator's actual request as guidance. An anchor chosen blind to the intent's hints contradicts the very request it carries, which is the pattern's characteristic failure mode.

### Feed bridge
The mechanism that surfaces a publisher-scoped media generation (for example, a scene clip) inside a client workspace: it stamps the generation with the workspace and creates a workspace-scoped content-feed entry anchored to a lightweight run, so a generation that physically belongs to a publisher becomes attributable and visible to the workspace. It runs as the human actor and is best-effort — a linking miss is logged, never fatal to the already-paid generation. Retired avatar records may still use this bridge until removal.

The feed entry and its anchor run must mirror the generation's real state across the *whole* lifecycle: a status is derived from the generation, never hardcoded, and every terminal transition — completed, failed, and a permanent-storage give-up (which resolves to failed) — re-syncs both. The reconcilers that finalize a generation outside its original request create-or-sync rather than update-only, so they heal a missed link instead of only patching an existing entry, and a charged generation can never be stranded out of the feed.

### Research provenance
The record of the external sources an agent consulted to produce a piece, surfaced on the published output — a footnote or byline for text and graphics, a caption for video and audio — and enforced by a hard publish gate: a piece whose claims rest on research cannot publish without its sources attached. Provenance travels with the content across every format (a video carries it via the optional article link), so the source trail is a property of the piece, not of the surface that happens to render it. It is distinct from the compliance gate: provenance answers *where a claim came from*, the compliance gate answers *whether the piece may ship* — a regulated piece must clear both.

### Internal publish
The client-workspace publish action that runs the entire publish gate chain and flips a piece's Review status to published without posting to any external account — a deliberate dry run of everything except the outward call. It now sits alongside real external posting on the same client-workspace surface rather than standing in for it: the two are separate actions, and marking a piece published internally still posts nothing outward. An audit that reads the internal publish as proof no real publishing exists is misreading a gate as an absence.

### Length target vs length band
Two article-length numbers on a lens version with deliberately different powers. The **target** is what we ask the writer for — seeded from the client's own onboarding samples, it shapes the prompt and nothing else; no check ever reads it, and it is deliberately excluded from the confirmation write path because it claims nothing about who approved it. The **band** is the min/max the finished piece is checked against — confirmation-attributed, and the only thing a length violation can be measured from. A workspace with a target but no band produces articles nothing can judge for length; collapsing the two, or letting a check fall back to the target, would enforce a rule the client never confirmed. A breach of the band is **advisory and recorded**: it flags the piece for a human with its count and
its limit rather than refusing it, and that measurement is stored beside the verdict. Both halves
changed together — for a period a breach refused the piece while the measurement behind it was kept
nowhere, so the stored outcome said a piece was refused but not by how much. Anything that reports
on length now reads the stored finding: not the verdict, which no longer mentions a breach, and not
a fresh measurement taken at display time, which would describe whatever the text has since become.

### Suggested band
A length band derived from the target and offered to an operator who has none saved, rendered as visibly provisional. It is deliberately **tighter than the range the writer's prompt states**, because a prompt range is generous on purpose — nothing counts the result — while this seeds a rule that is counted. It enforces nothing and writes nothing until the operator applies and confirms it, at which point it becomes the real confirmation-attributed band. Confirming one arms a counted rule — a breaching piece is saved, is not refused, and carries a recorded flag for a human — which is why the confirm surface states that consequence rather than treating the click as bookkeeping. A workspace that has confirmed no band is not measured for length at all, so confirming is what brings the client's pieces into the count.

A client's own stated limits outrank it: where the client wrote a cap in their own guideline, that prefills the fields and no suggestion is offered.

### Measured job
A text-generation job whose model was chosen by replaying its own real production inputs against
candidate models and comparing the results, and which therefore names that model at its own call
site. Most other jobs name none and take the platform's shared default — not as a decision, but as
the absence of one. Some name a model with no measurement behind it, which is the weaker case this
term exists to separate out: naming is not measuring.

The distinction is what makes a model change safe to reason about. A measured job's choice is scoped
to the job it was measured on, so it carries the evidence that selected it and the conditions that
would reverse it; changing it affects that job alone. The shared default is therefore never the place
to record a choice: editing it moves every unmeasured job at once, on evidence gathered from none of
them. The same trap sits one level down, in any model constant several jobs read and in any options
object several branches share — a measurement covering some readers of a symbol does not license
editing the symbol.

Being measured is not the same as being settled. A job can be measured, moved, and still rest on
weaker evidence than it looks — a human check that failed to reproduce the automated one, for
instance — so a measured job records what would justify reverting it, not merely what justified the
move. Distinct from the **Video model registry** and **Image model registry**, which declare the
models a publisher may *choose between*; a measured job's model is an internal routing decision no
publisher sees.

## Carousel rendering & QA

### QA snapshot
The record a carousel render writes about itself: how many slides it produced against how many were expected, a plain-language summary for the operator, and the coded findings a reviewer or a gate should act on. It is written by the render, never by the surface that displays it, and it is what the approval gate reads to decide whether a piece may be approved and published.

Evidence is not uniform across render strategies, and nothing may assume it is. A Layered render measures its own output and can report per-slide detail; a Whole-slide render has nothing to measure and reports only the shared summary. A reader that demands the richer shape therefore answers "no evidence" for a render that produced perfectly good evidence of the other kind. That answer is indistinguishable at the gate from "not rendered yet", so the piece is blocked with no remedy — re-rendering runs the same strategy and writes the same shape. A gate reader that can answer nothing for more than one reason has to say which reason, and a reader widened to accept a second shape has to widen every consumer's expectations in the same change, or the surfaces that display the evidence start reaching for fields that are no longer there.

### Whole-slide render
A carousel render in which a model draws each finished slide as one image, following a selected reference for its look. No text exists as a separate object, so nothing about the slide's typography or copy placement can be measured afterwards: its evidence extends only to whether every slide was produced, and the visual check stays a human one. Contrast Layered render.

### Layered render
A carousel render in which the system places headline, body and imagery into a template itself and composites the result. Because it owns the layout it can measure it, so font resolution, image fit, and whether required copy stayed inside its safe region all become recorded findings. Contrast Whole-slide render.

### Hard blocker
A coded finding in a QA snapshot that refuses approval and publication outright, as distinct from the majority of findings, which ask a human to look. Membership is fixed by an explicit list of codes rather than inferred from severity wording, so a newly introduced finding is advisory until it is deliberately promoted. Distinct from the compliance gate's Advisory check, which scans regulated copy for prohibited phrases and binds nothing on its own.

A hard blocker is only as strong as the strategy that can produce it. Findings drawn from layout measurement cannot arise from a Whole-slide render, so for that strategy the gate reduces to "every slide was produced under a snapshot version we understand" — which is the whole of what that strategy can evidence. Reading a passing gate as a measured layout is the characteristic error. It follows that a test which hands a blocking code to a fixture proves the list still blocks and proves nothing about whether that code can ever occur on the path being gated.

### Graphic
One picture of any kind — an infographic, a flow diagram, a wordless cover, a poster — made from
a single chat ask (`modality: "image"`). It is the format that replaced the standalone Infographic
(ENG-708): any single-picture request is a Graphic, whatever the operator calls it; only the words
"carousel", "slides", an explicit "1-slide carousel" or a "single card" (the card plus the brand end
card) still make a carousel.
*Avoid:* infographic (as a format name), image post, single-page carousel

It is stored like a one-slide carousel on purpose — `carousel_copy.slides[0]` carries its words,
`generated_image_urls` its one picture — so the feed, the approval gate, posting and download
treat it exactly as they treat a carousel slide, and "make the arrows bigger" is the same targeted
edit a carousel slide gets. What it does not share is the copy pass and the template rescue: its
words come from the **picture brief**, and a picture the model could not paint is a failure said
out loud, never a template slide standing in.

Its shape is the ask's: 4:5 unless the operator names "square" (1:1) or "story size" (9:16). The
shape is stamped on the run (`format_intent.aspectRatio`) and `graphic-canvas.ts` turns it into the
painted canvas — 1080x1350, 1080x1080 or 1080x1920 — which the variant records as
`render_metadata.width/height`; a targeted edit reads that back so it never reshapes the picture.

### Picture brief
The plan a Graphic is painted from: the title line (or none), the facts, steps or labels that will
appear on the picture — each traced to the article or the verified source excerpts — what the
picture shows, and whether it is wordless. Written by the storyboard stage before anything is
painted, on the writer model, so every painted number has a source before it exists.

The brief is what the **word-check** measures against: the finished picture is read back and every
line compared, character by character, to the brief. A picture that misspells or invents a word
is redrawn once with the offending words named; a second miss marks the piece for review
(`painted_text_mismatch`) rather than shipping a garbled fact. A check that could not run is
recorded as such (`word_check_unavailable`) and is never a pass — an unknown is not a defect, but it
is not a clean picture either.

## Prompt safety

### Wrapper tag
A named delimiter that marks a span of a prompt as **data rather than instructions**, so a model reads
the span as material to work on and not as directions to follow. Every slot that carries text the
platform did not author — a fetched page, a transcript, a scraped site, a client's own lens document,
a sentence being rewritten — ships inside one.

A wrapper tag is only a boundary if two halves are both present: the name is registered in the shared
list of tags to remove, **and** the wrapped content is passed through the strip before the wrapper
goes on. Either half alone is decorative. Registration without the strip leaves a planted closing tag
sitting in the body; the strip without registration stops covering the tag the day someone renames
it. The strip must also run to a **fixed point** rather than once, because removing one tag splices
its neighbours together and the splice can form another — a single pass can hand back a working
closing tag that appeared in no input.

### Nonce-suffixed slot
A Wrapper tag whose name carries a per-call random suffix, used where the wrapped text is chosen live
by an attacker. Guessing the delimiter is then infeasible, so the slot resists a closing tag written
blind; the shared strip still covers every variant because it matches the registered base name plus
any suffix.

The weaker plain form is the right choice where the wrapped text is staff-approved and the assembled
output must be identical across two reads of the same record — a random suffix would buy nothing
against that threat and would make the output non-deterministic. Choosing between the two is a
judgement about who authored the text, not about how important the slot is.

## Source grounding

### Grounded judge
The single primitive that asks a model whether one block of untrusted text answers a question, used by every gate that has to decide whether writing is supported by evidence. It returns an enum verdict plus a bounded score and nothing else — deliberately no free-text field a fetched page could populate and a downstream consumer would read — and it never sees a URL or outlet name unless the caller explicitly declares those labels meaningful. A judgment that does not complete resolves to a distinguishable closed sentinel rather than a verdict, so a caller can tell a provider outage from a genuine rejection.

Its verdicts are **not reproducible run to run**, even at zero temperature. Any claim that a change improved or regressed a grounded-judge outcome has to be a rate measured over repeated trials on a fixed evidence set, never a single observation.

### Source verification
The gate that decides whether a retrieved source is allowed to inform a piece at all: the platform fetches each candidate page itself, extracts the article body, and asks a Grounded judge the weak question — does this page substantiate the topic. Only survivors are eligible to reach the writer; which of them actually do is the Cited set. Each cited survivor's Verified excerpt is persisted as the record of what was actually checked. It fetches through the audited outbound chokepoint and refuses anything that is not real markup, because a link the retrieval layer supplied is attacker-influenced and its verdict gates publication.

### Cited set
The bounded set of verified sources a piece is actually built on — the survivors that both inform the writer and are persisted as that piece's evidence. Source verification can return more survivors than a piece will ever cite, so the set is cut: anything without a citable identity is dropped, and the remainder is capped.

The cut happens exactly once, before the writer runs, and that singularity is load-bearing rather than tidy. The Claim check judges only the persisted evidence, so a source the writer read but the piece did not persist is material the gate cannot substantiate — the piece states something true and is refused for it. Cutting on one side only reintroduces that gap even when every individual excerpt is aligned, which makes set membership as much a part of evidence parity as the excerpt text is. When nothing survives the cut, the piece is refused rather than written with no evidence.

### Independent source
A distinct *outlet* among a piece's citations, counted where a client's guideline sets a floor on how many a story must rest on. Independence is decided by registrable domain rather than by link or by outlet label: the same masthead cited twice — a syndicated copy, a regional edition, a second article on the same site — is one independent source, because a floor a single publication can satisfy alone is not a floor.

The floor binds only where a person confirmed the number for that client. Every client's guideline is seeded with a suggested value, and counting against the seed would hold every client to a rule none of them accepted; an unconfirmed floor is therefore no floor at all rather than a default one. Falling short is advisory — it reports that a piece rests on fewer outlets than the client asked for and leaves the judgement about whether this particular story needed more to a person.

### Verified excerpt
The bounded slice of a source page kept as evidence after Source verification passes — the topic-relevant window of the article body, not the head of the page. It is deliberately not the whole page and deliberately not chrome: menus, teasers and bylines satisfy the weak verification question while carrying none of the specifics a later check will test, so an excerpt selected blindly from the top of a page silently starves every downstream gate. Each excerpt carries a version marker recording which evidence contract produced it, which lets a later gate skip material it was never calibrated for instead of refusing it forever.

### Claim check
The publish-time gate that asks a Grounded judge the strong question — is every checkable fact and every outlet attribution in the shipping body supported by this piece's Verified excerpts. It judges the text that actually ships, not a fragment of it, and it re-fetches nothing: the excerpts are the only trustworthy record of what the sources said when they were verified, and re-reading a live page at publish would reopen the window between verification and publication. It gates facts and attributions only — interpretation, analysis and prediction are not claims an excerpt can substantiate. It fails closed and carries an operator kill switch for a judge-provider outage.

### Fact diff
The check that compares a text transform's input against its output and reports what changed factually, used wherever the platform rewrites text it has already grounded. It compares numbers by normalized magnitude and unit rather than by string, and position-independently, because rewriting reformats figures constantly and a literal comparison rejects good work for its rendering: the same figure written as a percentage, a scale word, an abbreviation, or a spelled-out cardinal is one fact, not four, and a token that moved to a different sentence has not changed.

Its two directions are not symmetric. A number present in the output but absent from the input is invented, and that is the disqualifying category — nothing upstream substantiates it, so it is a claim no **Verified excerpt** can support. A number the transform dropped is a completeness question rather than a fabrication, and named entities are noisier still, because most apparent losses are heading words normalised to sentence case.

Whether the dropped direction is worth blocking on depends on **who is watching the transform**, and that scoping is the whole of it. For an *operator-initiated* transform — the selection rewrite, where a human chose the span and reads the result — only the invented direction is worth blocking on: a dropped figure is visible to the person who asked for the change, and refusing on it costs them work for a judgement they are present to make. For an *automatic* transform that runs inside generation with nobody watching the sentence, both directions block. The asymmetry above assumed a reader, and a rewrite that quietly loses a figure still clears the **Claim check**, because the surviving text is all the excerpt is asked to support — so the loss has no second detector. The anti-slop filter is the automatic case and enforces both; the selection-rewrite route is the operator case and continues to enforce invented only.

It is an early warning, not a guarantee, and that distinction is load-bearing precisely because the check is cheap enough to invite over-trust. It sees only the transform's two texts and nothing about the piece's sources, so it can observe that a figure appeared from nowhere but never that a figure is true. The **Claim check** remains the gate that decides whether the shipping body is supported, and a fact diff neither substitutes for it nor licenses relaxing it.

Over-trust has a second axis, distinct from that one: the invented direction is not exhaustive either. Normalization is what makes the check usable, and every fold it applies is a chance for two genuinely different figures to compare equal, so a fact diff carries declared classes of figure it does not catch at all. A clean result therefore means "nothing this check can see appeared from nowhere" — not "no figure was introduced." Both limits are properties of the check, not defects awaiting a fix, and both belong in the same breath whenever a clean result is cited as evidence.

### Pinned source
A source the operator named rather than retrieval found, guaranteed a place in the Cited set. Retrieval may add sources around it but may never displace it, and the cited-set cap bounds only the searched remainder — otherwise an operator who supplies more sources than the cap allows makes the guarantee unsatisfiable. Being pinned is about provenance authority, not quality: it does not exempt the source from being fetched and excerpted by us, and it does not exempt the piece from the Claim check, which still judges the body against the pinned excerpt like any other evidence.

A pinned source also changes what a read failure means. Because the guarantee is that shipped content cites what the operator named, a URL that cannot be read produces no content at all — there is no excerpt to cite, and a degraded piece would be one that cites material nobody read.

### Silent substitution
The failure mode where a piece is produced from evidence the operator did not supply, while presenting itself as sourced from evidence they did. Its signature is a request that names a source and a pipeline that only accepts a query: the named source is discarded, a search string is inferred from it, and whatever retrieval returns becomes the piece's evidence. Nothing errors, so the operator has no signal — and whether their source ends up cited at all is decided by whether the search happened to re-find it.

It is more dangerous than a visible refusal, which is why the two must not be traded off against each other. A refusal costs the operator a turn; a substitution costs them the ability to know what the piece was built on, and it is worst precisely where sourcing matters most — named people, health, casualties. Any surface that accepts a source therefore has to accept it *as* a source, and a path that can silently fall back to searching the topic is the defect rather than a graceful degradation.

### Sourced article
A library article that carries at least one usable citation, and therefore may back new work. The distinction is load-bearing because the library holds both kinds and the unsourced ones are the majority: an unsourced article stays readable, but every lane that reaches an article to write from it refuses to offer it.

Sourced-ness has exactly one owner, and that is the point of the concept rather than an implementation note. The question is asked at every reach lane — library search, the podcast and scheduled-automation pickers, and direct resolution by article id — and a lane with its own idea of the answer is how a whole feed of unsourced articles stayed available for months while the classification rule was assuming the opposite. Two storage shapes both count as sourced: the ordinary list of citations, and a legacy single-link form the feed wrote in early 2026. A test that recognises only the list shape silently reclassifies genuinely sourced older articles as unsourced.

Refusal is cut at REACH, never at publish. An article already carrying a piece through generation is not retroactively disqualified — regeneration of existing work is deliberately exempt — because the cost of blocking finished work a client is waiting on is worse than the exposure it removes.

### Trust class
Whether a candidate source was named by the operator or found by retrieval, used to decide which fetch-time restrictions apply to it. Restrictions that exist to defend against retrieval choosing a hostile or unreadable target can be relaxed for a Pinned source, because the operator naming it is the editorial decision those restrictions were standing in for.

Trust and provenance are separate axes and they diverge at exactly one place: a destination reached by following a link out of an operator-named source is still that operator's citation by provenance, but holds retrieval-class trust. Collapsing them looks like a simplification and lets a hostile page launder an otherwise-restricted target into the trusted class through its own outbound link. The marker also rides the individual candidate rather than the call — a single verification batch normally mixes operator-named and retrieved candidates, so a call-level flag would silently relax the restriction for the retrieved ones too.

A relaxation is only worth granting where the platform can actually read the target. Trust is permission, not capability: exempting a host we have no reader for means fetching its login wall and citing the chrome, which is worse than the refusal it replaced.

### URL resolution gate
The per-turn obligation that every link in an operator's message be accounted for before that turn may produce content. Only two outcomes discharge it: the link was read as a source, or it was routed to a reader as a visual reference. A link that could not be read does not discharge it — that turn produces nothing at all, rather than content minus the source the operator named. It exists because the measured failure was the model declining to read a pasted link and drafting anyway, so the obligation is created from the operator's own message at turn start, whether or not the model acknowledges the link.

Only a server-side result may discharge it. Anything the model asserts about a link is an argument, and arguments do not clear the gate — otherwise the guarantee reduces to an instruction the model can decline. Its failure directions are asymmetric: a gate that stays closed on a source that was read costs a turn and is visible, while a gate cleared by evidence about anything other than the link itself restores the exact defect it was built to prevent, invisibly.

### Recency window
The server-computed date bound a live-web research call must respect, derived once per turn from the operator's raw message — never from the tool argument, where the model has already rewritten "recent" into a query string. Time words map to fixed widths ("latest" is 48 hours, "recent" is 30 days, a news-posture request with no time words gets 7 days, evergreen gets none), and the model may widen the window but never narrow it — the same server-holds-the-truth boundary as the rest of the per-turn state. An empty window widens itself one ladder step at a time and reports the widening as a structured marker the agent must relay to the operator, so a tight width costs a sentence rather than a failed request. A source whose publish date cannot be read ranks below every dated source, and under a window of 48 hours or less it is dropped: at that width the platform is making a specific freshness claim and must not back it with a page whose date it does not know.

### Paid placement
A source page that is itself bought distribution — marketing collateral a company paid to have run as coverage, usually carrying a literal disclosure line ("this is a paid press release") near the top of the page text. The class is defined by the disclosure, not the host: the audited case ran on a mainstream finance portal that no press-release-wire host list would catch. It is distinct from an ordinary press release — a company's own announcement, a legitimate primary source for what the company said, never for independent findings. The ENG-276 product contract splits the two: a placement is excluded from evidence outright, while an ordinary release is kept, ranked low, and labeled so a piece may attribute claims to the company but never cite it as an independent study.

## Help & product knowledge

### Help Assistant
The in-product chat surface that answers questions about the platform itself — what a feature does, what it costs, where to find it. It is scoped to the product and declines everything else, and it resolves the asker's tier server-side rather than accepting any claim from the client, so a self-serve user is never told about staff-only surfaces. A route the client says it is on is a hint that only selects which surface to prefer; it is matched against the tier's own known routes and otherwise ignored.

### Derived fact
A user-facing statement rendered from the same constant that drives the behavior it describes, rather than transcribed by hand. The rule that produces one is *import the fact, never type it*: a number typed into help copy is a claim that can silently diverge from the product, while a rendered one cannot.

Deriving is necessary but not sufficient. A constant whose name implies a global limit may in fact be enforced per-variant, in which case the derived sentence is sourced correctly and is still false. A derived fact is true only if the constant it reads is the value the runtime actually enforces for every variant the sentence covers — so a limit that varies by variant needs a named per-variant accessor, and the copy either calls it or enumerates the variants that differ.

The accessor moves the problem rather than ending it. If it answers by naming the variants that differ and falling back to a default, a variant added later inherits that default without anyone deciding it should, and every consumer derived from the accessor then reports the unchosen value in unison — agreement across derived surfaces is evidence of shared provenance, never of a correct value. Where getting it wrong costs money or strands work, the accessor should be exhaustive over the variant type, so that adding a variant without stating its value fails to build instead of defaulting quietly.

### Anti-rot guard
A test whose purpose is to fail when product copy drifts away from the product, rather than to check that the copy is correct today. It asserts that content contains its renderer's exact output, so a changed price or an added model flows through with no test edit, while a reintroduced retired claim goes red.

An anti-rot guard checks provenance, not truth: it cannot tell that a correctly-sourced sentence is false, because both sides of its comparison come from the same source. Guards written as pure negatives ("this retired term is absent") also pass trivially on empty content, so each needs a companion assertion that the content is substantial, and a guard that scans source text can only support negative claims — an identifier survives in an unused import long after the code stops calling it.

## Operator console & reviewer

### AI reviewer
The pre-publish quality judge that scores every outbound piece across four lenses — brand-voice adherence against the workspace's Editorial guideline, AI-slop detection, platform fit, and hook quality — and routes the piece on its verdict: ship, bounded auto-rewrite, or the operator queue. Factual accuracy is not its job; the existing fail-closed gates (source verification, claim check, compliance) stay authoritative and the reviewer surfaces their verdicts rather than re-judging them.

### Router mode
The earned per-client state where an AI reviewer pass auto-ships a non-sensitive piece with no human touch. Every client starts in review-assist (the reviewer annotates, a human still approves everything) and graduates to router mode only on measured reviewer precision; sampled human spot-checks continue after graduation, and a kill switch reverts a client to review-assist instantly.

### Proposed rule
The unit of the learning loop: a per-workspace candidate rule distilled from operator edit diffs, rejection reasons, client feedback, or post performance, which takes effect only when the operator approves it into the client's Editorial guideline. Learning is visible and auditable by construction — no silent memory, no cross-workspace leakage.

### Sensitive item
A piece that requires client sign-off before publishing, decided by per-workspace sensitivity rules (topics, advertiser mentions, categories) or an operator's manual flag. Sensitivity is the only thing that puts a client in the approval path — everything else ships on A47's own review, which is what keeps the client from becoming the throughput bottleneck.

### Client link
A shareable no-login magic-link page — the client's only touchpoint with the platform. Two kinds exist: a review page where the client approves, rejects, or comments on a Sensitive item, and a report page exposing the advertiser-facing report pack. There is deliberately no client login or portal.

### Coverage plan
A per-client production contract — cadence, format mix, platform mix, and sensitivity rules — that the workspace agent executes continuously in the autopilot posture, while the operator tunes the plan and clears exceptions instead of producing pieces by hand.

### Ops alert
A staff-visible record that something failed in a way no user-facing error would reveal — the surface for failures a request survived. Raising one is the house alternative to logging and moving on, adopted after a whole class of refunds failed silently for months behind a logged, swallowed error.

Alerts deduplicate on their kind and a caller-chosen key, so a persistently broken workspace is one row whose recurrence count climbs rather than an unbounded stream; a recurrence of an alert someone already resolved reopens it, because a quietly incrementing resolved row is invisible. Raising one is always best-effort and never changes the caller's behavior — an alert that could throw would break the very path it was added to observe.

Context recorded on an alert survives its recurrences. A caller may therefore store a durable fact on the alert — the identity of a ticket it filed, the last failure of an external call it is retrying — and read it back on the next firing to decide what to do differently. This is what lets a recurring alarm reconcile an external artifact instead of re-creating one: without it, each recurrence forgets what the last one did and files a duplicate every time it fires.

Its typical caller is a **never-throw boundary**: code that must not fail its caller (branding, image generation, a durable step that would otherwise strand a paid run) and therefore catches everything and returns a fallback. Such a catch is correct, but on its own it converts a deliberately loud failure into a silent one; the alert is what keeps the failure observable while the contract is preserved. Alert on the error path only — raising one for an ordinary absence floods the surface with false alarms that deduplication then keeps looking fresh.

### Watchdog arm
One independent outcome a scheduled health check can report, each with its own condition, its own dedupe key, and therefore its own Ops alert and ticket. A check is written as a set of arms rather than a single pass/fail because the conditions it watches for are not mutually exclusive and do not share a remedy.

Two properties decide how an arm is read. **Arms differ in whether they are chained or independent**, and that is a deliberate choice rather than an implementation detail: arms in an if/else chain are mutually exclusive, so at most one speaks, while an arm evaluated outside the chain can fire on a run where every chained arm is clean. The independent ones are usually the *slow-burn* arms — the kind watching for a regression whose every individual day sits under the volume floor the daily arms require, which is precisely the class no chained arm can ever see. An arm firing alone next to clean short-window numbers is therefore a signature to read, not a contradiction to resolve.

**Some arms report that the check could not measure**, and that is a real outcome rather than a silent pass. An arm reporting insufficient data is what stops "nothing to see" and "nothing was looked at" from producing the same clean result — the same discipline a correct skip owes anywhere else.

Arms are the unit that gets muted, widened, or deleted when a check looks noisy, which is why naming them separately matters: quieting a check almost always means disabling one arm, and the arm most likely to look noisy is the one nothing else can replace.

## Testing & verification

### Vacuous guard
A guard that reports a safety it never verified. Usually it passes whether or not the thing it exists to catch is present, and then it fails silently, since its failure mode is *not catching something* rather than asserting a wrong value; two late-found causes instead bind tightly and aim at the wrong target. It is worse than no guard in every form, because it is believed. Usually the guard is a test or check; it can equally be a runtime conditional in production, and that family fails in its own way (below).

Vacuity has many distinct causes and no single reading heuristic finds them all: matching an identifier that survives in an unused import rather than binding to the call; asserting against a fixture shape the real source never produces; comparing two values that both come from the same source, which is a tautology (see **Anti-rot guard**); a double that cannot represent the failure the test exists to catch, so a correct assertion describes a world the double never enters (see **Double fidelity**); simply having no test on the guard at all, which a matcher blind to unexpected keys quietly produces for one property at a time; a fixture that satisfies a *different branch* of a multi-branch predicate than the one under test, so the assertion proves only that something rejected the input and the branch it named can be deleted with the check still green; a derived or aggregate value left outside the per-field sweep, where every input to it is pinned and the value computed from them is not; and a check whose expected value coincides with what the broken code also returns, so the input never enters the path the check claims to exercise.

That last cause has a second mechanism, and the difference decides the fix. The written form is about the *input*: the wrong one was chosen, the differentiating path never runs, and picking an input that reaches it repairs the check. But the coincidence can equally sit in the *observable*, with the input entirely correct — the path runs, the state genuinely changes, and the thing being read is simply not a function of that state. Presence in the DOM is the recurring example, because a framework may keep a node mounted for reasons of its own: an exit transition that defers unmount, or a keep-alive branch that hides rather than unmounts. No choice of input repairs that one; the observable itself has to change, to something the state owns synchronously. Which half applies is worth naming, because reading the assertion cannot tell them apart — both are green for a true reason, and the defect is a relationship living in another file.

The ninth cause is different in kind from the eight before it, and the difference is worth holding: those are properties of a *guard*, while this is a property of the *runner that reports on guards*. A runner that evaluates its checks eagerly, or otherwise lets one uncaught throw abort the batch, silently truncates its own result set — and a reader or tool that infers success from the absence of reported failures cannot distinguish "every check passed" from "no check ran". Vacuity at this level is invisible to every technique aimed at the guards themselves, because it removes the evidence rather than falsifying it; the runner must report positive evidence that work happened — a check count, an explicit total — not merely the absence of complaint.

The ninth cause has an **inverted twin**, and the inversion is what makes it hard to read. There the batch aborts quietly and the missing checks are mistaken for passing ones; here the batch aborts *loudly* — the file carrying the checks fails to build, so the runner reports a failure and a count of zero checks run. Nothing is hidden, and that is the problem: the redness is real but its cause is misattributed, because a build error about resolving a reference looks like a broken suite rather than a guard doing its job. The natural repair is aimed at the messenger — weaken or delete the check that "broke the file" — and every unrelated check sharing that file goes with it, never named in the summary. It arises wherever a check's subject must be *absent* for the check to be meaningful, while the toolchain resolves references to it before any check runs; the fix is to defer that resolution to run time so the absence becomes a value the check can observe rather than a condition the build refuses. The common signature with its twin is that both remove the evidence rather than falsifying it, so no assertion anywhere is wrong — which is why reading the assertions finds neither, and only a count of checks actually executed does.

The tenth cause is unlike the rest in *when* it arrives. The other nine are present from the moment the check — or its runner — is written, so the guard was never able to fail. A guard with this one was genuinely sound, and went hollow later, from an edit somewhere else. It appears wherever a check searches for a literal string that production also spells: the two copies are independent, so renaming the production side leaves the check hunting a string nothing emits. What makes it durable is that only some assertion forms announce it. A positive match fails loudly the moment its needle disappears; a negative match, or any ordering comparison built on the not-found sentinel an index lookup returns, quietly begins holding for every possible output. A rename therefore repairs the assertions that shout and leaves the ones that smile, and the suite stays green — so the loud assertions are not what protected the rename, and a reviewer who reads only the test result learns nothing. The remedy is to delete the second copy: the check imports the string from the module that owns it, so the two cannot drift apart. Where the exact wording is itself load-bearing, keep exactly one deliberate literal and mark it as deliberate, because deriving *every* needle removes the suite's last independent knowledge of what the wording is.

The eleventh cause is a property of neither the guard nor its runner, but of the **probe's sampling frame** — and it is the one that survives the discipline built for the other ten. A **Mutation probe** is only as good as the population it plants from, and when the planted changes are drawn from the subject's own visible domain, passing proves the subject sees what it was written to see and nothing about what it was never built to notice. This bites hardest where the guard is an *instrument* rather than a test — a comparator, extractor or scorer whose output licenses a decision — because the same author usually writes the matchers and the plants, reasoning from one list both times. The signature is a clean sweep alongside a result that reads as agreement, where the agreement is really an empty comparison: a dimension that never matched anything compares equal to itself for any input. It is invisible to a probe (every plant genuinely discriminated correct from broken) and to a review of the checks (each one is real). What finds it is asking where the plant list came from, and deriving a second list from what the *downstream consumer* reads rather than from what the instrument extracts; what bounds it is reporting per-dimension coverage, so an untested dimension reads as untested rather than as clean.

The enumerated causes are all properties of a *test*, of the runner reporting on tests, or of the probe used to validate one, and the count above should be read as scoped to those — not as the whole of guard vacuity. Logic **in production** goes vacuous by mechanisms none of them describes, and there are at least three, told apart by what the emptied logic does instead of what it should.

The first **permits**: a runtime conditional whose predicate reads state an earlier step in the same request has already overwritten, so no input can satisfy it and the branch it guards runs every time. The second **scrambles**: an ordering rule — a comparator, a cap, a top-N, a deduplication key — keyed on a field no production path ever writes. Every comparison then comes out equal, the sort becomes the identity function, and a documented "keep the most recent" degrades to "keep whatever order the collection happened to be in", while the cap still returns the right *number* of items and any overflow note it prints is still accurate.

Both invert the usual signature. A vacuous test reports green while catching nothing; vacuous production logic silently permits or silently reorders, and either reads from the outside exactly like the feature working. Both are invisible to a mutation probe pointed at the test suite, and invisible to single-file review — in the first case because the conditional and its predicate are each individually correct and only their ordering is wrong, in the second because the comparator is correct and it is the *absence of a writer for its key*, in another module entirely, that empties it. The second is the quieter: the first at least produces side effects someone can go looking for, while the second leaves behind only a selection nobody recorded.

The third also **permits**, but for a reason the first does not cover and a different question finds. Its predicate reads a correct, freshly computed value; what is wrong is the *shape* it tests for. A guard against nothing — an emptiness or falsiness check — is only a valid test for absence when the producer is obliged to produce emptiness. Where the producer instead reports absence as content, the value that means nothing is never the value that *is* nothing, and the branch never runs. The obligation lives outside the type system and usually outside the file: a storage default that makes a column non-empty, a schema default that fills a field, or a prompt instructing a model to say in words that it found nothing. A type checker cannot see it, because every spelling of the report is a valid instance of the declared type, and the guard reads as correct in isolation — it is only wrong once the producing contract is in view. This one is the most durable of the three, because a comment above such a guard naming the exact risk it fails to prevent reads to every later reviewer as evidence the risk was handled.

What finds the first is asking whether an input exists, at that point in the request, that would make the condition false — and whether deleting the guard entirely would change any observable behavior. What finds the second is a different question, and not one about the logic at all: does any production path write the field this rule reads, or is every value it compares the fallback? What finds the third is going to the producer and reading what it emits for the absent case — the default, the schema, or the prompt — rather than reasoning about the guard, and then checking whether any recorded sample of that producer's real output is already in the repository saying otherwise. Where the producer is a model, the recorded samples are the evidence: pinning the exact wording a prompt asks for is necessary but not sufficient, because a model paraphrases what it was asked to write, so the guard must accept the family of phrasings and be paired with a negative case proving it does not refuse genuine content.

A twelfth cause belongs to the test family but is the only member whose *detectability* is governed from outside it — by a **production component's declared failure posture consuming the suite's error channel**. Where a component is deliberately built to *fail open* — to keep, mark, degrade, or return a neutral value when its dependency does not answer — an unreachable dependency and a clean verdict become the same observable. A suite that never doubled that dependency then exercises the component's degraded path on every run while asserting the outcomes of its healthy one, and stays green for a reason no assertion states. The usual alarm for a missing double is a red test or a hang; this family removes that alarm by construction, which inverts the normal intuition: **the more carefully a component is designed to degrade gracefully, the more silently its absence passes.** The gap itself is an ordinary missing double, which is why it stays inside the test family; what is novel is that reading the suite cannot reveal it, because a suite that legitimately does not mock a module looks identical. It is invisible to a **Mutation probe** aimed at the component, because the mutation is absorbed by the same fail-open branch the suite was already taking, and it is invisible to the diff-first sweep, which asks whether the new line has a test at all and is answered truthfully with yes — by the component's own unit suite, while a different suite runs it inert. What finds it is asking, for each newly added component, what its existing callers' tests would assert if its dependency were removed entirely — and treating "the same thing" as the finding. What prevents it is asserting on the *degradation record* the component already writes: a fail-open component that records why it opened turns a silent absence into a value a test can pin, which is the same rule as preferring an explicit flag over an inferred absence.

A thirteenth cause inverts the shape the other twelve share. Each of those is a way a check fails to bind to the thing it names; this one binds completely and names the wrong thing. When an artifact is judged by more than one authority — one of them outside this project, validating earlier and to a stricter standard — a check that reproduces our authority faithfully can certify something the other refuses outright. Nothing about it is hollow: delete what it guards and it reddens. Its fidelity to the authority it models is precisely what conceals the one it does not, so the closer such a check comes to reproducing our half of a contract, the more completely it can miss the half we do not own.

A fourteenth cause shares the thirteenth's shape — it binds completely — and differs in *where its expected value came from*. An expectation transcribed from a run of the code, rather than derived from a requirement, describes the behaviour it found and calls it correct. Such a check is not hollow at all; it is maximally binding, and repairing the defect it encodes turns it **red**, so every technique that ends by asking whether something reddened endorses it. It is the only cause whose signature inverts from inside the family: the others report green while catching nothing, and this one reports green while catching the wrong thing. What finds it is asking where the expected value came from — a requirement, or a run of the code — and reading a test name as a claim about the user rather than about the code, since "clean state", "resets" or "starts fresh" asserted after a failure all assert that the user loses their work, and belong checked against what the product told the user would happen.

The tautology cause has a form that reading genuinely cannot reach. Where both sides are the same named value, sameness is visible on the line; where one value is *derived* from another, the two sides can be different operations that undo each other, and the assertion still collapses to a constant with nothing on the line to show it. Round-tripping a derivation against its own inverse proves the pair is self-consistent, which it is whether or not either half is correct — so for a derived value, assert that the derivation *responds* to its input, and assert the external constraint the derivation was meant to satisfy against a separately named bound. A guard of this shape is also the one most likely to carry a docstring claiming the protections it lacks, because its author reasoned about the intent rather than the algebra.

A fifteenth cause sits between the thirteenth and the fourteenth and is caught by neither. Like the thirteenth, the artifact crosses into something this project does not own; unlike it, the outside party does not refuse the artifact — it accepts it, charges for it, and answers with nothing, so there is no refusal for a check aimed at authority to go looking for. Like the fourteenth, the expected value was transcribed from the code rather than derived from a requirement, and repairing the defect turns the check red; unlike it, the assertion is an ordinary computed payload rather than a claim about what a screen shows after a failure. What is peculiar to this one is *readership*: the value under assertion is the request handed to a **double**, and a double is not an authority. It agrees with whatever was written, so the check can only report that the code and its author are consistent with each other. Doubling the boundary is right — nobody wants a test suite spending money — but the cost is that the input channel loses its only independent reader. What finds it is asking who else ever reads this value, and treating "the mock I read it back from" as the finding. Two repairs: name the confusion, by pairing the positive assertion with one that denies the plausible-but-wrong alternative — a **Sibling endpoint**'s field, an older version's parameter — since only the negative could have failed on the day the mistake was made; and keep any helper that *builds* the value under test real rather than stubbed, since stubbing it turns the assertion into a test of the stub.

A **Mutation probe** catches the first three, because each has a test to revert and watch. The fourth splits: where a test exists but is unfalsifiable the probe catches it, and where the double leaves a path unreachable no test was ever written, so only the inverse sweep — start from the change's defensive lines, ask which test names each one — finds it. The fifth is that sweep's alone. The sixth, seventh and eighth are the probe's, but only when the mutation is aimed at the specific branch, derived value, or code path the check names rather than at the mechanism as a whole. The ninth defeats the probe outright, because the probe reads the runner's output to decide whether a mutation was caught. The tenth evades both, because the guard is sound when written and the edit that empties it lands in a different file — the sweep never opens the check, and a probe run before the rename correctly reports it healthy; what finds it is grepping the *old* spelling across the test tree at the moment of the rename, and treating a surviving hit inside a negative or index-based assertion as a live silent failure. The eleventh defeats the probe in a way none of the others do — not by removing the evidence or by arriving late, but by being *upstream* of it: the probe faithfully reports that every plant was caught, and the plants were the wrong population. A probe cannot audit its own sampling frame, so the check has to come from outside it.

### Seam
A named point in the generation pipeline where produced text passes through on its way to being stored — and, more importantly, the unit at which permission to *edit* that text is granted. Seams are distinguished by the audience of what flows through them: written prose for a reader, spoken script for a listener, slide or caption text with its own length ceilings.

A seam carries three things that travel together and are easy to conflate: which quality rules apply there (a rule about title case cannot reach a narration script), which of those rules are licensed to *change* text rather than merely record it, and how much wall-clock a stage may spend there. The licence is per seam and stated as data, so a rule can be registered everywhere, fire everywhere, and still be permitted to act in exactly one place.

### Anti-slop filter
The always-on pass that scans generated text at every **Seam** against the catalogue of writing-quality patterns. It has **two named configurations**, and which one a piece gets is decided by a platform switch reading the piece's workspace.

Under the **shipped** configuration it is **Detect-only**: it records every instance it finds and changes no character anywhere. Under the **live** configuration (ENG-447) it *edits* — every catalogue pattern acts, and only the four lens measuring rules stay detect-only, because those are repaired by the **Enforcement loop** instead and routing them here as well would reopen a span-rewriter path that cannot contain a paragraph-length violation at all.

The two configurations exist side by side rather than one replacing the other, and that is deliberate. Two test files pin the shipped literal by name, and one of them frames that pin as the boundary of its own validity argument — "the claim check's calibration survives because the filter moves no text". Editing the shipped literal would not have moved that argument; it would have made it quietly false while every assertion still passed.

The switch is a conjunction and **both halves fail closed**: an enabling flag *and* a list naming the workspace, with the wildcard honoured only as the sole entry. Unset means the shipped configuration everywhere, which is byte-for-byte the behaviour that preceded it. The polarity is the opposite of the claim check's for a stated reason: a switch guarding a *refusal* must default on, because its absence removes a protection; a switch guarding an *edit to a client's prose* must default off, because its absence removes only a change.

It is the sibling of the **Enforcement loop** and the two are routinely confused. The filter is broad — every rule, every seam. The loop is narrow — one seam, and a licence the same switch widens from four measuring rules to twenty. A rule being listed in the filter's detect-only set does not mean it never edits; it means it never edits *through the filter*, which is a claim about one route rather than about the rule.

### Enforcement loop
The whole-piece repair cycle that holds a generated article to its client's stated writing limits: it scans for violations, annotates each one with its measured value and the limit it breached, asks a model for a single constrained rewrite of the entire piece, then re-scans — repeating a bounded number of times before deciding what ships.

It runs *beside* the anti-slop filter rather than inside it, and that distinction is the one most often got wrong: the filter observes every rule at every seam and edits nothing, while the loop edits — at exactly one seam, under a per-seam licence and a pair of switches that both fail closed. Its repairs are only as sound as the **segmentation** beneath them: the loop does not perceive sentences, it counts the units a shared splitter reports, and a boundary that splitter misses merges compliant units into one apparent violation the loop will then spend a rewrite fixing. That a passive detector reports the same count is not corroboration — both read the same walk, so their agreement is structural rather than evidential. A count is confirmed by re-measuring the stored text under a *different* segmentation, never by a second consumer agreeing with the first. Every candidate rewrite must clear **Furniture parity** against the original before it may be used at all, so a piece is only ever replaced by text whose structural furniture survived. That guarantee is deliberately *not* uniform in strength across dimensions — see the entry. When no candidate clears the gate, the writer's original ships unchanged; a failed repair costs an unrepaired piece, never a damaged one.

### Furniture parity
The deterministic *structural* comparison a repaired piece must survive: its figures, quoted material, source attributions, links, citation markers, headings and list structure must come through the rewrite intact. It compares candidate against original directly, with no model in the loop, so its verdict is reproducible and cheap.

It is **not** the whole acceptance check, and the codebase's other name for that check — the *fidelity gate* — is the broader thing: parity is one of three belts, alongside a word-shrink guard (a candidate that lost a large fraction of the piece is a deletion wearing a fix) and a requirement that the closing block survive byte-identical (see **Closing carve-out**). A candidate can hold furniture parity and still be refused by either of the other two.

Its guarantees are **not uniform in strength**, and reading them as uniform is the recurring mistake. Some dimensions are pinned by *position* (an ordered figure sequence, because a re-paired figure and a moved one are indistinguishable to a set comparison), some as a *multiset* (a source label may move within the piece but may not change or vanish), and some only by *presence* (a name a sanctioned repair is free to relocate must merely still exist somewhere). The strength is chosen per dimension by asking what the legitimate repair preserves: a rule keyed on something a sanctioned edit perturbs will refuse the very repair the system exists to make, while a rule keyed on what that edit leaves untouched still catches damage.

The property that makes *narrowing* it dangerous: a token the gate stops comparing is compared by **nothing**. There is no general entity backstop — a signal that reads entities exists but deliberately does not gate, because it fires on ordinary sentence splitting. So relaxing one dimension deletes detection outright unless some other dimension is shown to cover the same ground, and demoting a dimension to a weaker guarantee is the safe move where dropping it is not.

### Detect-only
A mode in which a quality rule reports what it finds and changes nothing. It is the shipped state for every rule *inside the automatic writing filter*, and the reason is evidentiary rather than cautious: the false-positive control those rules were scored against turned out to contain the platform's own output, and a contaminated control is worse than none — it reads the tells a rule was built to catch as ordinary human register, and so scores the rules that work as the ones that fire too often.

The mode is no longer the whole story for the four *measuring* rules. They still sit in the filter's detect-only list — that list controls routing into the span-rewriter, whose path they must never take — but at exactly one seam, the writer text seam, they act through a separate mechanism: the enforcement annotation loop, which annotates the whole piece with each violation's rule, measured value and numeric limit, requests a constrained rewrite, re-scans, and allows a bounded number of passes. So "detect-only" now names the filter's contract everywhere and the whole system's contract on every seam *except* the writer text seam — a distinction the per-seam editable map states as data.

What the loop then *does* with a rewrite changed again. It used to be all-or-nothing: a candidate replaced the piece only if it re-scanned completely clean, and anything short of that shipped the writer's original untouched. Now it ships the **best** candidate that both holds furniture parity and strictly reduces the repairable violation count — so a piece can be improved without being made perfect, and the record distinguishes *fully compliant* from *better than it was*. The safety property is unchanged, because every shipped candidate cleared the same parity gate the old rule required; only the bar for *using* one moved. That move is what made the **Closing carve-out** load-bearing.

Detect-only is therefore a claim about **what a rule was calibrated against**, not about anyone's confidence in it. That distinction decides which rules can leave the mode. A rule that *classifies* — judging whether prose reads as machine-written — inherits its corpus's false-positive rate and cannot leave until the corpus is sound. A rule that *measures* — counting words in a sentence against a limit the client stated — has no corpus behind it and so no rate to inherit, which makes it a candidate.

**That precondition was overruled, deliberately and on the record (ENG-447).** The classifying rules now edit — under a second, switched configuration — with no human-reference corpus behind them, because the corpus never arrived and the output kept sounding machine-written while everyone waited for it. What was traded away is named rather than argued away: without the control, nobody can say what share of these rules' flags are ordinary human register. The mitigation is that a client who notices can be exempted in one action, and that the loop's fidelity gates still refuse any rewrite that moves a figure, a name or a quotation. So detect-only remains the *shipped* configuration's contract and the honest description of what has been calibrated; it is no longer a description of what production does. Which of the two a piece got is recorded on the piece, as the configuration's name.

Being a candidate is not sufficient, and the gap between the two is where the mode is most often left wrongly. A rule can be registered, exempted from the mode, and still incapable of acting: a later stage may never accept the shape of what it emits, its behaviour may be gated on a default that is off, or nothing in production may supply the values it needs. All three are silent — output simply never changes, which is indistinguishable from a rule that found nothing to fix. Leaving detect-only therefore requires showing, rule by rule, that each one can act under the configuration production actually uses rather than the one a test supplies; an exemption that enables inert rules is the failure it was written to prevent, and costs paid model calls on whichever rule does route. The honest intermediate state is to stay in the mode with a written list of what leaving it must close.

### Closing carve-out
The trailing block of a written piece — the engagement prompt and the sign-off — where the writing rules stand down. It exists because the masthead's own voice *licenses* in the close what the rules forbid in the body, most plainly a rhetorical question; repairing it would strip furniture the lens mandates.

The two rule families stand down differently, and the difference matters when reasoning about counts: **length** violations in that block are still recorded, and merely withheld from the rewriter; **question and exclamation** violations there are never flagged at all, because the paragraphs are excluded before the scan constructs a flag. So a count that includes "everything recorded" still cannot see the second kind.

Its load-bearing property is that the region is defined **by position, not by identity** — it is wherever the piece's trailing paragraphs happen to be, so it moves when the paragraph structure moves. That is harmless while acceptance is all-or-nothing, because no amount of shifting the boundary makes a piece fully clean. It stops being harmless the moment acceptance becomes comparative: a candidate that merely joins the closing paragraphs slides body prose *into* the carve-out, its violations stop being counted, and the before/after comparison reports an improvement on text that was never repaired. Both sides of any such comparison must therefore be measured over the same region, which is enforced by requiring the closing block to survive a rewrite byte-identical.

### Phantom violation
A violation an instrument records that no prose actually commits — the measured unit was wrong, so a compliant span was counted as breaching. It is distinct from a rule that is too strict: the rule and its limit are both right, and the thing being measured was mis-formed before the rule ever saw it.

The reason it needs its own word is that a phantom is invisible in every direction a reader normally looks. It carries a plausible measured value and a real span of the client's text, so nothing about the record announces it. A second detector agreeing does not disconfirm it when both read the same segmentation. And it is not symmetrical with a missed violation: a phantom handed to the **Enforcement loop** becomes a paid rewrite of prose that was already compliant, whereas a miss merely leaves a piece unrepaired. Phantoms are found only by re-measuring the stored text under a different segmentation, and their rate is a property of the primitive, not of the writer.

### Double fidelity
How much of the real dependency's behavior a test double reproduces — specifically, whether it can enter the states the code under test branches on. A double is unfaithful not when it is simple, but when some outcome the production code handles is unreachable through it; the test for that outcome is then written against an argument rather than a behavior, and passes for a reason unrelated to the code.

Three shapes recur. A double whose reads hand back the objects its writes later mutate has no notion of a stale read, so any check-then-act race it is pointed at silently becomes a no-op. A double whose operations can only succeed leaves every error-handling path with no reachable caller. A stub that accepts a callback and never fires it makes everything downstream of that callback unreachable from any test in the file.

None of the three is visible in the assertions. The first two are caught by a **Mutation probe** — a test that stays green under the mutation it was written to catch is reporting on the double, not on the code. The third usually is not, because it leaves no test to revert; it surfaces instead by asking, of each new callback, which test fires it. A failure the double simulates must also be a true no-op, or the assertions that read state afterwards pass for the wrong reason.

### Mutation probe
*Avoid:* red-then-green; also negative control, which here names the separate **Live control** check

The house check that a guard is not vacuous: change exactly one thing in the source that removes the guard, run the tests that should cover it, confirm the *predicted* test goes red, then restore and re-confirm green. It is a targeted manual check scoped to the change under review, not a mutation-testing framework or a codebase-wide sweep.

The bar is isolation, not redness — and redness, however isolated, is evidence that a test binds, never that it binds to a requirement: a probe endorses an expectation transcribed from the code exactly as warmly as one derived from a spec. A probe that removes a whole mechanism and reddens several tests at once proves only that those tests touch it — one mutation per behavior is what proves each test holds a distinct one. Redness also has to be the *right kind*: a mutation that stops the file compiling reddens the predicted check without ever running it, satisfying the protocol's letter while proving nothing, so a probe reads the count of checks that executed and not merely the pass/fail line. Because the probe starts from a test and asks whether it binds, it structurally cannot see a guard that has **no** test; that gap needs the inverse sweep, which starts from the change's defensive lines and asks which test names each one.

It has a second structural blind spot, in the other direction: the probe validates the guards it is pointed at, never the *population it plants from*. Where the mutations are drawn from the same understanding that wrote the thing under test, a clean sweep is a property of that sampling frame rather than of the subject — so for an instrument whose output licenses a decision, the plant list has to be derived independently, from what consumes the output rather than from what produces it (see **Vacuous guard**).

A third blind spot sits one level below both: the probe validates the guard against the *fixture it is handed*, never whether that fixture is a state the system can reach. Where a test hand-writes a value that some production step is responsible for deriving, the row it describes may be one no run could produce — and the probe then reports, correctly, that the guard is load-bearing on that row, while the guard stays wrong about every row that actually occurs. This is the one failure the discipline cannot detect from inside itself: the mutation dies exactly as predicted. Deriving each fixture value by calling the thing that owns it is what closes it, and it costs nothing to do by default.

A fourth blind spot is not about the fixture or the population but about the *subject's own failure posture*. Where the guard fails open, removing it mutates nothing an assertion can see: the suite was already taking the degraded path, so the probe reports no test to redden and reads that as an absent guard rather than an inert one. This is the fail-open family under **Vacuous guard**, and it is the case where a green probe and a green suite agree for the same wrong reason.

For a guard over a derived value the probe is not merely the cheapest check but the only practical one, since the tautology there is algebraic rather than visible (see **Vacuous guard**). Mutate each input the guard's own description claims it protects, one at a time: a guard that survives all of them is measuring something else, and the survivor set names what it actually measures.

The probe has four failure modes of its own. The first two report a survivor that is not one. A mutation whose pattern does not match leaves the source untouched, so the suite runs against clean code and stays green — the probe scores that as a surviving mutation and indicts a guard that is fine. And a probe that reads the run's output for a *failure* signal cannot tell a clean pass from a run that never produced output at all, which is the ninth vacuity cause defeating the instrument sent to detect it.

The other two are worse, because they report a *verdict* rather than a survivor, and the verdict is about something other than what the probe names. A probe restores between mutations, and a restore taken from version control rather than from a copy made moments earlier is indifferent to whether the code under review was committed — so restoring uncommitted work reverts the very change being measured, and every mutation after the first is scored against a tree that no longer contains it. Each of those readings is individually correct and collectively meaningless; the pattern matched, the run reported checks, and the answer is still about the wrong code. The same hazard arrives from outside when a second process — another agent, a watcher, a background suite — mutates the same working tree, since a tree is shared mutable state and neither reader can then say which experiment it observed. That exposure is not bounded by the probe's own run, either: a mutation sitting on disk when another actor stages the whole tree is captured by that actor's commit, where it outlives the probe entirely and arrives under an unrelated intent — and because a probe targets code whose coverage is in doubt, the mutation least likely to redden a test is the one most likely to survive that way. And a probe that concludes from a runner's *exit status* rather than from which test failed cannot tell the predicted test from a sibling failing for its own reasons: the suite reddens either way, so a genuinely vacuous guard is recorded as caught, labelled with a name the probe was told rather than one it observed. This is the isolation bar again, enforced at the level of the verdict rather than the mutation.

So a probe asserts four things before it believes its own verdict: that the source actually changed, that the run actually reported checks, that the tree it measured is the one under review, and that the test which failed is the test it predicted. Coverage established this way is evidence of non-vacuity, never of completeness — the survivors that remain are worth writing down rather than leaving for a future reader to rediscover as a clean bill of health.

### Live control
The check that a fix's *premise* still holds: re-send the original failing input to the real external dependency, unmodified, and confirm it still fails — before treating a passing run of the fixed path as evidence. Distinct from a **Mutation probe**, which changes your own source to prove one of your own tests binds; this changes nothing and establishes that the outside world still behaves the way the fix assumes.

It exists because a passing fixed run is equally consistent with three stories — the fix works, the dependency quietly changed, or the failure was never reproducible — and only the control separates them. The strongest form replays an input the system itself recorded from a real failure rather than one reconstructed by hand, so what is tested is the failure rather than someone's reading of it; that depends on the failing request having been persisted, which is worth ensuring before it is needed. Where the dependency's refusal carries a message, that message is the better statement of its contract than its published documentation, because it is emitted by the code that enforces the rule — it has more than once proved the documentation's scope too narrow. The run is a real action against a third party, with real cost and real side effects, so it is reserved for behaviour that cannot be established any other way and never used where the call would charge a customer or mutate something irreversible.

### Diff-first sweep
*Avoid:* inverse sweep

The counterpart to a **Mutation probe**, run in the opposite direction: enumerate the defensive lines a change adds, and for each one ask which test names it — delete the line, run its file, and confirm something reddens. The candidates are the lines whose whole purpose is that they usually do nothing.

The two checks are not interchangeable and neither subsumes the other. A probe starts from a test and asks whether it binds, so it cannot see a guard that has no test at all; the sweep starts from the guard and so is the only one that fires when coverage is missing entirely. It stays scoped to the change under review — sweeping code the change did not touch is a mutation-testing campaign, a different and far more expensive activity — and it is worth skipping only when a change's tests assert its new output directly, because there the assertion and the behavior are the same thing.

Both checks are aimed at test suites, which bounds what either can find: a guard that is a **runtime conditional in production** rather than a test may be vacuous with no test to sweep toward and no assertion to mutate (see **Vacuous guard**). Both are also bounded in *time*, and that bound is easy to miss because each check is correct when it runs: a check that binds today can be emptied tomorrow by an edit in another file, at which point the probe has long since certified it and the sweep is reading a diff the check does not appear in (see **Vacuous guard** for what does find it). A third bound is subtler still, because the sweep does not merely miss it but is *satisfied* by it: where the added line is a component that **fails open**, "which test names this line?" is answered truthfully by the component's own unit suite, while a different, older suite runs that component inert on every execution. The sweep asks whether coverage exists, not whether the suites already exercising the path can still observe the component — and for a fail-open component those are different questions (see **Vacuous guard**).

### Structural marker
A pattern matched against the *text* of a discovered set of files to assert every member carries some rule — the standing cheap check that a newly added surface has not silently skipped a convention.

A marker's characteristic failure is matching something other than the rule: an identifier survives in an import or a comment long after the call it named is gone, and a proximity match is satisfied by an unrelated occurrence that happens to fall inside its window. What makes a marker discriminate is binding it to its own use — matching the construct that *consumes* the rule's result, not merely the name that invokes it. Even bound, a marker is a **discovery backstop and never the proof**: its job is to fail loudly when a new surface appears without the rule, while a behavioural suite that drives each surface is what proves the rule holds. The pair needs a completeness assertion tying the discovered set to the set the behavioural suite actually drives, or a new surface satisfies the cheap text match alone and nothing notices.

### Review round
One numbered pass of adversarial review, where every round after the first takes **the previous round's fix diff** as its subject rather than the original change. Rounds exist because a fix written under review pressure is the least-reviewed code on a branch: it is framed by the finding rather than by the system, it is labelled as a review fix and so reads as already vetted, and it lands after the careful reading of the change is over.

A round is therefore not "another look at the whole change", and a defect found *inside* the previous round's fix is the expected yield rather than a surprise — a fix can re-open the very bug it closed through a fallback it added, widen a module's import surface until an unrelated suite collects nothing, replace a safety assertion instead of adding one beside it, or land at one site and leave its **Structural twin** untouched. Rounds continue while a round finds a severe defect in the previous round's changes and stop once a round comes back clean with the gates green; lesser findings in that final round are still worth fixing but do not by themselves buy another round. Stopping when the *finding list* empties is the mistake it is easiest to make — the list empties when attention moves on, not when the branch becomes clean. The stopping rule also assumes a gate the rounds sit behind; where a change has already merged, merging is evidence that nobody ran another round rather than that the last one was clean.

### Structural twin
A second site where a fixed defect's invariant must also hold — the sibling entry point, another caller of a shared helper, the other branch of a fork, the paired key — which a fix framed as an edit at one location leaves untouched.

Twins exist because a fix is naturally expressed as a change at a *place* while the defect is a violated *invariant*, and an invariant has as many sites as the system has entry points. They are likeliest when the fixed function is one of a named pair (single-item and multi-item, read and write, one and many); when the fix is a **placement** change rather than a value change, since placement does not propagate the way a changed constant does; when the invariant is carried by a module comment rather than by a type; and when the fix's test asserts a property nobody had asserted before, which is then unproven everywhere except where it was just proved.

A twin is not caught by reading more carefully, because attention follows the name already in hand — an independent reviewer given the same brief may name the fixed function repeatedly and its sibling not at all. Finding one is a *step*: enumerate the file's exported surface, the helper's other callers, the fork's other branch, and any hand-rolled loop that reconstructs per iteration what the helper shares. The suite is worse than no help here, because the fix's own regression test passes on the fixed path while the twin has no test at all, so a partially-fixed system reads as safer than it did before the fix. Where a subsystem carries a registry of its instances, iterating that registry in the test closes the *class* and is what a fix should leave behind, rather than a second single-site assertion.

### Producer trace
The walk from a state back to the code paths that *write* it — the evidence any claim about how a state arises requires, and the one thing no amount of testing over readers can supply.

Three questions about a state look alike and take three different kinds of evidence, and substituting one for another is the whole failure. *Does the reader classify this state correctly?* is answered by tests. *Which paths can produce it?* is answered only by enumerating the writers of the fields the reader keys on — excluding test files, because a fixture that sets a field is not a writer — and tracing each to something a person can actually do. *Has it happened, and to whom?* is answered only by querying the live data. A test suite that is green, thorough and mutation-clean carries zero information about the second and third, so a reproduction instruction, a frequency estimate, or a runbook drawn from it rests on nothing. The trap is a state whose *name* describes an event: the obvious event of that name is then assumed to produce it, which is an assumption the write sites will usually contradict.

### Blind channel
A verification path that structurally cannot reach the state it is being used to test, so its negative result describes the channel rather than the system under test. The mirror of a **Vacuous guard**: that one reports a safety it never checked, this one reports a defect that does not exist.

A blind channel is dangerous in proportion to how ordinary its answer looks. The channel does not announce that it was unable to ask the question — it returns the same shape of negative it would return if the system were genuinely broken, and any corroborating signals it exposes are usually downstream of that one result, so their unanimity carries no information. Because the answer arrives in the vocabulary of the system rather than of the channel, it recruits whatever hypothesis the reader brought with them, and each hypothesis can be disproved in turn without the channel itself ever coming under suspicion. The tell is a negative that survives every change to the thing supposedly at fault. The remedy is a cross-channel control: re-ask the same question through a path with different constraints — a different transport, privilege level, or execution environment — and treat agreement between two unlike channels, not confidence within one, as the evidence. Where one channel is known to sit behind a precondition the other does not (an interactive session, an authenticated caller, a real rendering surface), that asymmetry is what makes the pair informative, and identifying it is cheaper than disproving hypotheses one at a time.

### Measurement harness
A purpose-built replica of a production path, run to produce a number about that path rather than to assert a property of it. Its defining hazard is the opposite of a **Vacuous guard**'s: it reports a plausible figure rather than nothing, so nothing about the output announces that the instrument was wrong.

Fidelity to production is the goal for the path under measurement and a liability everywhere around it — a harness faithful enough to be trustworthy is faithful enough to inherit the very defect it was built to detect, and that inherited defect is invisible because it degrades the number instead of crashing the run. Two rules follow. Audit the instrument for the bug class it exists to find, before reading its output; and consume the production helper rather than copying the production logic, because a copied decision is correct on the day it is written and then survives the fix. When reporting, two separations are owed, and satisfying one does not satisfy the other. Separate the delta from the absolute: a defect shared equally by both conditions cancels in the difference and does not cancel in the level, so a differential claim can survive an instrument fault that makes the absolute rate unusable as a ceiling. Then separate the delta *by kind*, because a change to the measured unit re-describes findings that already existed as well as producing new ones, and a count that pools the two answers no question anyone asked. Where findings carry positions, overlap against the prior set is the mechanical discriminator; where they do not, the harness owes some other way to tell a re-description from a discovery, or its delta cannot gate anything.

### Decline record
The row a check writes when it deliberately does **not** act, naming which condition sent it away. Without one, a correct skip and a call site that was never wired produce the same observable — nothing — and the two are indistinguishable at exactly the moment someone is verifying a rollout.

Whoever owns the decision owns the record, so the decline is written at the layer that declined rather than by its caller, and each distinct reason gets its own label rather than collapsing into a single "skipped": an operator reading the record needs to know whether the workspace opted out, the content was the wrong shape, or the configuration failed to load, because those call for three different actions. The invariant must also be scoped honestly to the population it covers — a claim that every run leaves a record is false the moment some modality still returns before reaching the check, and an over-stated invariant is worse than none, since it converts a genuine gap into evidence of health.

### Unrun guard
A guard that would have bound, and never executed, because the verification that certified a change selected a narrower set of tests than the change could reach. It completes a trio: a **Vacuous guard** runs and proves nothing, a **Blind channel** cannot reach the state it is asked about, and this one is simply never asked — and all three are read as a pass.

It is produced by choosing tests from the files a change *touches*, which is sound only while coupling travels through imports. Where a change adds an entry to a shared registry that some other module renders from, the affected assertion shares no file, no import path and no identifier with the diff, so no "files I touched" selection can name it, and reading the diff more carefully does not help. The characteristic setting is a branch carrying more than one unit of work: each unit's selection is a *different* subset, the assertion one unit owns and another unit's data change breaks falls in neither, and both units report green truthfully. That truthfulness is the whole hazard — a passing count over a selection reads as a claim about the suite while being a claim about a subset, which is the same false-breadth error as a scoped grep offered as a clean audit. Only an unfiltered run over the combined tip closes it; a scoped result is evidence about its scope and never about the branch. Type checking and a production build are not substitutes, because neither executes an assertion, and cardinality is not a property the type system holds.

## Durable agent runtime

### Step boundary
The serialisation edge a durable turn crosses each time it suspends and resumes. Everything reachable from a step's arguments is written to storage so the run can continue in a different process, so those arguments must be plain data — objects, arrays, primitives, and a small set of standard value types. A function has no such representation and cannot cross.

Two things soften the rule, and mistaking either for "functions are fine here" is the trap. Some values are never forwarded across at all — they are consumed by the orchestrating loop rather than passed into a step — so what they contain is irrelevant. Others cross carrying an explicit serialisation protocol: a paired reduce-to-data and rebuild-from-data declaration that the runtime honours, which is how a live client object legitimately survives. A value is therefore unsafe only when it is *both* forwarded into a step *and* declares no such protocol.

The boundary is easy to miss because nothing local announces it: it is invisible to the type system, and a suite that substitutes the runtime never exercises it. A value that cannot cross also fails invisibly — the step never starts, the turn retries the identical payload on a lengthening backoff, and no trace of the attempt reaches the database, so the failure presents as a turn that is merely slow.

### Bundle boundary
The build-time edge between the code compiled into the durable runtime — which has no Node.js built-ins available, nor any package depending on them — and the code that runtime reaches only while executing.

Not to be confused with the **Step boundary**, despite both dividing the same runtime: that one governs what may *cross* at execution time when a turn suspends, this one governs what may be *compiled in* at all. The unit the compiler follows is the module-level import edge, not the symbol, so importing a single constant admits everything its module imports, transitively — a value's own purity buys nothing if its home is impure. A static import crosses the boundary; a dynamic one does not, which makes dynamic import the sanctioned way for the durable runtime to reach privileged work rather than a stylistic preference. The consequence for where code lives: a value shared across the boundary belongs in a module importable from the *most constrained* side, with the privileged half given its own file — placing it where it logically belongs instead is what drags the impure graph across.

A violation is invisible to every local signal except one. The import is legal to the type system, which has no notion of compilation targets, and it is legal to a test suite, which runs where those modules resolve normally — so type checking and a full green suite both pass on a tree that cannot be built. Only a production build reproduces it, and it does so as a hard failure naming the offending package rather than the edge that admitted it, leaving the chain to be traced by hand.

### Turn stream
The ordered, replayable record of what a turn emitted for an operator to watch, distinct from the durable record of what the turn actually did. A turn outliving a single request is ordinary rather than exceptional, so the panel watching it reattaches and resumes from a position in the stream instead of holding one connection open for the turn's whole life.

Not to be confused with the **Step boundary**, despite both speaking of steps: that one is where a durable turn *suspends*, this one has seams where a rendered *part* is guaranteed closed. Three properties make the stream easy to misread. It is a flat sequence addressed by position, while the protocol layered on it groups those positions into parts that must be opened before they can be extended or closed — so a resume position chosen by offset alone can land inside an open part, and pieces referencing an opening the resumed window never carried are discarded rather than repaired. Its closing element carries a reason it ended, and the *absence* of one is how a watcher tells "this finished" from "this was cut off" — an omitted reason reads as a severed connection, so a stream that closes cleanly without one makes every healthy turn look interrupted. And a resumed stream re-announces its own opening, which a watcher already inside that structure reads as a second one, duplicating whatever the first still holds.

Above all it is *evidence, not truth*. What an operator concludes about a turn comes from the stream; whether the work happened is recorded durably elsewhere. The two can disagree, and when they do the durable record is authoritative — which is why reloading a page, an act that reads the record instead of the stream, can make a reported failure vanish.

### Tool wire contract
The serialized form of an agent tool's input schema — derived once from the tool's declaration and shipped, alongside every other tool's, as a single payload on each model request.

Two validators judge it, at different moments and to different standards, and a schema can satisfy one while the other refuses it outright. The model provider validates the request as it is sent and is the stricter of the two, constraining which schema constructs may appear at which position. The runtime's own validator judges the model's *arguments* on the far side of the **Step boundary**, and is more permissive about schema shape. Because the tool set travels as one payload, validity is not a per-tool property: a single unacceptable schema fails every tool call in the application, not only its own tool's.

Not everything written on the declaration survives serialization. Only what the serializer emits reaches either validator, so a constraint expressed in a form that is dropped enforces nothing at the point where the model is actually judged — while still reading, at the declaration, as though it does.

This entry is about **inputs** and nothing else. What a tool *returns* is governed by the **Tool result contract**, which no provider ever sees; the two are routinely conflated, and a change to one carries none of the other's risks.

### Tool result contract
The declared shape of what an agent tool returns, enforced by a chain of independent validating layers standing between the tool and the model. Distinct from the **Tool wire contract**, which governs a tool's inputs and is the only half that leaves the system.

The layers do not all behave alike, and the differences are the whole subject. A projecting layer deletes what it was not told about; the strictest layer refuses the result outright instead; and for some tools the first layer is deliberately passthrough, keeping whatever it is handed. What they share is that a field declared on only some of them is gone before the model reads it, while the prompt that points at that field goes on pointing — the failure the layers are repeatedly annotated for. Removing a field is not the mirror image of adding one. An *optional* declaration is still a declaration, so relaxing a field rather than deleting it does not stop it reaching the model; and dropping a field from the producer while any layer still requires it fails **closed by substitution** — the model receives a refusal marker in place of the entire result, with no exception raised and nothing to catch. Because the chain substitutes rather than throws, a contract mistake has no loud symptom anywhere, and the two edits must land together, contract side never trailing.

The strictest layer is also read long after the turn that produced it: a stored **Effect** result is replayed back through it, and the deployment doing the replaying need not be the one that wrote the row. Narrowing the contract is therefore a compatibility change across a deploy boundary, not only a change to what the model sees.

### Tool activity
What the durable runtime reports back about the tools a turn touched, delivered as each step of that turn ends.

It carries tool **identity** — which tool the model called — but not tool **outcome**. Nothing in the report says whether a call succeeded, failed, or returned anything at all, and a step can name a call it then leaves no further trace of. A feature that needs to know how a tool ended cannot learn it here, and this is invisible in the same way the **Step boundary** is: the declared shape of the report promises fields the runtime does not fill, and a suite that constructs its own steps supplies them by hand and so can never reveal the gap. A record derived from tool activity can tell "this turn called no such tool" apart from "this turn called one and its outcome was unobservable" only if it deliberately spends a field on the difference; reporting the absence as a negative outcome is a claim the runtime does not support. Outcome is not unavailable platform-wide — for a tool that runs as an **Effect** it is recorded durably against the turn — but it is unavailable *here*, and the two sources are not interchangeable: one is in memory as the turn streams, the other is a stored record written by a different mechanism.

A call the runtime refuses before it reaches a tool is not reported here at all: it is removed from the step before the report is built. Its absence is therefore indistinguishable from a turn that asked for nothing, which is why a refused call leaves no trace unless something reads the conversation itself.

### Generation-class tool
An agent tool whose call produces a **Content output** — as distinct from a tool that only researches, reads, or reports state.

The distinction carries weight wherever the system asks whether a turn actually produced something the operator can review, rather than merely talked about producing it. Membership is a closed, enumerated set rather than a naming convention, so a newly added tool that saves a piece is not treated as generation-class until it is entered into that set.

### Effect
A side-effecting step an agent turn performs against the outside world — spending credits, calling a vendor, writing to a third-party surface — recorded in a durable ledger rather than left implicit in the turn. Distinct from an ordinary tool call: a tool that only reads or computes needs no ledger row, while an Effect is exactly the work whose outcome must survive the process that started it.

An Effect advances through a fixed state machine, and the states are not interchangeable with a plain success/failure pair. It is claimed before submission, submitted once the outside world has been told to do something, and only then resolves. Because a durable turn can be retried, an Effect carries a stable identity derived from the operation rather than the attempt, so replaying a step cannot duplicate the spend it represents.

### Indeterminate
The state of an **Effect** that was submitted and whose outcome is unknown — the process died between telling the outside world to act and learning whether it did. It is deliberately not Failed: Failed asserts the work did not happen, whereas Indeterminate asserts only that we cannot say, so it is the one terminal-looking state that may still resolve either way.

The distinction is load-bearing on the money path. Treating an Indeterminate paid Effect as Failed invites a refund for work that may have been delivered and charged; treating it as Succeeded hides a charge for work that never happened. The **Reconciler** therefore escalates an Indeterminate Effect for a human rather than resolving it automatically — detection, not self-healing. A charge in this state is bounded (the Effect's stable identity prevents a retry adding a second one) but not returned.

### Article ID rescue
The server supplying the article identity it recorded during same-turn research in place of a model-supplied article ID that matches no accessible article, or in place of none at all. It never overrides an ID that resolves, so deliberately generating from a different article keeps working; the substitution fires only on a proven miss or on no ID at all. Its scope is the turn: research in an earlier turn leaves nothing recorded, and the not-found error carries recovery guidance instead.

Substituting for a wrong ID and filling an absent one are the same mechanism but are counted apart, because only the first is a defect: after the rescue exists the model is instructed to omit the ID, so the filled case becomes the ordinary path and would otherwise swamp the measurement it was built to take. A failed lookup and an unreadable one are also held apart — the rescue never substitutes on the strength of a query that did not run, since doing so would replace a deliberately chosen article during an outage.

A rescue is never silent. The correction is named in the tool result the model reads, and each firing inside an agent task writes a queryable record — a caller with no task to hang one on logs loudly instead of recording silently — the disclosure exists because an agent that cannot see a correction invents its own explanation for what happened, and the record exists because a failure class that leaves no trace cannot be measured.

## Platform & hosts

### Gated user
The default dashboard persona: a signed-in user confined to the creator-tool routes by a client-side route guard, with any other dashboard path silently replaced back to the AI Videos home. Gating is the resting state — the unlock flag is a dormant legacy setting almost no account carries — so every ordinary user is gated, while the sidebar itself shows the same creator tools to everyone. The guard keeps its own allowlist of permitted routes, separate from the nav's list of links, and a section added to one but not the other renders a link that bounces; the two lists must move together.

### Canonical host
The single public host the app treats as definitive — the apex domain, with the www alias permanent-redirecting to it. Anything that names the app to an outside system must use it: webhook registrations, OAuth callback URLs, published API documentation, and env-derived absolute URLs. Webhook senders do not follow POST redirects, and HTTP clients drop the Authorization header on the cross-host hop, so naming the wrong twin breaks delivery silently.

Auth session cookies are scoped to the exact host that set them, so the www and apex twins are two separate cookie jars — a user moved across hosts mid-flow appears logged out. Browser-facing flows therefore either return the user to the host they started on or send them to the canonical host, never silently across.

## Relationships

- A **Mutation probe** is how a **Vacuous guard** is detected; an **Anti-rot guard** is one guard family with its own characteristic vacuity (it checks provenance, not truth, so both sides of its comparison come from the same source).
- A **Vacuous guard** runs and proves nothing, a **Blind channel** cannot reach the state it is asked about, and an **Unrun guard** is never selected to run — three ways a guard's silence is read as a pass, each defeating a different check. A **Mutation probe** finds the first, a cross-channel control the second, and only an unfiltered suite run over the whole change finds the third, since both the probe and a **Diff-first sweep** stay scoped to the change under review.
- Adding a row to the **Video model registry** obliges two silent companions to move with it — the database's allowed-model constraint and the hand-stated picker assertions — while a third, the picker placement record, is enforced by the type system. Only the enforced one tells you when you forget.
- A **Schema baseline** must reproduce the auto-grant behaviour that governs every **SECURITY DEFINER function**, or tests written against it are theatre.
- A **Tool wire contract** and a **Tool result contract** govern opposite ends of the same tool and share none of each other's hazards: the wire contract leaves the system and can be refused outright by an external validator, taking every tool down with it; the result contract never leaves, and its characteristic failure is silent substitution. Treating a change to one as an instance of the other's failure class sends you to the wrong gate.
- A **Tool result contract** binds across deployments, because a stored **Effect** result is replayed through its strictest layer — so narrowing it is a compatibility decision, and the ledger has to be checked before the narrowing ships.
- An **Effect** cannot reach **Indeterminate** — or any state — if the turn fails at the **Step boundary**, because the boundary is crossed before the first step runs. The ledger's whole vocabulary presumes execution began; a serialisation failure leaves no row to be in any state, which is why an empty ledger is not evidence that nothing was attempted.
- A **SECURITY INVOKER function** runs as the caller and stays RLS-constrained; a **SECURITY DEFINER function** runs as its owner and does not. A read-only staff-status gate relies on the former; the classic staff-gate *bypass* is the latter mistakenly granted to signed-in callers.
- A **Prepared migration** is graduated onto the **Schema baseline** by date; until it is — and unless the whole file is applied by hand, not just its headline statements — production and a baseline rebuild can silently diverge.
- A **Client workspace** is single-owner for writes but visible to and openable by all staff through **Cross-staff visibility**; a **Regulated workspace** is a **Client workspace** with a compliance jurisdiction configured.
- A **Client workspace** surfaces in **Mission Control** only when its **Master Lens** is **Definitive**; otherwise it appears only in the broader Clients CRM.
- The three lenses are one sequence, not three independent artifacts: a **Sample Lens** is derived from the client's own writing, a **Q&A Lens** adds what the onboarding interview surfaced, and a **Master Lens** is synthesized from both. Only the Master Lens is ever promoted to **Definitive**, and only a Definitive Master Lens seeds the **Editorial guideline**.
- Every lens is a series of **Lens versions**. *Current* and **Definitive** are separate statuses on a version, which is why re-generating a promoted lens leaves the Definitive version intact and adds a newer draft alongside it.
- A **Compliance piece** belongs to one **Regulated workspace** and has at most one live **Approved artifact**.
- The **Ruleset** supplies both the **Disclaimer** set and the prohibited phrases the **Advisory check** scans for.
- The **Publish chokepoint** enforces the **Approved artifact**, the current **Ruleset**, **Separation of duties** (transitively, via the approval it requires), and a clean caption.
- The **Audit chain** is per workspace and records every transition of every **Compliance piece** in that workspace.
- The **Checkpoint** is the per-workspace trusted resume point into that workspace's **Audit chain**; the **Publish chokepoint** verifies only the chain past it, and a detected break revokes it.
- A **Story project** owns its **Episodes** and **Reference assets**; an **Episode** owns its **Scenes**; a **Scene** owns its **Shots**.
- A **Shot** draws on the project's **Reference assets** and **Visual style**, and its approved **Keyframe** drives its video render; because reference assets and visual style are project-scoped, they span every **Episode** of a series.
- A **Reel** is produced in one format — a presenter ad, a faceless cut, or a **Paper-explainer** — and every format is finished through a **Handover**.
- A **Paper-explainer** owns one **Cut sheet**; a **Cut sheet** is an ordered, gap-free set of **Cuts**, each carrying exactly one **Tier**.
- A **Run** anchors exactly one **Format spec**; a free-form run additionally carries a **Format intent**, whose **Modality** — not the anchored spec — decides which generation machinery runs (the **Preset anchor** pattern).
- An agent-triggered media generation is made workspace-visible by the **Feed bridge**, which anchors it to a lightweight **Run** whose status mirrors the generation's lifecycle.
- A published piece carries its **Research provenance** across every format, gated at publish; a **Regulated workspace**'s piece must clear both that gate and the **Publish chokepoint**.
- **Source verification** and the **Claim check** are the same **Grounded judge** asked two different questions at two different times: the weak one (does this page substantiate the topic) before the writer runs, the strong one (is every claim and attribution supported) at publish. They share evidence in one direction only — verification produces the **Verified excerpt**, and the claim check judges against nothing else. What the writer reads and what the claim check judges must therefore match on two axes, not one: the same excerpt text per source, and the same **Cited set** of sources.
- **Research provenance** and the **Claim check** answer different questions about the same sources: provenance asks whether the sources are *attached*, the claim check asks whether they *support what was written*. A piece can satisfy one and fail the other.
- A **Fact diff** and the **Claim check** observe the same body at different moments and on different evidence: the diff sees only a transform's input and output, so it can say a figure appeared from nowhere; the claim check sees the **Cited set**'s **Verified excerpt**s, so it can say whether a figure is supported. Clearing the diff is not evidence of grounding, and a transform that preserves every number can still have been ungrounded before it ran.
- A **Mutation probe** and a **Live control** answer opposite halves of "is this evidence?": the probe changes our own source to prove one of our tests would notice a regression, while the control changes nothing and proves the external failure the fix was written for is still reproducible today. A fixed-path run that passes without a control cannot distinguish a working fix from a dependency that quietly stopped refusing.

## Flagged ambiguities

- "Studio" is the current Mission Control generator (the **Studio** entry); "Story Studio" is the retired multi-shot video product kept only as legacy vocabulary. A ticket or learning saying "Studio" alone means the current one.
- "brand voice" named two different things: the **Brand voice** entry here (which voice reads the client's content aloud) and the House Lens's *Brand Voice & Personality* section (prose about how the client writes). Both keep the English name; the narration one is carried on the wire as `narration_voice` so the two never collide in a search.
