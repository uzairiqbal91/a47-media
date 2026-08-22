# Fix Qwen-Audio Voice Cloning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Qwen-Audio clone adapter accept supported browser samples, preserve actionable provider rejection metadata, and synthesize cloned speech through Alibaba's documented Qwen-Audio endpoint without weakening private-sample or credit safety.

**Architecture:** Keep the existing dual-adapter design and lifecycle ledger. Extend only the Qwen-Audio branch: normalize browser audio to a documented input format, opt into provider preprocessing, retain allowlisted rejection metadata, and route synthesis through `SpeechSynthesizer` with a strict HTTPS output-host boundary. Legacy clone creation and synthesis keep their current defaults.

**Tech Stack:** Next.js 16, React 19, TypeScript, Vitest, Supabase Storage, DashScope Qwen-Audio HTTP APIs.

**Spec:** `docs/superpowers/specs/2026-08-21-dashscope-voice-enrollment-migration-design.md`

## Global Constraints

- Existing `qwen_tts_legacy` rows and request bodies must remain unchanged.
- The private `voice-clone-samples` bucket must remain private; provider URLs expire within ten minutes.
- A Qwen-Audio clone is charged only after provider status `OK`; existing reservation/refund RPCs remain unchanged.
- Provider messages, signed URLs, object paths, voice IDs, and API keys must never reach browser responses or ordinary logs.
- `QWEN_AUDIO_VOICE_CLONING_ENABLED` remains `false` outside the controlled verification environment until the complete staging gate passes.
- No new runtime dependency and no server-side FFmpeg; Vercel does not provide FFmpeg.

---

### Task 1: Preserve safe provider rejection metadata and enable Qwen-Audio preprocessing

**Files:**
- Modify: `src/lib/ai/dashscope-tts.ts`
- Modify: `src/lib/ai/dashscope-qwen-audio-voice-clones.ts`
- Modify: `src/app/api/voices/route.ts`
- Test: `src/lib/ai/__tests__/dashscope-qwen-audio-voice-clones.test.ts`
- Test: `src/app/api/voices/__tests__/route.test.ts`

**Interfaces:**
- Extend `DashScopeVoiceCloneError` with optional sanitized `providerCode` and `requestId` fields.
- `registerQwenAudioVoice()` keeps its current input and return types.
- Browser and database error contracts remain unchanged; only server diagnostics gain metadata.

- [ ] **Step 1: Write failing adapter tests for safe metadata and preprocessing fields**

Add assertions that registration sends the documented controls:

```ts
input: {
  action: 'create_voice',
  target_model: 'qwen-audio-3.0-tts-flash',
  prefix: 'a47Ab12Cd3',
  url: 'https://storage.example/sample.wav?token=private-token',
  language_hints: ['ms'],
  max_prompt_audio_length: 20,
  enable_preprocess: true,
  enable_volume_normalization: 'false',
}
```

For a structured `400` response, assert that `InvalidParameter.AudioUrl` and the request ID are retained while the raw message and signed URL are absent from the error string and fields.

- [ ] **Step 2: Run the focused tests and verify failure**

Run:

```bash
npx vitest run src/lib/ai/__tests__/dashscope-qwen-audio-voice-clones.test.ts src/app/api/voices/__tests__/route.test.ts
```

Expected: FAIL because registration omits preprocessing controls and the error drops provider code/request ID.

- [ ] **Step 3: Implement allowlisted metadata extraction**

Accept only provider codes matching `/^[A-Za-z0-9_.-]{1,100}$/` and request IDs matching `/^[A-Za-z0-9-]{1,100}$/`. Never retain the response message. Attach the sanitized values to `DashScopeVoiceCloneError` and add the three documented preprocessing fields to Qwen-Audio registration.

- [ ] **Step 4: Add structured server-only rejection logging**

In the Qwen-Audio registration catch path, log only:

```ts
console.error('[voices] provider registration failed', {
  code: providerError.code,
  providerCode: providerError.providerCode ?? null,
  requestId: providerError.requestId ?? null,
  status: providerError.status ?? null,
})
```

Keep `error_code = 'validation'` and `error_message = 'provider_rejected_sample'` unchanged so lifecycle RPC comparisons and browser-safe mapping do not change.

- [ ] **Step 5: Run the focused tests and verify pass**

Run the Task 1 Vitest command. Expected: PASS with no signed URL or raw provider message in snapshots/output.

---

### Task 2: Route Qwen-Audio synthesis through the documented endpoint and WAV contract

**Files:**
- Modify: `src/lib/ai/dashscope-tts.ts`
- Modify: `src/lib/ai/dashscope-qwen-audio-voice-clones.ts`
- Test: `src/lib/ai/__tests__/dashscope-voice-clone.test.ts`
- Test: `src/lib/ai/__tests__/dashscope-qwen-audio-voice-clones.test.ts`
- Test: `src/lib/ai/__tests__/studio-voice-synthesis.test.ts`

**Interfaces:**
- Extend `synthesizeCloneSpeech()` with optional `endpoint`, `format`, `sampleRate`, and `prepareAudioUrl` arguments; all defaults preserve legacy behavior.
- Add a Qwen-only URL resolver that returns an HTTPS URL or `null`.

- [ ] **Step 1: Write failing endpoint, payload, and URL-security tests**

Assert that Qwen-Audio synthesis uses:

```ts
`${baseUrl}/services/audio/tts/SpeechSynthesizer`
```

and sends:

```ts
input: {
  text: 'Selamat pagi',
  voice: 'voice-1',
  format: 'wav',
  sample_rate: 24000,
}
```

Add cases proving that an exact configured Singapore OSS host returned as `http:` is upgraded to `https:` before download, while lookalike hosts, credentials, ports, and non-HTTP schemes are rejected before fetch.

- [ ] **Step 2: Run the focused tests and verify failure**

Run:

```bash
npx vitest run src/lib/ai/__tests__/dashscope-voice-clone.test.ts src/lib/ai/__tests__/dashscope-qwen-audio-voice-clones.test.ts src/lib/ai/__tests__/studio-voice-synthesis.test.ts
```

Expected: FAIL because Qwen-Audio currently uses the legacy multimodal endpoint, omits WAV parameters, and cannot safely consume the provider's HTTP result URL.

- [ ] **Step 3: Add backward-compatible transport overrides**

Make `synthesizeTTS()` use the caller endpoint when provided and apply `prepareAudioUrl` before downloading. Legacy calls omit both values and continue using `DASHSCOPE_ENDPOINT` and the original URL behavior.

- [ ] **Step 4: Implement the Qwen-Audio synthesis contract**

Derive `speechSynthesisEndpoint` from the already validated `DASHSCOPE_BASE_URL`. Pass `format: 'wav'`, `sampleRate: 24000`, and an exact-host resolver that upgrades only `http:` to `https:`. Continue validating the downloaded bytes with `parsePcmWav()`.

- [ ] **Step 5: Run the focused tests and verify pass**

Run the Task 2 Vitest command. Expected: PASS for both adapters; legacy request snapshots remain byte-for-byte equivalent.

---

### Task 3: Normalize unsupported browser audio without rewriting valid uploads

**Files:**
- Create: `src/lib/audio/browser-pcm-wav.ts`
- Create: `src/lib/audio/__tests__/browser-pcm-wav.test.ts`
- Modify: `src/components/ai-voice/VoiceCloneSheet.tsx`
- Modify: `src/components/ai-voice/__tests__/VoiceStudio.test.tsx`

**Interfaces:**
- Produce `inspectBrowserVoiceSample(file: File): Promise<{ durationSeconds: number }>` for documented WAV/MP3/M4A uploads.
- Produce `normalizeBrowserVoiceSample(file: File): Promise<{ file: File; durationSeconds: number }>` for MediaRecorder output and uploaded WebM.
- Normalized output is mono, 24 kHz, 16-bit PCM WAV named from the original basename.

- [ ] **Step 1: Write failing pure WAV-encoder tests**

Test RIFF/WAVE headers, mono interleaving, 24 kHz metadata, signed 16-bit clipping, duration calculation, and output size for deterministic Float32 samples. Keep Web Audio decoding behind an injectable browser boundary so the encoder is testable in Vitest.

- [ ] **Step 2: Run the focused test and verify failure**

Run:

```bash
npx vitest run src/lib/audio/__tests__/browser-pcm-wav.test.ts src/components/ai-voice/__tests__/VoiceStudio.test.tsx
```

Expected: FAIL because browser normalization does not exist and recordings remain WebM/MP4.

- [ ] **Step 3: Implement browser decoding, mono mixing, resampling, and PCM encoding**

Use `AudioContext.decodeAudioData()` and `OfflineAudioContext(1, frameCount, 24000)`. Average input channels into one channel before rendering, encode signed 16-bit little-endian PCM, and reject decoded durations outside 10–60 seconds before upload.

- [ ] **Step 4: Normalize only unsupported paths before review**

Normalize every MediaRecorder result and uploaded WebM before accepting the sample. Preserve uploaded WAV, MP3, and M4A bytes exactly, but decode them once to measure and enforce the 10–60 second duration. Show a single actionable error when the browser cannot decode the file; do not send AAC directly. This avoids changing legacy clone quality or upload semantics while preventing unsupported WebM from reaching Qwen-Audio.

- [ ] **Step 5: Run the focused tests and verify pass**

Run the Task 3 Vitest command. Expected: PASS; recordings and WebM submit as `audio/wav`, documented uploads retain their MIME type, and every path submits a measured `sample_duration_seconds`.

---

### Task 4: Complete controlled rollout verification and documentation

**Files:**
- Modify: `docs/reference/dashscope-qwen-audio-voice-cloning-pilot.md`
- Modify: `docs/runbooks/qwen-audio-voice-clone-operations.md`
- Modify: `.env.example`

**Interfaces:**
- Deployment setting: `DASHSCOPE_QWEN_AUDIO_OUTPUT_HOST=dashscope-result-sgp.oss-ap-southeast-1.aliyuncs.com`.
- Creation flag remains the existing `QWEN_AUDIO_VOICE_CLONING_ENABLED` switch.

- [ ] **Step 1: Run all focused voice suites**

Run:

```bash
npx vitest run src/lib/ai/__tests__/dashscope-voice-clone.test.ts src/lib/ai/__tests__/dashscope-qwen-audio-voice-clones.test.ts src/lib/ai/__tests__/voice-clones.test.ts src/lib/ai/__tests__/studio-voice-synthesis.test.ts src/app/api/voices/__tests__/route.test.ts src/app/api/voices/__tests__/refresh-route.test.ts src/components/ai-voice/__tests__/VoiceStudio.test.tsx src/lib/audio/__tests__/browser-pcm-wav.test.ts
```

Expected: PASS.

- [ ] **Step 2: Run build verification**

Run:

```bash
npm run build
```

Expected: PASS, including the manifest prebuild.

- [ ] **Step 3: Configure only the controlled verification environment**

Set the exact observed Singapore OSS output host. Keep `QWEN_AUDIO_VOICE_CLONING_ENABLED=false` in production while staging verification runs.

- [ ] **Step 4: Execute the documented end-to-end pilot**

With a disposable consented 10–20 second sample, verify create → `DEPLOYING` → `OK` → WAV synthesis → provider deletion → private-object deletion. Record only host/path class, request-ID presence or redacted IDs, timing, HTTP statuses, and billed units—never URLs, object paths, voice IDs, or recordings.

- [ ] **Step 5: Record GO/NO-GO and enable only after approval**

Update the pilot record with actual evidence and a named pricing decision. Enable creation only after every gate is complete; rollback remains setting `QWEN_AUDIO_VOICE_CLONING_ENABLED=false` without schema or row mutation.

## Self-review

- **Spec coverage:** private storage, dual adapters, asynchronous readiness, deletion, synthesis, billing boundaries, and rollback are covered.
- **No placeholders:** every implementation task has explicit files, interfaces, failing tests, commands, and pass criteria.
- **Type consistency:** `providerCode`, `requestId`, `prepareAudioUrl`, and `normalizeBrowserVoiceSample` have one definition and one consumer contract each.
- **Blast radius:** shared synthesis changes are optional arguments with legacy defaults; documented WAV/MP3/M4A uploads retain their bytes; database schema and billing RPCs are untouched.
- **Deferred:** automatic content-policy interpretation and user-facing provider-code mapping remain out of scope because provider messages may contain sensitive URLs or content.
