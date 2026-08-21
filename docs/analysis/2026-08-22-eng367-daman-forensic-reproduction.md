# ENG-367 — U1 forensic reproduction on Daman Markets

*Captured 2026-08-22 against production (`cfsktcwxalknmohpuocg`), read-only. Code references verified
at `main` @ `7c0d7663`.*

**Branch decision: (b) + (e).** Custom Instructions is the surviving candidate surface (U3 activates);
the edit cannot be dated, so U2 proceeds on the verified research at HEAD, not on the reproduction.
Branches (a) and (c) are falsified by the data. Branch (d) is not the landing point — see §4.

---

## 0. The two Daman workspaces

| Workspace | id | `created_by` | staff? |
|---|---|---|---|
| Daman Markets (prod) — the client | `c662e7ca-c1d5-466a-b71a-d4bf0dcb1aab` | Amna Soomro `85bef4b3…` (amna@a47.ae) | yes |
| Daman Markets — QA Asad (test) | `cca82c6b-ecfd-4717-876c-9dd1c582377a` | Asad Memon `4f2761ac…` (asad@a47.ae) | yes |

Everything below is the **prod** workspace unless it says otherwise.

## 1. Who was acting

Both Daman workspaces are owned by staff accounts, and workspace authorization is
`created_by = actor OR is_staff(actor)` — so **no non-staff account can reach either workspace's
editors at all**. Every chat session on Daman prod in the window around the complaint
(2026-08-16, 08-17, 08-21) was sent by `3fdec07a…` = *pengu* / andreteow01@gmail.com, `is_staff = true`.

There is **no client-side actor anywhere in the data**. "A Daman Markets user updated instructions"
resolves to a staff / account-manager session, exactly as the plan predicted.

**There is no chat session on Daman prod on 2026-08-20**, the day the ticket was filed. The last
session before it was 08-17 17:46; the next was 08-21 10:17.

## 2. The edit trail

- **`brand_kits` — the literal "Brand Kit" — was never edited.** Row `c5626ecf…`:
  `created_at` = `updated_at` = `2026-08-04 06:22:11+00`. `guidelines` text is empty (length 0),
  `cloned_voice_id` is null. There is no Brand Kit edit to strand.
- **`editorial_guideline_versions`**: current row `697b3b7a…`, `version_number` 2, `version` = 44,
  `version_at_approval` = 44 → **no edits are pending approval**. `is_approved` = t,
  `approved_at` = `2026-08-10 09:37:22+00`, `approved_by_name` = Amna Soomro.
  `updated_at` = `2026-08-16 21:35:40+00` — explained in §3.
- **`client_workspaces.agent_config.customInstructions`**: **364 characters, non-empty**, and every
  line is about *article prose*:
  > UAE-first framing — Daman articles shouldn't lead with the US in the opening line/bullet, even if body data is US-focused.
  > Storytelling, not boring — keep narrative pull via concrete contrasts/named examples even within clinical voice rules.
  > Paragraph line breaks — split cause sentence from consequence sentence into separate paragraphs, even when both are short.

  The workspace row's `updated_at` is `2026-08-20 12:20:51+00` — the complaint date. **Per-field
  history is not stored**, so the field's own edit time cannot be proven: that row was one of ten
  `client_workspaces` rows written between 12:09 and 12:21 that day (human-paced, 20 s–6 min apart;
  8 of the 10 have an empty `agent_config`), which reads as a sweep rather than a single edit.
- **`client_workspace_audit_log` cannot answer "who edited which field".** Across the whole table it
  records only `editorial_guideline_approved`, `editorial_guideline_generated`,
  `definitive_transition`, `am_user_id`, `next_refresh_due`, `editorial_owner_name`. **No field
  exists for `brand_kits` or `agent_config` edits.**
- **`workspace_chat_preferences`** (Daman prod): 4 rules, all `source = 'dreamed'`, `created_by` =
  Amna, created 2026-08-20 16:01, 16:02, 20:02 and 2026-08-21 00:02 — **all after the ticket was
  filed** (2026-08-20 06:45 UTC). Their text ("Open all market articles with a 3-bullet summary…
  keep all paragraphs to 3 lines max, use short simple sentences") is the same theme as the
  Custom Instructions text above.

## 3. Which guideline text the writer actually consumed

Every Daman prod run carrying a snapshot names guideline version `697b3b7a…`:

| Runs | `metadata.generation_context.editorialGuideline.sha256` | `brand_context_cache` length |
|---|---|---|
| 5 runs, 2026-08-16 11:05 → 21:09 | `5a4543c2…` | 3289 |
| 11 runs, 2026-08-16 21:41 → **2026-08-21 10:18** | `9ebe264f…` | 3343 |

`sha256` of that row's `rendered_generation_markdown` **as stored today** is `9ebe264f…` — so the
snapshot the 2026-08-21 run consumed (the only run after the complaint) is **byte-for-byte the
currently stored approved render**. Nothing was stranded on the guideline path.

> Trim gotcha, for anyone re-running this: Postgres `trim()` strips spaces only, so it leaves the
> render's trailing newline in place while `loadApprovedEditorialGuideline`'s JS `.trim()` removes
> it — producing a spurious 1-character mismatch. Compare with `btrim(x, E' \t\n\r\f\v')`.

**The 08-16 21:35 change was not an unapproved edit reaching the writer.** The render moved
3256 → 3310 characters with no version bump, no `approved_at` change and no audit row. That is the
documented `generation_view_backfilled` repair arm
(`src/lib/clients/editorial-guideline-approve.ts:150-198`): a Re-approve on an already-approved,
*unedited* row whose stored generation view differs from what today's `GENERATION_VIEW_FIELD_KEYS`
renders — ENG-241 added §15's three operational fields. It writes `rendered_generation_markdown`
alone, by design. The guideline pipeline behaved exactly as specified.

## 4. The compliance-gate check (why this is not branch (d))

Daman prod is Regulated: `compliance_workspace_config` = UAE Mainland / Capital Market Authority (CMA),
`brand_pack_ready` = false. **All 32 `content_outputs` sit at `review_status = 'pending_review'` and
none has ever been posted** (`content_output_posts` = 0), continuously from 2026-08-04 to 2026-08-21.
The column default is `'draft'`, so `pending_review` is being set deliberately for this workspace.

This is a **standing condition across the entire period** — before and after the complaint alike — so
it cannot explain something the user noticed changing, and the complaint is about what a *chat
session reported*, not about a piece failing to publish. It is therefore **not** the reproduction's
landing point. It is a genuine finding on its own: a Regulated client has published nothing in
17 days and no surface says so. Worth its own ticket.

## 5. Branch decision

| Branch | Verdict |
|---|---|
| (a) guideline edited, not re-approved | **Falsified** — `version` 44 = `version_at_approval` 44; the post-complaint run consumed the current approved render byte-for-byte (§3). |
| (b) Custom Instructions edited | **Activates U3** — see below. |
| (c) an immediate-effect field edited | **Falsified** — `brand_kits` never edited on Daman prod (§2). |
| (d) held at the compliance gate | **Not the landing point** — constant condition, predates the complaint, wrong surface (§4). |
| (e) evidence inconclusive / no edit trail | **Applies to timing** — per-field history is not stored, so the Custom Instructions edit cannot be dated (§2). Null capture recorded; U2 proceeds as scoped. |

**(b) verified at HEAD.** `customInstructions` is read in exactly one place —
`buildAgentSystemPrompt` (`src/lib/agent/workspace-context.ts:386-397`, under
`## Operator Custom Instructions`) — and that function is imported from exactly one place,
`src/workflows/agent-turn.ts:407`, the chat turn. The article pipeline never reads it:
`runs.brand_context_cache` carries the approved guideline alone
(`src/lib/automation/orchestrator.ts:559-573`).

So the field literally named "instructions", holding instructions literally about articles, on the
tab a user would reasonably read as brand configuration, reaches the chat assistant and nothing else
— and nothing on that screen says so. That is U3.

## 6. What this changes about the ticket

The ticket's premise — "Brand Kit edits never reach the writer" — is **inverted twice over**:

1. The Brand Kit (`brand_kits`) was never edited, so nothing was stranded there.
2. The editorial-guideline gate that the ticket blames is **provably working**; the writer consumed
   the exact approved text on the only post-complaint run.

The dishonesty is real, but it is where the plan's research put it: in the *wording and scoping* of
screens that already exist. The reproduction adds one surface the research flagged as a candidate and
this capture promotes to the likely one — Agent Config → Custom Instructions.

---

## 7. Preview smoke recipe (the plan's gate 4)

Preview: **https://a47-newsroom-platform-andre-git-fix-eng367-bra-cafe91-a47-media.vercel.app**

Previews run against the **staging** Supabase branch (`tizwxetsanhgrwuzldim`), which held only
*approved-and-unedited* guidelines — two of the four states had nothing to render. Two fixtures were
seeded to fix that. They are **purely additive**: both landed in workspaces that had no guideline at
all, so no existing staging row was touched.

| State | Workspace | id |
|---|---|---|
| Approved, nothing pending | `xyz-2` (already existed, untouched) | `2526fc16-6d08-487a-80ec-805b88d9845f` |
| Edits pending re-approval | `Preview Smoke Test` (seeded) | `04cc1ba2-822d-4435-91e5-c1bec04dcf87` |
| Never approved / draft | `Daman Markets — QA Test Asad` (seeded) | `4a0216e9-38b9-42c9-b9b3-2c2bf82ff4b3` |

Open `<preview>/w/<id>/brand` for each and check:

1. **All three** carry the scoping paragraph above the badges, starting *"Changes to this guideline
   reach the article writer and the chat assistant only after they are approved…"* and ending
   *"…they shape how the work looks and sounds rather than what a story says."* It must be present
   even on `xyz-2`, where nothing is pending — that is the whole point of it being unconditional.
2. **`xyz-2`**: green *Approved by pengu* badge, **no** amber badge, **no** account-manager line,
   and the *Re-approve current edits* button.
3. **`Preview Smoke Test`**: amber badge reading *"Recent changes are awaiting approval — the
   previously approved wording stays in effect until you re-approve."* (staff wording — second
   person, because there is a button).
4. **`Daman Markets — QA Test Asad`**: amber block reading *"This guideline is still a draft, so the
   writer is not being given it at all. Approve it to hand it over and switch on the per-masthead
   anti-slop check."*, plus the *Approve & feed the agent* button. ENG-316's separate staff-only
   never-approved banner still shows at the layout level — that is expected and unchanged.
5. **`<preview>/w/<any id>/config`**: under the Custom Instructions box, *"The chat assistant follows
   this straight away. Finished articles do not read it — they are written from the approved
   Editorial Guideline on the Brand tab instead."*
6. **Brand tab → Brand Sources → colours**: if the contrast warning fires, it must now end at
   *"Use at least 4.5:1 for normal text."* — the old *"before approving this brand setup"* invented
   a gate that section does not have.

**The non-staff half cannot be reached from a staff account.** Every variant is driven directly in
`src/components/workspace/__tests__/WorkspaceBrandGuideline.test.tsx` with `canApprove={false}`,
which renders the real component — stronger evidence of the fork than a click-through. To see it
live anyway, set `is_staff = false` on a staging publisher and sign in as that account.

**Teardown** (run against `SUPABASE_STAGING_DB_URL` once the smoke is done):

```sql
delete from editorial_guideline_versions
 where id in ('e3670000-0000-4000-8000-00000000000b','e3670000-0000-4000-8000-00000000000d');
delete from editorial_guidelines
 where id in ('e3670000-0000-4000-8000-00000000000a','e3670000-0000-4000-8000-00000000000c');
```
