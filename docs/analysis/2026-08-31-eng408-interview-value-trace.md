# ENG-408 — Interview-value trace: which onboarding questions actually reach the writer?

*Run 2026-08-31. Evidence: `public.writer_input_records` (249 records, 9 workspaces, 2026-08-25 →
2026-08-30), `public.client_interviews` (23 live interviews), `public.lens_versions`,
`public.editorial_guideline_versions`. Code trace against `main` @ `82d00430`.*

**Scope, as commissioned.** This answers *did it reach the writer* — presence and absence in the
assembled prompt, which is what the recorded manifests can prove. It does **not** answer *did it
change the writing*; that needs a re-generation experiment ENG-408 deliberately excludes. Every
claim below is a count or a code path, never an inference about output quality.

---

## 1. The trigger was met

ENG-408 gates on ≥30 recorded generations across ≥3 workspaces.

| | Required | Actual |
|---|---|---|
| Recorded generations | ≥ 30 | **249** |
| Distinct workspaces | ≥ 3 | **9** |

All 249 records are `surface = 'pipeline_writer'`, `manifest_version = 1`. Per the commissioned
scope, all nine workspaces count toward the headline numbers, test and production alike.

| Workspace | Generations |
|---|---|
| Daman Markets (prod) | 65 |
| andre-trungphan (test) | 58 |
| Myco Sports (test) | 37 |
| THR (test) | 26 |
| Shahroz Personal Branding | 22 |
| south asian desk (prod) | 18 |
| Daman Markets — QA Asad (test) | 16 |
| MENA Fintech (prod) | 4 |
| Asad vs. The Algorithm | 3 |

---

## 2. The headline finding: the question-level trace cannot be run, because per-question answers
do not exist

ENG-408 asks which *questions* to cut. The system cannot answer that, and the reason is structural
rather than a gap in instrumentation.

The interview is **a printed call script, not a form.** `InterviewQuestionsCard.tsx` renders the
generated questions read-only, above the line *"Ask these on the call with {client}. You do not have
to stick to them."* There is no input bound to any individual question, and no per-question answer
is ever written.

What is written is one free-text block per **section**. Confirmed empirically — every key present in
`captured_answers` across all 23 live interviews:

| Answer key | Interviews | Non-empty | Avg chars |
|---|---|---|---|
| `brand_voice` | 23 | 23 | 727 |
| `target_audience` | 23 | 23 | 750 |
| `topics_covered` | 23 | 23 | 806 |
| `tone_style` | 23 | 23 | 782 |
| `editorial_perspective` | 23 | 23 | 887 |
| `content_goals` | 23 | 23 | 815 |
| `additional_notes` | 21 | 19 | 903 |

Seven keys. No eighth. No per-question key in any workspace, ever.

So the trace resolves at section level and stops there — and the honest consequence is that **no
individual question can be shown to earn or fail to earn its place by this evidence.** A
recommendation to cut question 4 of Brand Voice would be a guess wearing a number, which is exactly
the failure mode ENG-408's trigger clause was written to prevent.

The questions are also **not a fixed set**: `interview-question-generator.ts` generates them per
workspace off that client's Sample Lens. There is no shared question list to prune.

| Section | Interviews | Questions per interview (min / avg / max) |
|---|---|---|
| Brand Voice & Personality | 23 | 5 / 5.7 / 6 |
| Target Audience | 23 | 5 / 6.0 / 6 |
| Topics Covered | 23 | 5 / 5.8 / 6 |
| Tone & Style | 23 | 5 / 5.8 / 6 |
| Editorial Perspective | 23 | 5 / 5.9 / 6 |
| Content Goals | 23 | 5 / 5.9 / 6 |

**≈35 questions asked per interview → 6 answer blocks totalling ≈4,767 characters.** That is roughly
136 characters of recorded answer per question asked.

---

## 3. All six interview sections do reach the writer — 249 of 249

The route in, verified end to end in code and confirmed against the data:

```
captured_answers (6 section blocks)
  → qa-lens-generator.ts        reads all 6 SECTION_KEYS + additional_notes into the QA prompt
  → lens_versions (type 'qa')
  → master-lens-generator.ts    merges sample + qa markdown
  → lens_versions (type 'master')
  → pinned onto the run, recorded in the manifest as `house_lens`
  → the writer's prompt
```

Each link is load-bearing and each was checked:

| Check | Result |
|---|---|
| `house_lens` present in the manifest | **249 / 249** generations, 9 / 9 workspaces |
| Pinned lens is the **master** type (not sample) | **249 / 249** |
| Workspace has an interview *and* a QA lens | **9 / 9** |
| Pinned master lens built **after** the QA lens | **9 / 9** |
| Interview edited after the master lens was built (a dead edit) | **0 / 9** |
| All 6 sections non-empty in the pinned master lens | **9 / 9** |

`qa-lens-generator.ts` hard-gates on all six: a section left blank returns `incomplete_answers` and
no QA lens is produced at all. So a section cannot be silently dropped — the interview either
carries all six or it produces nothing.

**Section-by-section, present vs absent across the 249 recorded generations:**

| Interview section | Reaches writer | Present | Absent | Route |
|---|---|---|---|---|
| Brand Voice & Personality | Yes | 249 | 0 | QA lens → master lens |
| Target Audience | Yes | 249 | 0 | QA lens → master lens |
| Topics Covered | Yes | 249 | 0 | QA lens → master lens |
| Tone & Style | Yes | 249 | 0 | QA lens → master lens |
| Editorial Perspective | Yes | 249 | 0 | QA lens → master lens |
| Content Goals | Yes | 249 | 0 | QA lens → master lens |
| *(Additional notes)* | Yes | 249 | 0 | QA lens → master lens |

The premise ENG-408 was filed on — *"we suspect several of those answers never reach the writer at
all"* — **is disproven at section level.** The zero-fields trace that motivated this ticket predates
ENG-404 U6; the pipe has since been built and it carries all six.

### The caveat that keeps this honest

"Reaches" means *the interview's contribution is inside the document the writer read*. The Master
Lens is an **AI merge of two parents**, and the interview is the smaller one:

| Section | Sample lens (auto, no human time) | QA lens (from the interview) |
|---|---|---|
| brand_voice | 2,376 chars | 1,313 |
| target_audience | 2,198 | 1,093 |
| topics_covered | 2,283 | 1,159 |
| tone_style | 2,687 | 1,054 |
| editorial_perspective | 2,386 | 1,128 |
| content_goals | 2,306 | 978 |

Both parents independently fill all six sections. The Sample Lens — extracted from the client's own
published work, costing no client time — is roughly **twice the size** of the interview-derived lens
in every section. How much of each parent survives the merge into the final ~14,900-character Master
Lens is *not* measured here and cannot be read off these counts.

---

## 4. The one input that genuinely never arrives: confirmed company facts

| | |
|---|---|
| `confirmed_facts` recorded **absent** | **249 / 249** generations, **9 / 9** workspaces |

This is the only standing writer input with a perfect absence record. **It is not a code defect.**
The trace runs clean:

- `orchestrator.ts:602` calls `resolveConfirmedFacts(guideline.payload)` on every run.
- The resolver returns `block: null` when `totalConfirmed === 0`.
- `pipeline.ts:2687` then correctly records the absence.

The cupboard is empty. Across the nine guideline versions the writer actually read:

| Field | Guideline versions | Field initialised as an array | Facts present | Facts confirmed |
|---|---|---|---|---|
| `section_20.products` | 9 | 3 | 0 | 0 |
| `section_20.key_people` | 9 | 3 | 0 | 0 |
| `section_20.history` | 9 | 3 | 0 | 0 |
| `section_20.milestones` | 9 | 3 | 0 | 0 |

**Zero company facts have ever been entered, in any workspace.** Six of nine workspaces have never
had the field initialised at all. The feature is built and wired; nobody has used it. Absence here
is a product-adoption fact, not an engineering one.

---

## 5. A measurement blind spot in the panel — worth a follow-up ticket

`writer-input-manifest.ts` declares **ten** standing sections. Only **four** ever appear in any
pipeline record.

| Manifest section | Recorded on the pipeline path? | Actually in the pipeline writer's prompt? |
|---|---|---|
| `language` | ✅ present 249/249 | Yes |
| `house_lens` | ✅ present 249/249 | Yes |
| `editorial_guideline` | ✅ present 249/249 | Yes |
| `confirmed_facts` | ✅ absent 249/249 | No — nothing confirmed to send |
| `brand_kit` | ❌ **never recorded** | No — used only for carousel/hero art and voice cloning |
| `visual_identity` | ❌ **never recorded** | No — visual path only |
| `learned_rules` | ❌ **never recorded** | No — zero references in `pipeline.ts` / `orchestrator.ts` |
| `recent_production` | ❌ **never recorded** | No — zero references |
| `custom_instructions` | ❌ **never recorded** | No — zero references |
| `desk_habits` | ❌ **never recorded** | No — zero references |

The chat path (`workspace-context.ts`) calls `.absent()` for all ten. The pipeline path
(`pipeline.ts:2639–2695`) instruments only four and stays silent on the rest.

The verdicts happen to be correct — those six genuinely are not in the pipeline writer's text
prompt. But the panel cannot say so. **"Not in this prompt" and "never measured" render
identically**, which is the invisible-dead-edit problem one level up — the exact failure the
manifest's own docblock says recorded absence exists to prevent. Any future trace run against
pipeline data inherits the same blind spot.

Recommended fix (**not** authorised by ENG-408 — filed as **ENG-459**): add six `.absent()` calls to the
pipeline collector so the record states the verdict instead of implying it by silence.

---

## 6. Recommendation

Commissioned lean: **make onboarding shorter.**

### Cut

**Nothing can be cut on this evidence, and that is itself the finding.** Every one of the six
sections reaches the writer in 249 of 249 generations, and the hard gate in `qa-lens-generator.ts`
means removing any one of them produces no QA lens at all rather than a slightly thinner one. There
is no dead section to delete.

### Rewrite — the real shortening opportunity

The waste is not *which* sections are asked. It is the **ratio between what is asked and what is
kept**: ~35 questions produce 6 free-text blocks averaging 780 characters each. Every question
beyond the number needed to get a usable block of prose per section costs call time and returns
nothing the system can distinguish.

Two changes follow from that, both cheap:

1. **Cut the question count per section, not the sections.** Six sections × ~6 questions is a
   ~35-question call producing 6 answers. Nothing downstream can tell a 6-question section from a
   3-question one, because the output shape is identical. Trimming the generator's target to ~3
   questions per section roughly halves the call with no measurable loss of input to the writer.
   `interview-question-generator.ts` sets this in its prompt — a prompt edit, not a schema change.

2. **Ask what the Sample Lens could not already answer.** The auto-extracted Sample Lens fills all
   six sections at roughly twice the QA lens's length, from the client's own published work, at zero
   client cost. The questions are already seeded off that lens — the generator should be pushed
   harder to probe *gaps and contradictions* in it rather than re-asking what it already covers.

### Keep

All six sections, and `additional_notes` (non-empty in 19 of 21 — the AMs use it).

### Do not conclude from this report

That the interview is *worth* its call time. This trace proves the answers arrive; it does not
measure what they change. The Sample Lens comparison above is the strongest reason to ask that
question next, and answering it needs the paired re-generation experiment ENG-408 excluded — a
follow-up worth filing before any decision to shorten the interview by more than the question-count
trim above.

---

## Reproducing this

Every number above comes from a single query against production. The two load-bearing ones:

```sql
-- Section presence across all recorded generations
SELECT e->>'section' AS section, (e->>'present')::boolean AS present,
       count(*) AS n, count(DISTINCT r.workspace_id) AS workspaces
FROM public.writer_input_records r, jsonb_array_elements(r.entries) e
GROUP BY 1,2 ORDER BY 1,2;

-- Every answer key that exists, anywhere
SELECT k AS answer_key, count(*) AS interviews,
       round(avg(length(coalesce(i.captured_answers->>k,''))))::int AS avg_chars
FROM public.client_interviews i, LATERAL jsonb_object_keys(i.captured_answers) k
WHERE i.archived_at IS NULL GROUP BY 1 ORDER BY 2 DESC;
```
