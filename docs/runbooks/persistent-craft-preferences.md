# Persisting a client's craft preference — ops runbook (ENG-366)

**When you run this:** a client says something like *"write it simply"*, *"stop using so much
jargon"*, *"keep it beginner-friendly"* — a standing preference about **how** the writing reads,
not about one piece.

**Who runs it:** staff, on a staff-managed workspace with an approved (Definitive) master lens.
Personal workspaces have no lens-editing surface at all, so this procedure does not exist there.

**Time:** ~20 minutes, plus one generation to verify.

---

## Step 0 — Check whether the preference is ALREADY somewhere (do this first)

**ENG-366 exists because this step was skipped.** The ticket was scoped as "a craft preference does
not persist", the reproduction ran, and the preference turned out to be persisted already — in the
client's **editorial guideline**, §15 "Recurring operational rules", reaching the writer on every
single run. The gap was never persistence. It was that the rule reached the writer and the writer
did not follow it, which no amount of writing it down a second time fixes.

Adding a second copy would have been actively harmful: two documents stating one preference drift
the moment anyone edits one of them, and the writer reads both.

So before you write anything, look in all four places a craft preference can already live:

```sql
-- 1. The editorial guideline the writer actually reads (version-pinned per run)
SELECT r.id, r.created_at,
       r.metadata->'generation_context'->'editorialGuideline'->>'versionId' AS guideline_version,
       r.metadata->'generation_context'->'editorialGuideline'->>'markdown'  AS guideline_md
  FROM runs r
 WHERE r.client_workspace_id = '<workspace-id>'
 ORDER BY r.created_at DESC LIMIT 1;

-- 2. The lens document itself
SELECT lv.json_payload->>'master_lens_md'
  FROM lens_versions lv JOIN client_workspaces w ON w.lens_id = lv.lens_id
 WHERE w.id = '<workspace-id>' AND lv.is_current;

-- 3 + 4. The two agent-only channels (these reach the CHAT, never the writer)
SELECT rule_text, source FROM workspace_chat_preferences WHERE client_workspace_id = '<workspace-id>';
SELECT agent_config->>'customInstructions' FROM client_workspaces WHERE id = '<workspace-id>';
```

Read the guideline markdown for the preference in any wording — "plain language", "jargon",
"beginner", "simple", a reading grade. Read the lens's Tone & Style the same way.

Then branch:

- **Already in the guideline or the lens** → **stop; do not add it anywhere.** The preference
  persists. Skip to step 6 and measure whether it is being *followed*; if it is not, that is an
  effectiveness defect and it needs a ticket, not an edit.
- **Only in the two agent-only channels** (`workspace_chat_preferences`, `customInstructions`) →
  it does NOT reach the writer. It reaches the agent's chat prompt, and the agent may or may not
  choose to re-forward it into the run's `instructions` — nothing enforces that, and on Daman it
  happened on 3 of 34 recorded pieces. Treat this as "not persisted" and continue below.
- **Nowhere** → continue below.

---

## Why the lens, and not a setting

A per-piece instruction reaches the writer exactly once. It rides in `instructions` on one
`generate_full_pipeline` call, lands in `runs.metadata.format_intent`, and **nothing replays it** —
not the next turn, not the next session. Conversation history replays prose only, so by turn 2 the
structured instruction is already gone.

The approved lens is the one thing the writer reads on **every** run, whole and verbatim, through
`assembleLensText`. So that is where a standing preference goes — as prose, in the document.

**Do not** add a structured reading-level field, column, or sibling setting beside the lens. A
duplicate representation of one fact drifts the moment any writer misses one of the two copies;
this repo has already paid for that once
(`docs/solutions/ui-bugs/master-lens-definitive-flag-reads-stale-json-payload-not-column.md`).
One shared lens assembly is the rule (ENG-235).

**Do not** put it in the editorial guideline's §15 red lines. Red lines render to the model as
"ABSOLUTE, NOT NEGOTIABLE" and enter the judged rule set — a reading-level *default* judged as an
absolute rule will mint violations on any piece the client legitimately asked to be technical.

**Do not** hardcode anything per client anywhere in `src/`.

---

## The two landmines this edit springs

Read both before you touch anything.

1. **The edit NULLs the workspace's confirmed writer constraints.** `saveMasterLens` inserts a new
   `lens_versions` row and carries forward exactly one writer column —
   `writer_target_article_words`. The other twelve, **including
   `writer_constraints_confirmed_at`**, are NULL on the new row. The workspace silently drops to
   `HOUSE_DEFAULT_CONSTRAINTS` and three shipped features de-arm with it: the ENG-317 article
   length band, the ENG-326 structure checker, and the ENG-371 writing-rule counter. Step 4 below
   is not optional.

2. **An over-budget document silently erases the client's entire brand voice.** A lens document
   over `LENS_DOCUMENT_MAX_CHARS` throws in four of six consumers and silently drops the House
   Lens block in the other two. Step 1 below is not optional either.

---

## Step 1 — Budget check (do this BEFORE writing anything)

The cap is **derived**, never a literal — it moves when its measurement constant refreshes. Read
it, do not remember it:

```bash
grep -n "LONGEST_LIVE_LENS_DOCUMENT_CHARS\|LENS_DOCUMENT_HEADROOM" src/lib/lens/lens-assembly.ts
# cap = ceil(LONGEST_LIVE_LENS_DOCUMENT_CHARS * LENS_DOCUMENT_HEADROOM)
```

Confirm the measurement constant is still current (the query is in that file's own doc comment):

```sql
SELECT lens_type, max(length(json_payload ->> (lens_type || '_lens_md')))
  FROM lens_versions WHERE is_current OR is_definitive GROUP BY 1;
```

Then measure this workspace's current document and project the post-edit length:

```sql
SELECT lv.id, lv.version_number, length(lv.json_payload->>'master_lens_md') AS doc_chars
  FROM lens_versions lv
  JOIN client_workspaces w ON w.lens_id = lv.lens_id
 WHERE w.id = '<workspace-id>' AND lv.is_current;
```

`projected = doc_chars + length(the text you are about to add)`.

**Abort unless `projected <= cap - 500`.** Record both numbers wherever you are tracking the work.
A document that only just fits has no room for the next edit, and the next edit is the one that
erases the voice.

---

## Step 2 — Write the preference into Tone & Style

It goes in the master lens's **`## Tone & Style`** section, as a **default with observable
proxies**, and it must carry a **yield clause**.

Follow the repo's own reading-level phrasing precedent (`src/lib/ai/lens-prompts.ts:30` — a numeric
grade target, then proxies, then a human "first read" test). Template:

> **Reading level: Grade _N_ or below — a default, not an absolute rule.** Short sentences. Common
> words. Where a term of art is unavoidable, gloss it once on first use — "_term_ (_one-line
> plain-English gloss_)". A _[the client's own audience description]_ who is not a specialist should
> understand every line on the first read.
>
> This is the default. A piece explicitly requested as technical, or for specialists, is written
> that way — a per-piece direction wins over this default.

Three things that phrasing is doing, all deliberate:

- **A number** so it is checkable, not a vibe.
- **Proxies a writer can act on** (sentence length, common words, gloss-on-first-use) — "simpler"
  alone gives the model nothing to do.
- **The yield clause**, so the lens itself says the default can be overridden. The writer prompt
  says the same thing from the other side (`CRAFT_PRECEDENCE_SENTENCE` in
  `src/lib/content/format-intent.ts`, rendered beside every operator direction). Both halves, so
  the outcome is design and not prompt-order luck.

Write it in the client's own vocabulary. Read the section you are editing first — if the confirmed
lens says the clinical register is deliberate and a feature, a bare "write simply" line contradicts
an attestation a human made. Reconcile the two in the prose, or take it back to the client before
editing.

**Make the edit through Mission Control's master-lens section edit** (`MasterLensEditor`), never by
writing `lens_versions` directly. The save is the only path that handles versioning, the Definitive
flag and the audit trail.

---

## Step 3 — Confirm the new version inherited Definitive

Editing an already-Definitive lens **inherits Definitive** — there is no approval round-trip, and
the edit is live on the **next** generation. Say "immediately", never "after approval", when you
tell anyone what you did.

Verify it landed, because the save is a **non-transactional three-write sequence** (clear
`is_current` → demote the prior Definitive → insert the new row) with a known stranding window: a
process death mid-sequence leaves the lens with **no** Definitive version, and `prepareRun` then
refuses to generate for the workspace.

```sql
SELECT id, version_number, is_current, is_definitive, created_at
  FROM lens_versions WHERE lens_id = '<lens-id>' ORDER BY version_number DESC LIMIT 3;
```

Expect exactly one row with `is_current` **and** `is_definitive` true, and it is the new one. If
Definitive is missing anywhere, stop and escalate — the client's approved voice does not exist
right now.

---

## Step 4 — Re-confirm the writer constraints (MANDATORY)

The new version's `writer_*` columns are NULL. Re-confirm them through the **WriterConstraintsCard**
in Mission Control, following the existing procedure:
**[`writer-constraints-confirmation.md`](writer-constraints-confirmation.md)** — that runbook owns
the how (and the reason the card's pre-fill is a suggestion, not an answer). This one only says
that it is not optional.

Then verify **coverage**, not just presence:

```sql
SELECT id, version_number, writer_constraints_confirmed_at, writer_constraints_confirmed_by_name,
       writer_max_sentence_words, writer_max_paragraph_sentences, writer_max_paragraph_words,
       writer_forbid_body_questions, writer_forbid_body_exclamations,
       writer_opening_summary_enabled, writer_opening_summary_bullet_count,
       writer_opening_summary_max_words_per_bullet, writer_research_posture,
       writer_target_article_words, writer_article_min_words, writer_article_max_words
  FROM lens_versions WHERE lens_id = '<lens-id>' ORDER BY version_number DESC LIMIT 2;
```

Two things must both hold:

- The **set of confirmed columns is unchanged** from the pre-edit version. Same columns non-null,
  same values unless you deliberately changed one. A column that was armed before and is NULL now
  is a feature you just switched off for this client.
- `writer_constraints_confirmed_at` is non-null **and later than** the pre-edit timestamp. A fresh
  attestation. If it still reads the old timestamp you are looking at the old row.

---

## Step 5 — Prove it reached the writer (one corpus, never a re-derivation)

Generate one piece from a plain request — no reading-level words in it — then recover **the exact
text the writer read**:

1. Read the run's pinned version: `SELECT lens_version_id FROM runs WHERE id = '<run-id>';`
2. Run `assembleLensText` over **that immutable version row**, at the same commit.
3. Confirm your new line is in the returned text.

Assembly is deterministic per version by design, so this is byte-for-byte what the writer consumed.

**Never** assemble from the *current* lens — a later edit moves it — and **never** hand-copy from
the UI. Writer and verifier must read one corpus
(`docs/solutions/architecture-issues/writer-and-verifier-must-read-one-corpus.md`).

Also record the run's stored direction — it should be empty of reading-level text, or the piece got
simpler for a reason that is not your edit:

```sql
SELECT metadata->'format_intent'->>'instructions' FROM runs WHERE id = '<run-id>';
```

---

## Step 6 — Measure the difference, and measure the yield

Two runs, both from a request you have already run once before the edit, so the comparison is
paired.

**A. Did it get simpler?** Two character instruments over `resolveArticleBody` output, with
superscript citation-marker glyph runs stripped **first**:

- mean characters per word
- share of words ≥ 8 characters

Use the whitespace tokenizer from `src/lib/content/slop/rules.ts` (`countWords`) and say so — the
repo has four different `countWords` and they disagree.

**Do not use words-per-sentence** on any client whose house style puts a superscript citation
marker after the full stop. `.⁽⁷⁾ ` is not a sentence end to the splitter, so three sentences read
as one long one (ENG-377).

Plus a **3-vote paired judge**: "which version reads easier for a non-specialist — A, B, or
neither", temperature 0, A/B order swapped across the votes.

**Verdict contract:** both character instruments must move **≥ 3% relative in the same direction**
AND the judge must return a majority (not "neither"). Anything else is **inconclusive** — say so
and escalate. Do not call the change real on one instrument.

> Calibration, measured on Daman's live corpus 2026-08-22 (n=8 current English pieces): mean
> 6.977 chars/word, 32.84% of words ≥ 8 characters — with a piece-to-piece spread of roughly ±5%.
> That natural variance is the same order as the 3% floor, which is exactly why the contract needs
> **both** instruments plus a judge, and why a single piece moving 3% proves nothing on its own.

**B. Does a technical request still come back technical?** Run the same request **plus** an explicit
per-piece instruction to write it technical, for specialists. On the same instruments it must **not**
move toward simpler versus the pre-edit baseline. That is the behavioural proof of the yield clause
and of the writer prompt's precedence sentence. If it moves simpler anyway, the default is behaving
as an absolute rule — stop and file it.

---

## Reverting

There is **no lens rollback affordance**. Reverting means a fresh section edit restoring the prior
text — and that edit **re-springs both landmines**. Run the budget check (step 1) and the
constraint re-confirmation (step 4) on the revert too.

Keep the before and after `lens_version_id` wherever you are tracking the work, so the prior text
is recoverable from the immutable row.

---

## Checklist

- [ ] Step 0 run: the preference is NOT already in the guideline or the lens
- [ ] Budget checked; `projected <= cap - 500`; both numbers recorded
- [ ] Text added to `## Tone & Style`: grade target + proxies + yield clause, in the client's voice
- [ ] Edit made through Mission Control, not direct SQL
- [ ] New version is `is_current` **and** `is_definitive`
- [ ] Writer constraints re-confirmed; same column set, newer timestamp
- [ ] Replayed lens text from the run's pinned `lens_version_id` contains the line
- [ ] Paired measurement meets the verdict contract, or is reported as inconclusive
- [ ] Falsification run: an explicitly technical request did not move simpler
- [ ] Before/after `lens_version_id` recorded

---

*Worked example: ENG-366, Daman Markets (prod), 2026-08-22. Cap 29,088 chars; document 16,914;
headroom 12,174. See the ticket for the executed numbers.*
