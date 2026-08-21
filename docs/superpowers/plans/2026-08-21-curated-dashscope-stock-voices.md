# Curated DashScope Stock Voices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a curated, metadata-rich DashScope Qwen stock-voice collection to Voice Studio while retaining ILMU’s Malaysian-local voices and safe, model-specific billing.

**Architecture:** Extend the existing Voice Studio model registry into the sole stock-voice allowlist. The launch catalogue uses three ILMU voices plus 13 DashScope voices, all routed through Singapore-compatible `qwen3-tts-flash`; the browser receives only approved metadata and public preview URLs. The existing charged-generation lifecycle remains authoritative while a new DashScope WAV adapter chunks long input under its shared deadline.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Vitest, Testing Library, Supabase Storage/Postgres, ILMU TTS, DashScope Qwen3-TTS Flash.

**Spec:** `docs/superpowers/specs/2026-08-21-curated-dashscope-stock-voices-design.md`

## Global Constraints

- Scope is `/dashboard/ai-voice`; do not extend retired Story Studio, Reels/Paper Explainer, AI Avatars, or video TTS.
- Use only the 16 approved stock voices and provider-confirmed language/accent or regional-character copy; never infer ethnicity.
- DashScope launch voices all use `qwen3-tts-flash` through the Singapore/International endpoint. Do not expose instruction controls.
- ILMU remains the Bahasa Melayu, English, and Manglish stock option; DashScope acceptance tests use English only.
- The server validates the exact model/voice pair and computes limits and credits. Never trust browser price, word count, provider ID, or metadata.
- Do not enable DashScope voices until the measured DashScope Flash `wordsPerCredit` rate is committed and reflected in `docs/reference/credit-pricing.md`.
- Preserve current generation-id idempotency, private storage, output-size checks, confirmed-failure refunds, and indeterminate-debit reconciliation.
- Thread the one route deadline through every DashScope request and download; never give a chunk or retry a fresh provider budget.

---

### Task 1: Measure and lock the DashScope Flash rate

**Files:**
- Create: `scripts/measure-dashscope-stock-voice-cost.ts`
- Create: `docs/reference/dashscope-tts-pricing.md`
- Modify: `docs/reference/credit-pricing.md`
- Test: `scripts/__tests__/measure-dashscope-stock-voice-cost.test.ts`

**Interfaces:**
- Produces: a dated benchmark record with Singapore model name, UTC timestamps, request IDs, input character/word counts, output duration, total account charge, and the approved integer `wordsPerCredit`.
- Consumes: `DASHSCOPE_API_KEY`, the existing Singapore endpoint, and `synthesizeSpeech()` from `src/lib/ai/dashscope-tts.ts`.

- [ ] **Step 1: Add a failing script-level test for the benchmark payload.**

```ts
expect(buildMeasurementRuns()).toEqual([
  { voice: 'Neil', model: 'qwen3-tts-flash', text: EXPECTED_ENGLISH_TEXT },
  { voice: 'Cherry', model: 'qwen3-tts-flash', text: EXPECTED_ENGLISH_TEXT },
  { voice: 'Aiden', model: 'qwen3-tts-flash', text: EXPECTED_ENGLISH_TEXT },
])
```

- [ ] **Step 2: Run the test and verify it fails because the benchmark module does not exist.**

Run: `npx vitest run scripts/__tests__/measure-dashscope-stock-voice-cost.test.ts`

Expected: FAIL with an unresolved module error.

- [ ] **Step 3: Implement the bounded measurement script.**

```ts
export const DASHSCOPE_FLASH_MODEL = 'qwen3-tts-flash'
export const EXPECTED_ENGLISH_TEXT = 'Welcome to A47 News. Here is your daily briefing on the stories that matter most, delivered with clarity and insight.'

export function buildMeasurementRuns() {
  return ['Neil', 'Cherry', 'Aiden'].map((voice) => ({
    voice, model: DASHSCOPE_FLASH_MODEL, text: EXPECTED_ENGLISH_TEXT,
  }))
}
```

Use the existing `synthesizeSpeech({ voice, model, text, deadlineMs })` client, print only the model, voice, request ID, UTC timestamp, input characters, billable words, WAV duration, and byte size. Do not print the API key or raw provider errors. Set a single 240-second deadline for the complete three-run benchmark, and abort before starting a run when less than 30 seconds remain.

- [ ] **Step 4: Run the measurement in the production-linked DashScope account and record the result.**

Run: `npx tsx scripts/measure-dashscope-stock-voice-cost.ts`

Then use the Model Studio Singapore billing console to record the three resulting charges in `docs/reference/dashscope-tts-pricing.md`. Calculate `wordsPerCredit` from the approved commercial margin against the measured cost, document the calculation and date, and add the resulting customer rate to `docs/reference/credit-pricing.md`. The console is required because Alibaba’s public TTS documentation does not publish this account’s direct pay-as-you-go rate.

- [ ] **Step 5: Commit the benchmark artifacts separately.**

```bash
git add scripts/measure-dashscope-stock-voice-cost.ts scripts/__tests__/measure-dashscope-stock-voice-cost.test.ts docs/reference/dashscope-tts-pricing.md docs/reference/credit-pricing.md
git commit -m "docs: calibrate DashScope TTS voice pricing"
```

### Task 2: Create the approved stock-voice registry

**Files:**
- Modify: `src/lib/ai/ai-voice-models.ts`
- Test: `src/lib/ai/__tests__/ai-voice-models.test.ts`

**Interfaces:**
- Produces: `DASHSCOPE_FLASH_TTS_MODEL`, `StockVoiceProvider`, enriched `VoiceModelVoice`, `getVoiceModel()`, and `getStockVoice(modelId, voiceId)`.
- Consumes: the measured DashScope `wordsPerCredit` from Task 1.
- Used by: server page, Voice Studio, AI Voice route, and synthesis adapter.

- [ ] **Step 1: Write failing registry tests.**

```ts
expect(getStockVoice('qwen3-tts-flash', 'Neil')).toMatchObject({
  provider: 'dashscope', providerLabel: 'DashScope Qwen', gender: 'male',
  languageOrCharacter: expect.stringContaining('English'), group: 'news-documentary',
})
expect(getStockVoice('ilmu-tts-v2', 'voice_1')).toMatchObject({
  provider: 'ilmu', languageOrCharacter: expect.stringContaining('Bahasa Melayu'),
})
expect(isValidVoiceForModel('qwen3-tts-flash', 'not-in-catalogue')).toBe(false)
```

- [ ] **Step 2: Run the registry test and verify it fails.**

Run: `npx vitest run src/lib/ai/__tests__/ai-voice-models.test.ts`

Expected: FAIL because the Flash model and metadata lookup are absent.

- [ ] **Step 3: Implement the single allowlist.**

```ts
export type StockVoiceProvider = 'ilmu' | 'dashscope'
export type VoiceGroup = 'malaysian-local' | 'news-documentary' | 'warm-conversational' | 'international-character'

export interface VoiceModelVoice {
  id: string; slug: string; label: string; gender: 'male' | 'female'
  provider: StockVoiceProvider; providerLabel: string
  languageOrCharacter: string; characteristics: string
  group: VoiceGroup; bestFor: readonly [string, string]
}
```

Add `available: boolean` to `VoiceModelConfig`; `isValidVoiceModelId()` and `isValidVoiceForModel()` must reject unavailable models. Add `qwen3-tts-flash` with provider `dashscope`, a positive measured `wordsPerCredit`, `providerMaxChars: 600`, WAV output, and the 13 approved names: Neil, Arthur, Eldric Sage, Kai, Cherry, Ethan, Serena, Maia, Aiden, Andre, Jennifer, Bodega, and Sohee. Add complete metadata to all three existing ILMU voices. Keep the exact Flash provider model on every DashScope entry; do not reuse `getModelForVoice()` from `dashscope-tts.ts`, which has a broader legacy routing purpose.

- [ ] **Step 4: Run the focused registry suite.**

Run: `npx vitest run src/lib/ai/__tests__/ai-voice-models.test.ts`

Expected: PASS, including a test that every enabled voice has non-empty metadata, two tags, unique ID/slug, and a positive model rate.

- [ ] **Step 5: Commit the registry.**

```bash
git add src/lib/ai/ai-voice-models.ts src/lib/ai/__tests__/ai-voice-models.test.ts
git commit -m "feat: add curated DashScope stock voice registry"
```

### Task 3: Add bounded DashScope stock synthesis

**Files:**
- Modify: `src/lib/ai/studio-voice-synthesis.ts`
- Test: `src/lib/ai/__tests__/studio-voice-synthesis.test.ts`

**Interfaces:**
- Produces: `ResolvedStudioVoice` variants for `{ type: 'ilmu'; voiceId }`, `{ type: 'dashscope'; voiceId; model }`, and existing clone voices.
- Consumes: `getVoiceModel`, `chunkTextForTTS`, `concatenateWavBuffers`, `synthesizeSpeech`, and the route’s absolute `deadlineMs`.
- Used by: `POST /api/ai-voice`.

- [ ] **Step 1: Write failing DashScope synthesis tests.**

```ts
await synthesizeStudioVoice('Sentence. '.repeat(80), {
  type: 'dashscope', voiceId: 'Neil', model: 'qwen3-tts-flash',
}, deadlineMs)
expect(mockDashscopeSynthesis.mock.calls.every(([input]) => input.model === 'qwen3-tts-flash')).toBe(true)
expect(mockDashscopeSynthesis.mock.calls.every(([input]) => input.text.length <= 600)).toBe(true)
expect(result).toMatchObject({ extension: 'wav', contentType: 'audio/wav', providerModel: 'qwen3-tts-flash' })
```

Also cover provider abort → `TIMEOUT`, raw provider failure → `PROVIDER`, mismatched WAV formats → `INVALID_AUDIO`, and deadline exhaustion after the first chunk prevents a second provider call.

- [ ] **Step 2: Run the focused adapter test and verify it fails.**

Run: `npx vitest run src/lib/ai/__tests__/studio-voice-synthesis.test.ts`

Expected: FAIL because the DashScope Studio variant does not exist.

- [ ] **Step 3: Implement the DashScope WAV path.**

```ts
const chunks = chunkTextForTTS(text, 600)
for (const chunk of chunks) {
  if (Date.now() >= deadlineMs) throw new StudioVoiceSynthesisError('TIMEOUT')
  const result = await synthesizeSpeech({ text: chunk, voice: voice.voiceId, model: voice.model, deadlineMs })
  buffers.push(result.audioBuffer)
}
```

Reuse the clone path’s PCM validation, homogeneous-format check, running output-size check, WAV concatenation, and error redaction. Keep the caller’s absolute deadline unchanged for every request and DashScope audio-URL download.

- [ ] **Step 4: Run adapter and deadline regression tests.**

Run: `npx vitest run src/lib/ai/__tests__/studio-voice-synthesis.test.ts src/lib/ai/__tests__/ai-voice-models.test.ts`

Expected: PASS. Confirm the test observes a shrinking/propagated deadline rather than only a check before a mocked provider call.

- [ ] **Step 5: Commit the adapter.**

```bash
git add src/lib/ai/studio-voice-synthesis.ts src/lib/ai/__tests__/studio-voice-synthesis.test.ts
git commit -m "feat: synthesize curated DashScope stock voices"
```

### Task 4: Resolve stock selections and prices per model in the API

**Files:**
- Modify: `src/app/api/ai-voice/route.ts`
- Test: `src/app/api/ai-voice/__tests__/route.test.ts`

**Interfaces:**
- Consumes: `{ type: 'stock', model, voiceId }`, `getStockVoice()`, `getVoiceModel()`, and `synthesizeStudioVoice()`.
- Produces: a generation row containing the registry model, voice ID, approved label, model-derived word count, and model-derived credits.

- [ ] **Step 1: Add route tests before changing the handler.**

```ts
await POST(request({ voice: { type: 'stock', model: 'qwen3-tts-flash', voiceId: 'Neil' }, text: 'A valid script.' }))
expect(synthesizeStudioVoice).toHaveBeenCalledWith('A valid script.', {
  type: 'dashscope', voiceId: 'Neil', model: 'qwen3-tts-flash',
}, expect.any(Number))
expect(deductCredits).toHaveBeenCalledWith(expect.objectContaining({ p_amount: calculateVoiceCreditCost('qwen3-tts-flash', expect.any(Number)) }))
```

Add negative cases for `Neil` paired with the ILMU model and `voice_1` paired with DashScope; both must return 400 before insert or deduction.

- [ ] **Step 2: Run the route suite and verify it fails.**

Run: `npx vitest run src/app/api/ai-voice/__tests__/route.test.ts`

Expected: FAIL because route resolution and billing are hardcoded to ILMU stock voices.

- [ ] **Step 3: Replace ILMU-specific stock resolution with model-derived resolution.**

```ts
const stockVoice = getStockVoice(selection.model, selection.voiceId)
const modelConfig = getVoiceModel(selection.model)
if (!stockVoice || !modelConfig) return NextResponse.json({ error: 'Unknown voice selection' }, { status: 400 })
const resolvedVoice = stockVoice.provider === 'ilmu'
  ? { type: 'ilmu', voiceId: stockVoice.id }
  : { type: 'dashscope', voiceId: stockVoice.id, model: modelConfig.id }
const wordCount = billableWords(modelConfig.id, text)
const creditCost = calculateVoiceCreditCost(modelConfig.id, wordCount)
```

Use `maxCharsFor(selection.model)` for every stock model. Keep cloned voices on their existing published price and limits; no clone protocol changes are part of this feature.

- [ ] **Step 4: Run API regression tests.**

Run: `npx vitest run src/app/api/ai-voice/__tests__/route.test.ts src/app/api/ai-voice/__tests__/delete-route.test.ts`

Expected: PASS for ILMU, DashScope, clone, idempotent retry, refund, and private URL paths.

- [ ] **Step 5: Commit the API change.**

```bash
git add src/app/api/ai-voice/route.ts src/app/api/ai-voice/__tests__/route.test.ts
git commit -m "feat: bill AI Voice stock selections by provider model"
```

### Task 5: Seed and load approved preview samples

**Files:**
- Create: `scripts/seed-stock-voice-samples.ts`
- Modify: `src/app/dashboard/ai-voice/page.tsx`
- Test: `src/app/dashboard/ai-voice/page.test.tsx`

**Interfaces:**
- Produces: one public `voice_samples` row and canonical audio object per enabled stock voice.
- Produces: `VoiceWithSample[]` containing the full approved metadata plus `sampleUrl`.

- [ ] **Step 1: Write page tests for both providers’ previews and metadata.**

```ts
expect(studioProps?.stockVoices).toEqual(expect.arrayContaining([
  expect.objectContaining({ id: 'voice_1', provider: 'ilmu', sampleUrl: 'https://example/ilmu.mp3' }),
  expect.objectContaining({ id: 'Neil', provider: 'dashscope', sampleUrl: 'https://example/neil.wav' }),
]))
```

- [ ] **Step 2: Run the server-page test and verify it fails.**

Run: `npx vitest run src/app/dashboard/ai-voice/page.test.tsx`

Expected: FAIL because the page filters `voice_samples` to ILMU and builds only ILMU voices.

- [ ] **Step 3: Implement universal preview seeding and page joining.**

The seed script imports only enabled registry entries, uses the canonical English sample for DashScope and the existing BM/English/Manglish sample for ILMU, calls the appropriate provider, uploads to `voice-samples/{provider}/{slug}.{extension}`, and upserts all existing `voice_samples` columns. The page selects preview rows for `provider IN ('ilmu', 'dashscope')`, joins by `(model, voice_id)`, and never sends storage coordinates to the browser.

- [ ] **Step 4: Generate previews in staging and approve them manually.**

Run: `npx tsx scripts/seed-stock-voice-samples.ts`

Listen to all 16 previews. Confirm metadata reflects provider documentation, no DashScope preview claims Bahasa Melayu/Manglish support, and no entry has inferred ethnicity. Upload the approved set to production only after the DashScope price gate is complete.

- [ ] **Step 5: Commit page and script changes.**

```bash
git add scripts/seed-stock-voice-samples.ts src/app/dashboard/ai-voice/page.tsx src/app/dashboard/ai-voice/page.test.tsx
git commit -m "feat: load curated stock voice previews"
```

### Task 6: Build the metadata-rich stock voice picker

**Files:**
- Modify: `src/components/ai-voice/VoiceStudio.tsx`
- Test: `src/components/ai-voice/__tests__/VoiceStudio.test.tsx`

**Interfaces:**
- Consumes: enriched `VoiceWithSample`, `getVoiceModel(selection.model)`, and the current stock selection payload.
- Produces: grouped stock cards, exclusive preview playback, selected-voice summary, and model-specific character/credit display.

- [ ] **Step 1: Add interaction tests.**

```tsx
await openVoicePicker('Stock voices')
expect(screen.getByRole('heading', { name: 'News & documentary' })).toBeVisible()
expect(screen.getByText(/DashScope Qwen.*male.*English/i)).toBeVisible()
expect(screen.getByText(/Malaysian.*Bahasa Melayu/i)).toBeVisible()
await userEvent.click(screen.getByRole('button', { name: /select neil/i }))
expect(JSON.parse(lastGenerationRequest().body).voice).toEqual({ type: 'stock', model: 'qwen3-tts-flash', voiceId: 'Neil' })
```

Include tests for one preview playing at a time, the provider/description summary after selection, DashScope’s lower character limit, DashScope credit display, and one-column phone rendering.

- [ ] **Step 2: Run the component test and verify it fails.**

Run: `npx vitest run src/components/ai-voice/__tests__/VoiceStudio.test.tsx`

Expected: FAIL because stock cards only display a label and ILMU-specific pricing is hardcoded.

- [ ] **Step 3: Implement grouped, accessible stock cards.**

Use the existing Stock voices tab, but replace its flat list with group headings and cards. Keep distinct buttons for select and preview. Use editorial design tokens only: card/rule surfaces, muted metadata, rust selected state, no new raw colours. Do not add search or filters. Resolve character limit and credits from the selected model, not `ILMU_TTS_MODEL`.

- [ ] **Step 4: Run picker tests and type checking.**

Run: `npx vitest run src/components/ai-voice/__tests__/VoiceStudio.test.tsx && npx tsc --noEmit`

Expected: PASS; selected stock payload remains exactly `{ type, model, voiceId }` and clone behaviour is unchanged.

- [ ] **Step 5: Commit the picker.**

```bash
git add src/components/ai-voice/VoiceStudio.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx
git commit -m "feat: show curated stock voice metadata"
```

### Task 7: Final verification and release documentation

**Files:**
- Modify: `docs/reference/credit-pricing.md`
- Modify: `docs/superpowers/specs/2026-08-21-curated-dashscope-stock-voices-design.md`
- Test: focused suites from Tasks 2–6

**Interfaces:**
- Verifies: production-relevant catalogue, pricing, preview, provider routing, and refund contracts as one feature.

- [ ] **Step 1: Add regression assertions for the release contract.**

```ts
for (const model of Object.values(AI_VOICE_MODELS)) {
  if (model.available) expect(model.wordsPerCredit).toBeGreaterThan(0)
  for (const voice of model.voices) {
    expect(voice.characteristics.length).toBeGreaterThan(0)
    expect(voice.languageOrCharacter.length).toBeGreaterThan(0)
  }
}
```

- [ ] **Step 2: Run all focused tests.**

Run: `npx vitest run src/lib/ai/__tests__/ai-voice-models.test.ts src/lib/ai/__tests__/studio-voice-synthesis.test.ts src/app/api/ai-voice/__tests__/route.test.ts src/app/api/ai-voice/__tests__/delete-route.test.ts src/app/dashboard/ai-voice/page.test.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx`

Expected: PASS.

- [ ] **Step 3: Run static and production-build checks.**

Run: `npx tsc --noEmit && npm run build`

Expected: PASS. If the build’s prebuild manifest fetch fails from an external dependency, record that separately; do not call the feature verified until TypeScript and all focused tests pass.

- [ ] **Step 4: Perform staging acceptance.**

Generate one short English voiceover with Neil and Cherry, and one BM/Manglish voiceover with each ILMU voice. Confirm provider/model/voice labels, charged credits, private signed playback, history label snapshot, preview exclusivity, and correct refund after a safely simulated provider failure.

- [ ] **Step 5: Commit release documentation only when the measured rate is live.**

```bash
git add docs/reference/credit-pricing.md docs/superpowers/specs/2026-08-21-curated-dashscope-stock-voices-design.md
git commit -m "docs: publish DashScope stock voice pricing"
```

## Plan Self-Review

- **Spec coverage:** Tasks 1–2 cover calibration and the single curated allowlist; Task 3 covers DashScope synthesis limits and deadline propagation; Task 4 covers validation, billing, idempotency, and refunds; Task 5 covers approved previews; Task 6 covers picker information and responsive interaction; Task 7 covers documentation and end-to-end verification.
- **No silent regional assumption:** the plan routes all launch voices through the Singapore-compatible Flash model and excludes DashScope Bahasa Melayu claims/tests.
- **Type consistency:** `getStockVoice(modelId, voiceId)`, `getVoiceModel(modelId)`, and the three `ResolvedStudioVoice` variants are defined before later tasks consume them.
