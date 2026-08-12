# Mission Control Topic Fidelity and Article Requirements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (- [ ]) syntax for tracking.

**Goal:** Generate faithful evergreen articles that meet approved client requirements, retain the title in DOCX exports, and expose enough diagnostics to tell missing context from truncation or a capacity limit.

**Architecture:** Pin requested topic, research posture, and the approved guideline on each run before generation begins. Extend existing confirmed lens constraints for hard article rules. Reuse the existing article-only post-write seam for a deterministic validator and one bounded correction; use a separate topic gate after research synthesis and final text.

**Tech Stack:** Next.js 16, TypeScript, Supabase/Postgres, Vercel Workflow DevKit, OpenRouter, Vitest, docx.

## Global Constraints

- Remain in this newsroom Workflow runtime; do not introduce Trigger.dev or dependencies.
- V1 supports only evergreen and current_news research postures.
- An evergreen Daman article uses the exact requested topic as its default text title.
- Hard limits are staff-confirmed, lens-version-bound fields—not values parsed from guideline prose.
- No approved guideline is a valid state; a failed lookup for an expected guideline fails/retries.
- Never persist text that fails topic adherence, article requirements, or a stop completion check.
- Preserve source verification, operator-pinned URLs, publication gates, credits, RLS, and workspace isolation.
- Store diagnostics as IDs, hashes, lengths, and outcomes only—not prompts, sources, or generated text.

---

## File Structure

| Path | Responsibility |
|---|---|
| supabase/migrations/20260811_lens_article_requirements_and_run_context.sql | Requirement columns and existing trigger extension. |
| src/lib/clients/lens-writer-constraints.ts | Typed read/write/validation model for confirmed requirements. |
| src/lib/lens/writer-constraints.ts | Writer-facing confirmed requirement block. |
| src/components/clients/WriterConstraintsCard.tsx | Staff confirmation controls. |
| src/lib/content/article-requirements.ts | New: Markdown-aware article validator and repair prompt. |
| src/lib/content/topic-adherence.ts | New: protected-topic gate shared by synthesis/final text. |
| src/lib/automation/orchestrator.ts | Atomically pin guideline/topic/posture on a run. |
| src/lib/ai/research-topic.ts | Posture-aware retrieval and synthesis. |
| src/lib/agent/tool-registrations.ts and src/lib/agent/effects/handlers/content.ts | Durable posture transport. |
| src/lib/automation/pipeline.ts | Prompt threading, gates, repair, diagnostics. |
| src/lib/ai/openrouter.ts | Final-writer model/finish/usage metadata. |
| src/lib/content/article-title.ts | New: article-text-only title resolver. |
| src/lib/export/docx.ts and src/components/content-display/DownloadDocxButton.tsx | DOCX H1 and safe filename. |

### Task 1: Make Article Requirements Confirmed Lens-Version Settings

**Files:**
- Create: supabase/migrations/20260811_lens_article_requirements_and_run_context.sql
- Modify: src/lib/clients/lens-writer-constraints.ts
- Modify: src/lib/lens/writer-constraints.ts
- Modify: src/lib/lens/approved-lens.ts
- Modify: src/types/database.ts
- Modify: src/app/api/clients/[workspaceId]/master-lens/[lensId]/writer-constraints/route.ts
- Modify: src/components/clients/WriterConstraintsCard.tsx
- Test: __tests__/lib/clients/lens-writer-constraints.test.ts
- Test: __tests__/integration/lens-writer-constraints.test.ts
- Test: __tests__/integration/lens-definitive-guard.test.ts

**Interfaces:**

    interface ArticleRequirements {
      maxParagraphWords: number
      openingSummary: { enabled: boolean; bulletCount: number; maxWordsPerBullet: number }
    }

    interface WriterConstraintValues {
      maxSentenceWords: number
      maxParagraphSentences: number
      maxParagraphWords: number
      forbidBodyQuestions: boolean
      forbidBodyExclamations: boolean
      openingSummaryEnabled: boolean
      openingSummaryBulletCount: number
      openingSummaryMaxWordsPerBullet: number
      researchPosture: 'evergreen' | 'current_news'
    }

- [ ] **Step 1: Write failing field-mapping and boundary tests.**

    it('maps confirmed Daman article requirements to columns', () => {
      const result = validateWriterConstraintValues({
        maxSentenceWords: 20, maxParagraphSentences: 4, maxParagraphWords: 45,
        forbidBodyQuestions: true, forbidBodyExclamations: true,
        openingSummaryEnabled: true, openingSummaryBulletCount: 3,
        openingSummaryMaxWordsPerBullet: 35, researchPosture: 'evergreen',
      })
      expect(result).toEqual({ ok: true, values: expect.objectContaining({ maxParagraphWords: 45 }) })
      expect(buildConfirmationPatch(result.values, ATTRIBUTION)).toMatchObject({
        writer_max_paragraph_words: 45,
        writer_opening_summary_enabled: true,
        writer_opening_summary_bullet_count: 3,
        writer_opening_summary_max_words_per_bullet: 35,
        writer_research_posture: 'evergreen',
      })
    })

    it.each([
      [{ maxParagraphWords: 19 }, 'maxParagraphWords'],
      [{ maxParagraphWords: 201 }, 'maxParagraphWords'],
      [{ openingSummaryEnabled: true, openingSummaryBulletCount: 2 }, 'openingSummaryBulletCount'],
      [{ openingSummaryEnabled: true, openingSummaryBulletCount: 4 }, 'openingSummaryBulletCount'],
      [{ openingSummaryMaxWordsPerBullet: 9 }, 'openingSummaryMaxWordsPerBullet'],
      [{ openingSummaryMaxWordsPerBullet: 81 }, 'openingSummaryMaxWordsPerBullet'],
    ])('rejects invalid bounded requirement %o', (override, key) => {
      expect(validateWriterConstraintValues({ ...VALID_VALUES, ...override }))
        .toEqual({ ok: false, error: expect.stringContaining(key) })
    })

- [ ] **Step 2: Run the focused tests.**

    npm test -- __tests__/lib/clients/lens-writer-constraints.test.ts __tests__/integration/lens-writer-constraints.test.ts

Expected: FAIL because those fields and columns do not exist.

- [ ] **Step 3: Add columns and extend the existing server-managed guard.**

    ALTER TABLE public.lens_versions
      ADD COLUMN IF NOT EXISTS writer_max_paragraph_words integer,
      ADD COLUMN IF NOT EXISTS writer_opening_summary_enabled boolean,
      ADD COLUMN IF NOT EXISTS writer_opening_summary_bullet_count integer,
      ADD COLUMN IF NOT EXISTS writer_opening_summary_max_words_per_bullet integer,
      ADD COLUMN IF NOT EXISTS writer_research_posture text;

Recreate the deployed lens_versions_block_client_definitive_writes function from its current body. Add every new field to the INSERT non-null and UPDATE distinct-from protections, retaining the service-role exception, trigger name, and grants. Regenerate or update database types via the established repository process.

- [ ] **Step 4: Extend the one confirmation contract and UI/API in lockstep.**

Add fields to WRITER_CONSTRAINT_COLUMNS, selection/mapping, patch builder, validation, approved-lens selects, API request validation, and WriterConstraintsCard. The UI labels are Maximum words per paragraph, Require opening summary, Opening-summary bullets, Maximum words per summary bullet, and Default research style. The research-style select has exactly Evergreen explainer and Current news; use evergreen for Daman before approval.

Render only after confirmation:

    ## CONFIRMED ARTICLE REQUIREMENTS
    - Each prose paragraph is at most 45 words.
    - Begin with exactly 3 top-level summary bullets before the first prose paragraph.
    - Each opening-summary bullet is at most 35 words.

- [ ] **Step 5: Add guard and parity tests; verify and commit.**

    it('refuses token-bearing update to writer_max_paragraph_words', async () => {
      await expect(client.from('lens_versions').update({ writer_max_paragraph_words: 45 }))
        .rejects.toThrow(/server-managed/i)
    })

    npm test -- __tests__/lib/clients/lens-writer-constraints.test.ts __tests__/integration/lens-writer-constraints.test.ts __tests__/integration/lens-definitive-guard.test.ts
    git add supabase/migrations/20260811_lens_article_requirements_and_run_context.sql src/lib/clients/lens-writer-constraints.ts src/lib/lens/writer-constraints.ts src/lib/lens/approved-lens.ts src/types/database.ts src/app/api/clients/[workspaceId]/master-lens/[lensId]/writer-constraints/route.ts src/components/clients/WriterConstraintsCard.tsx __tests__/lib/clients/lens-writer-constraints.test.ts __tests__/integration/lens-writer-constraints.test.ts __tests__/integration/lens-definitive-guard.test.ts
    git commit -m "feat: confirm article structure requirements per lens version"

### Task 2: Pin Guideline, Topic, Posture, and Safe Diagnostics at Run Creation

**Files:**
- Modify: src/lib/brand/brand-identity.ts
- Modify: src/lib/automation/orchestrator.ts
- Modify: src/lib/automation/pipeline.ts
- Modify: src/lib/ai/openrouter.ts
- Test: src/lib/automation/__tests__/prepare-run-adhoc.test.ts
- Test: __tests__/lib/automation/pipeline-freeform-guards.test.ts
- Test: __tests__/lib/ai/openrouter-error-handling.test.ts

**Interfaces:**

    type ResearchPosture = 'evergreen' | 'current_news'

    interface RunGenerationContext {
      protectedTopic: string
      researchPosture: ResearchPosture
      editorialGuideline: { versionId: string; sha256: string; markdown: string } | null
    }

    interface OpenRouterCompletion {
      content: string
      finishReason: string | null
      model: string | null
      usage: { promptTokens: number | null; completionTokens: number | null; totalTokens: number | null } | null
    }

- [ ] **Step 1: Write failing context/sanitisation tests.**

    it('inserts approved guideline and requested topic atomically', async () => {
      await prepareRun({ ...INPUT, clientWorkspaceId: 'ws-1', articleTitle: OIL_UAE }, client)
      expect(insert).toHaveBeenCalledWith(expect.objectContaining({
        brand_context_cache: expect.stringContaining('## APPROVED EDITORIAL GUIDELINE'),
        metadata: expect.objectContaining({
          generation_context: expect.objectContaining({ protectedTopic: OIL_UAE }),
        }),
      }))
    })

    it('fails rather than silently omitting an expected guideline after read failure', async () => {
      await expect(prepareRun(INPUT, failingClient)).rejects.toThrow(/guideline.*retry/i)
    })

- [ ] **Step 2: Run focused tests.**

    npm test -- src/lib/automation/__tests__/prepare-run-adhoc.test.ts __tests__/lib/automation/pipeline-freeform-guards.test.ts __tests__/lib/ai/openrouter-error-handling.test.ts

Expected: FAIL because prepareRun leaves brand_context_cache empty.

- [ ] **Step 3: Resolve context before the run insert.**

Extend BrandIdentity’s guideline result to distinguish no approved guideline from read failure and expose its approved version. Before runs.insert, resolve the snapshot/hash and set protected topic from input article title, then news.search_keyword, then article title. Write the Markdown under an APPROVED EDITORIAL GUIDELINE wrapper to brand_context_cache and its version/hash/posture/topic under metadata.generation_context in the same insert.

- [ ] **Step 4: Expose detailed final-writer completion and record only safe fields.**

Extend the existing detailed OpenRouter completion path with successful response model, finish reason, and token usage. Do not change content-only callers. Final text must reject finish reasons other than stop before parsing, then record:

    {
      model, finishReason, usage,
      sections: { lensChars, guidelineChars, protectedTopicChars, sourceChars, storyboardChars },
      guidelineVersionId, guidelineSha256, posture, protectedTopicPresent: true,
      validation: { articleRequirements: 'passed' | 'corrected' | 'failed',
                    topicAdherence: 'passed' | 'failed' }
    }

- [ ] **Step 5: Test transport/privacy, verify, and commit.**

    expect(completion).toEqual(expect.objectContaining({
      finishReason: 'stop',
      usage: { promptTokens: 120, completionTokens: 80, totalTokens: 200 },
    }))
    expect(JSON.stringify(recordedDiagnostics)).not.toContain('full prompt text')

    npm test -- src/lib/automation/__tests__/prepare-run-adhoc.test.ts __tests__/lib/automation/pipeline-freeform-guards.test.ts __tests__/lib/ai/openrouter-error-handling.test.ts
    git add src/lib/brand/brand-identity.ts src/lib/automation/orchestrator.ts src/lib/automation/pipeline.ts src/lib/ai/openrouter.ts src/lib/automation/__tests__/prepare-run-adhoc.test.ts __tests__/lib/automation/pipeline-freeform-guards.test.ts __tests__/lib/ai/openrouter-error-handling.test.ts
    git commit -m "feat: pin generation context and writer diagnostics"

### Task 3: Carry Research Posture and Protected Topic Through the Whole Chain

**Files:**
- Create: src/lib/content/topic-adherence.ts
- Modify: src/lib/ai/research-topic.ts
- Modify: src/lib/ai/search-prompts.ts
- Modify: src/lib/agent/tool-registrations.ts
- Modify: src/lib/agent/effects/handlers/content.ts
- Modify: src/lib/automation/orchestrator.ts
- Modify: src/lib/automation/pipeline.ts
- Test: __tests__/lib/ai/research-topic.test.ts
- Test: src/lib/agent/effects/handlers/__tests__/content.test.ts
- Test: src/lib/agent/__tests__/tool-registry.test.ts
- Test: __tests__/lib/automation/pipeline-freeform-guards.test.ts

**Interfaces:**

    function assessTopicAdherence(input: {
      protectedTopic: string
      posture: ResearchPosture
      markdown: string
    }): { ok: true } | { ok: false; reason: 'title_mismatch' | 'subject_pivot' }

- [ ] **Step 1: Write failing posture and topic-fidelity tests.**

    it('uses general retrieval for evergreen', async () => {
      await researchTopic({ topic: OIL_UAE, posture: 'evergreen', serviceClient })
      expect(tavilySearch).toHaveBeenCalledWith(expect.any(String), 'general', expect.any(Object))
      expect(synthesisPrompt).toContain('Recent developments may illustrate the topic; never replace it')
    })

    it('keeps news retrieval for current_news', async () => {
      await researchTopic({ topic: OIL_UAE, posture: 'current_news', serviceClient })
      expect(tavilySearch).toHaveBeenCalledWith(expect.any(String), 'news', expect.any(Object))
    })

    it('rejects OPEC-exit pivot for oil/UAE evergreen', () => {
      expect(assessTopicAdherence({ protectedTopic: OIL_UAE, posture: 'evergreen', markdown: OPEC_PIVOT }))
        .toEqual({ ok: false, reason: 'subject_pivot' })
    })

- [ ] **Step 2: Run focused tests.**

    npm test -- __tests__/lib/ai/research-topic.test.ts src/lib/agent/effects/handlers/__tests__/content.test.ts src/lib/agent/__tests__/tool-registry.test.ts __tests__/lib/automation/pipeline-freeform-guards.test.ts

Expected: FAIL because retrieval is currently hard-wired to news.

- [ ] **Step 3: Resolve posture once and carry it through the durable effect.**

Add optional research_posture to research_topic input schema with evergreen/current_news enum. Use precedence explicit argument, then approved workspace default, then legacy current_news. Change agent guidance so live research means evidence gathering—not automatic news framing. Carry resolved value in content handler checkpoints while preserving pinned URL and verified source behaviour.

- [ ] **Step 4: Apply posture to retrieval, fallback, synthesis, and persistence.**

Evergreen uses Tavily general, non-recency Grok fallback, and a synthesis prompt requiring exact protected topic as H1. Current news retains Tavily news, score floor, recency fallback, and why-now framing. For evergreen persist protected topic as title and always persist it as search_keyword.

Run assessTopicAdherence before research persistence and after final article generation. An OPEC item can support the explanation; an OPEC-led pivot is rejected rather than saved.

- [ ] **Step 5: Thread protected subject into angles, storyboard, and writer.**

Select news.search_keyword in all three pipeline reads. Add a fixed prompt section containing the protected topic and the instructions: it is the fixed subject; current events are supporting examples, never a replacement; evergreen uses exact text as title.

- [ ] **Step 6: Verify and commit.**

    npm test -- __tests__/lib/ai/research-topic.test.ts src/lib/agent/effects/handlers/__tests__/content.test.ts src/lib/agent/__tests__/tool-registry.test.ts __tests__/lib/automation/pipeline-freeform-guards.test.ts
    git add src/lib/content/topic-adherence.ts src/lib/ai/research-topic.ts src/lib/ai/search-prompts.ts src/lib/agent/tool-registrations.ts src/lib/agent/effects/handlers/content.ts src/lib/automation/orchestrator.ts src/lib/automation/pipeline.ts __tests__/lib/ai/research-topic.test.ts src/lib/agent/effects/handlers/__tests__/content.test.ts src/lib/agent/__tests__/tool-registry.test.ts __tests__/lib/automation/pipeline-freeform-guards.test.ts
    git commit -m "feat: preserve evergreen research subjects through generation"

### Task 4: Strictly Validate Article Structure Before Persistence

**Files:**
- Create: src/lib/content/article-requirements.ts
- Modify: src/lib/automation/pipeline.ts
- Test: src/lib/content/article-requirements.test.ts
- Test: src/lib/content/slop/enforce-constraints.test.ts
- Test: __tests__/lib/automation/pipeline-freeform-guards.test.ts

**Interfaces:**

    type ArticleRequirementViolation =
      | { code: 'opening_summary_missing' | 'opening_summary_bullet_count'; actual: number; expected: number }
      | { code: 'opening_summary_bullet_words' | 'paragraph_words'; index: number; actual: number; max: number }

    function validateArticleRequirements(markdown: string, requirements: ArticleRequirements): ArticleRequirementViolation[]

- [ ] **Step 1: Write boundary tests.**

    it('accepts 3 bullets of 35 words and 45-word prose', () => {
      expect(validateArticleRequirements(VALID_ARTICLE, DAMAN_REQUIREMENTS)).toEqual([])
    })

    it.each([
      ['two bullets', TWO_BULLETS, 'opening_summary_bullet_count'],
      ['four bullets', FOUR_BULLETS, 'opening_summary_bullet_count'],
      ['36-word bullet', THIRTY_SIX_WORD_BULLET, 'opening_summary_bullet_words'],
      ['46-word paragraph', FORTY_SIX_WORD_PARAGRAPH, 'paragraph_words'],
    ])('flags %s', (_name, markdown, code) => {
      expect(validateArticleRequirements(markdown, DAMAN_REQUIREMENTS))
        .toEqual(expect.arrayContaining([expect.objectContaining({ code })]))
    })

Cover optional H1, headings, blockquotes, nested lists, Sources, citations, images, fenced code, and footnotes. Count reader-facing prose only.

- [ ] **Step 2: Run the new test.**

    npm test -- src/lib/content/article-requirements.test.ts

Expected: FAIL because the validator does not exist.

- [ ] **Step 3: Implement scanner and one explicit repair.**

Use the existing Markdown lexer. Contract: optional H1, exactly three top-level unordered bullets before the first prose paragraph. Return every violation.

For article text only, run before Sources append. One full-body repair may add/shorten H1/opening summary and wrap prose, but must preserve protected topic, verified claims/sources, and section order. Reject non-stop repair before parsing. Revalidate and topic-check after every mutation.

    const violations = validateArticleRequirements(body, requirements)
    if (violations.length > 0) body = await repairArticleRequirements(body, violations)
    if (validateArticleRequirements(body, requirements).length > 0) {
      throw new Error('Article could not be generated to the approved requirements')
    }

Do not alter the current generic list-parity rule: it correctly blocks arbitrary list edits, while opening-summary repair needs a deliberate narrow exception.

- [ ] **Step 4: Test persistence, verify, and commit.**

    it('persists only compliant repaired text', async () => {
      mockWriter.mockResolvedValue(INVALID_DRAFT)
      mockRepair.mockResolvedValue(STOP_COMPLETION(COMPLIANT_DRAFT))
      await generateContentForRun(RUN_ID, client)
      expect(insertContent).toHaveBeenCalledWith(expect.objectContaining({ body: COMPLIANT_DRAFT }))
    })

    it('does not persist truncated repair', async () => {
      mockRepair.mockResolvedValue({ content: PARTIAL, finishReason: 'length' })
      await expect(generateContentForRun(RUN_ID, client)).rejects.toThrow(/requirements|truncated/i)
      expect(insertContent).not.toHaveBeenCalled()
    })

    npm test -- src/lib/content/article-requirements.test.ts src/lib/content/slop/enforce-constraints.test.ts __tests__/lib/automation/pipeline-freeform-guards.test.ts
    git add src/lib/content/article-requirements.ts src/lib/content/article-requirements.test.ts src/lib/automation/pipeline.ts src/lib/content/slop/enforce-constraints.test.ts __tests__/lib/automation/pipeline-freeform-guards.test.ts
    git commit -m "feat: enforce approved article structure before persistence"

### Task 5: Resolve Article-Text Title and Put It Inside DOCX

**Files:**
- Create: src/lib/content/article-title.ts
- Modify: src/app/api/content-feed/[id]/detail/route.ts
- Modify: src/app/api/content-feed/route.ts
- Modify: src/components/content-display/ContentDetailPanel.tsx
- Modify: src/components/content-display/DownloadDocxButton.tsx
- Modify: src/lib/export/docx.ts
- Test: src/lib/content/article-title.test.ts
- Test: src/components/content-display/DownloadDocxButton.test.tsx
- Test: src/lib/export/docx.test.ts
- Test: src/app/api/content-feed/route.test.ts

**Interfaces:**

    function resolveArticleTextTitle(input: {
      modality: string | null
      generatedTitle?: unknown
      protectedTopic?: unknown
      sourceTitle?: string | null
    }): string

    function buildArticleDocx(markdown: string, title?: string): Promise<Blob>

- [ ] **Step 1: Write failing title and DOCX tests.**

    it('uses generated evergreen title only for text', () => {
      expect(resolveArticleTextTitle({ modality: 'text', generatedTitle: OIL_UAE, sourceTitle: OPEC_EXIT }))
        .toBe(OIL_UAE)
      expect(resolveArticleTextTitle({ modality: 'video', generatedTitle: OIL_UAE, sourceTitle: OPEC_EXIT }))
        .toBe(OPEC_EXIT)
    })

    it('puts native H1 before the Word body', async () => {
      const xml = await packAndReadDocumentXml(buildArticleDocumentChildren(MARKDOWN, 'My Article'))
      expect(xml).toContain('My Article')
      expect(xml.indexOf('My Article')).toBeLessThan(xml.indexOf('First body heading'))
      expect(xml).toContain('Heading1')
    })

- [ ] **Step 2: Run focused export tests.**

    npm test -- src/lib/export/docx.test.ts src/components/content-display/DownloadDocxButton.test.tsx src/app/api/content-feed/route.test.ts

Expected: FAIL because title is sent only to filename and feed selects source title.

- [ ] **Step 3: Scope resolver to article text.**

Use generated title, then protected topic, then source title only for article text. Do not change title precedence for video, audio, or carousel. Feed/detail pass one resolved value to both filename and DOCX builder.

- [ ] **Step 4: Prepend H1 and fix filename cutoff.**

Prepend one HeadingLevel.HEADING_1 paragraph for a non-empty title. Do not alter Markdown body or duplicate a body H1. Use a 240-character slug cap excluding extension, trim a cut trailing hyphen, and retain article.docx fallback.

    const slug = normaliseTitle(title).slice(0, 240).replace(/-+$/g, '') || 'article'
    return slug + '.docx'

- [ ] **Step 5: Verify and commit.**

    expect(articleDocxFilename('a'.repeat(100))).toHaveLength(105)
    expect(articleDocxFilename('long title '.repeat(40))).not.toMatch(/-\.docx$/)
    expect(buildArticleDocx).toHaveBeenCalledWith(MARKDOWN, 'My Article')

    npm test -- src/lib/content/article-title.test.ts src/lib/export/docx.test.ts src/components/content-display/DownloadDocxButton.test.tsx src/app/api/content-feed/route.test.ts
    git add src/lib/content/article-title.ts src/lib/content/article-title.test.ts src/app/api/content-feed/[id]/detail/route.ts src/app/api/content-feed/route.ts src/components/content-display/ContentDetailPanel.tsx src/components/content-display/DownloadDocxButton.tsx src/components/content-display/DownloadDocxButton.test.tsx src/lib/export/docx.ts src/lib/export/docx.test.ts src/app/api/content-feed/route.test.ts
    git commit -m "fix: export article titles in DOCX"

### Task 6: Verify the Customer Report and Configure Daman

**Files:**
- Modify: __tests__/lib/automation/pipeline-freeform-guards.test.ts

- [ ] **Step 1: Add an oil/UAE regression fixture.**

    it('keeps evergreen topic despite OPEC-heavy sources', async () => {
      const output = await runTextPipeline({
        protectedTopic: OIL_UAE, posture: 'evergreen',
        sources: [OPEC_EXIT_SOURCE], requirements: DAMAN_REQUIREMENTS,
      })
      expect(output.title).toBe(OIL_UAE)
      expect(validateArticleRequirements(output.body, DAMAN_REQUIREMENTS)).toEqual([])
      expect(assessTopicAdherence({ protectedTopic: OIL_UAE, posture: 'evergreen', markdown: output.body }))
        .toEqual({ ok: true })
    })

- [ ] **Step 2: Run final verification.**

    npm test -- __tests__/lib/ai/research-topic.test.ts src/lib/agent/effects/handlers/__tests__/content.test.ts src/lib/agent/__tests__/tool-registry.test.ts __tests__/lib/automation/pipeline-freeform-guards.test.ts src/lib/content/article-requirements.test.ts __tests__/lib/clients/lens-writer-constraints.test.ts __tests__/integration/lens-writer-constraints.test.ts src/lib/export/docx.test.ts src/components/content-display/DownloadDocxButton.test.tsx src/app/api/content-feed/route.test.ts
    npm run build

Expected: PASS.

- [ ] **Step 3: Configure Daman in existing Brand Setup controls.**

1. Select approved Daman House Lens version.
2. Confirm 45 paragraph words, opening summary enabled, exactly 3 bullets, 35 words per bullet.
3. Set approved workspace posture to evergreen.
4. Re-approve guideline/lens so these values are snapshotted on new runs.
5. Generate the oil/UAE article. Diagnostics must show stop, guideline hash, evergreen, topic passed, and requirements passed or corrected.

- [ ] **Step 4: Roll back safely and commit.**

If behaviour regresses, set Daman posture to current_news or disable opening-summary requirement; do not delete historical runs/lens values. A code rollback restores previous behavior while diagnostics remain a no-prompt audit record.

    git add __tests__/lib/automation/pipeline-freeform-guards.test.ts docs/solutions
    git commit -m "test: cover Daman evergreen article requirements"

## Self-Review

| Requirement | Task |
|---|---|
| Topic/title fidelity and OPEC drift | 3, 5, 6 |
| 3 bullets, 35 words, 45-word paragraphs | 1, 4 |
| Guideline reaches final writer | 2 |
| Strict repair/failure policy | 4 |
| Research posture changes prompt/retrieval | 3 |
| Context/truncation diagnostics | 2 |
| DOCX title/safe filename | 5 |
| Daman configuration | 6 |

No placeholder implementation steps remain. New modules are necessary because existing modules do not own a reusable deterministic article-structure or protected-topic acceptance contract; all other changes extend existing seams.
