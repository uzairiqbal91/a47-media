# Curated DashScope Stock Voices for Voice Studio

**Status:** Approved design  
**Date:** 2026-08-21  
**Scope:** `/dashboard/ai-voice` only

## Goal

Give Voice Studio a small, quality-controlled collection of DashScope Qwen stock voices alongside the three existing ILMU Malaysian voices. Help people choose confidently by showing concise, provider-backed voice information and an audio preview.

This is not a provider catalogue browser. Only A47-approved voices appear.

## Product decisions

1. The launch catalogue contains 16 stock voices: three ILMU and 13 DashScope Qwen voices.
2. The catalogue is code-managed. Adding or removing a voice requires a code change and preview-quality review; it does not require an admin interface.
3. Every stock voice has the same visible metadata: provider, gender, provider-confirmed language/accent or regional character, a short characteristics sentence, two A47 “Best for” tags, and a preview.
4. Do not show or infer ethnicity. “Language/accent” and “regional character” must be supported by the provider’s documentation or its supplied description.
5. The picker groups stock voices as Malaysian-local, News & documentary, Warm & conversational, and International character.
6. The picker remains separate from the user’s cloned voices. A user chooses between **Stock voices** and **My voices**.
7. DashScope stock voices receive their own price. They do not launch until an approved, measured `wordsPerCredit` rate is configured for the DashScope model used by the catalogue.

## Launch catalogue

| Group | Provider | Voices | Provider-backed characteristics |
|---|---|---|---|
| Malaysian-local | ILMU TTS v2 | Malaysian Female; Malaysian Male; Malaysian Male — Light | Bahasa Melayu, English, and code-switched Manglish; respective female/male and lighter-tone distinctions |
| News & documentary | DashScope Qwen | Neil, Arthur, Eldric Sage, Kai | Professional anchor; time-worn storyteller; calm wise elder; soothing |
| Warm & conversational | DashScope Qwen | Cherry, Ethan, Serena, Maia | Friendly/natural; warm/energetic; gentle; intellectual/gentle |
| International character | DashScope Qwen | Aiden, Andre, Jennifer, Bodega, Sohee | American-English character; magnetic/steady; cinematic American-English character; Spanish character; warm Korean character |

The user-facing wording is a short, factual rendering of the provider’s descriptions. A47 tags such as `News`, `Explainers`, `Storytelling`, or `Conversational` are editorial guidance and are clearly not presented as provider claims.

## Picker experience

The composer’s current Voice control opens a focused picker. The desktop picker uses two columns where space permits; it uses one column on phones.

The picker has two tabs:

- **Stock voices** opens by default. It displays the four groups in order, with no search or filters in version one.
- **My voices** retains the existing clone library, clone creation, lifecycle status, rename, delete, and previews.

Each stock card contains:

- Voice name and a separate play/pause control.
- Provider label: `ILMU` or `DashScope Qwen`.
- Gender.
- Provider-confirmed language/accent or regional character.
- One characteristics sentence.
- Two short A47 “Best for” tags.
- Selected state.

Only one preview plays at a time across stock and cloned voices. Selecting a card returns focus to the composer. The closed Voice control shows the voice name, provider, and one-line description.

## Catalogue and preview architecture

Extend the existing AI Voice model registry into the sole allowlist for the Voice Studio stock catalogue. It must represent:

- Provider (`ilmu` or `dashscope`) and human-readable provider label.
- Provider model and whether it supports delivery instructions.
- Provider request limit, measured synthesis budget, output format, and model-specific pricing configuration.
- Per-voice identifier, stable slug, label, gender, language/accent-or-character string, characteristics, group, and best-for tags.

The registry is the server-side security allowlist and the source of user-visible metadata. It is not populated from a browser request or a provider API response.

`voice_samples` remains the public preview-object registry. The page loads preview URLs in one query for both providers, joins them to the code-managed catalogue by voice ID, and sends only the public preview URL and approved metadata to the browser. Provider credentials, provider error bodies, and storage coordinates remain server-only.

A checked-in preview seeding script generates the canonical sample for each approved voice, uploads it to the existing `voice-samples` bucket, and upserts its metadata. A human must listen to every preview before that voice’s catalogue entry is enabled.

### DashScope deployment constraint

Voice Studio currently calls the DashScope International/Singapore endpoint. Alibaba’s current regional documentation lists both `qwen3-tts-flash` (stable alias for `qwen3-tts-flash-2025-11-27`) and `qwen3-tts-instruct-flash` for Singapore offline Qwen3-TTS. The launch deliberately uses exactly `qwen3-tts-flash`: all 13 chosen voices support it, and one model gives the catalogue one pricing rate, input cap, audio format, and preview-generation path. Version one does not expose delivery-instruction controls.

The selected 13 names are all listed against the non-real-time Flash model in Alibaba’s voice list. This removes regional model ambiguity and gives the whole DashScope collection one pricing rate, input cap, audio format, and preview-generation path.

## Generation, limits, and billing

The browser continues to send the existing stable stock selection shape:

```ts
{ type: 'stock', model: string, voiceId: string }
```

The API validates that the exact model/voice pair exists in the registry before it inserts a generation row or deducts credits.

- **ILMU:** retains the existing MP3 synthesis path and its existing rate.
- **DashScope:** uses the existing DashScope Qwen synthesis client with `qwen3-tts-flash`. Its response is WAV.
- **DashScope request limit:** a long Studio script is safely split at sentence boundaries into provider-valid chunks, each chunk is synthesized under the shared route deadline, and WAV chunks are joined before private storage upload. Output-size and timeout protection matches the clone path.

Credit math is computed from the selected model on both client and server. The server never trusts a client word count or client price.

### DashScope price launch gate

DashScope cannot be exposed in production with a guessed or copied ILMU rate. Before enabling the DashScope catalogue:

1. Run fixed, representative English scripts through approved DashScope voices and record the full request count, generated audio duration, and total bill.
2. Record actual Model Studio charges and generated audio duration for each request in a dated internal pricing note.
3. Choose and approve the single DashScope Flash `wordsPerCredit` rate from those measurements and A47’s commercial margin policy.
4. Store the approved rate in the model registry and add an automated test that every enabled model has a positive rate.

No DashScope model is marked available until all four steps are complete. The picker and API validation share the same availability flag, so a price configuration omission fails closed rather than creating an unpriced generation path.

Every generated voiceover retains its model, provider-native voice ID, label snapshot, charged word count, charged credits, output format, and completion status. Past generations remain readable if a catalogue voice is later retired.

## Failure behaviour

All validation occurs before a charge. Existing idempotency, private output storage, and refund behaviour remain unchanged.

- Unknown provider/model/voice combinations fail before spending credits.
- Confirmed DashScope synthesis, assembly, storage, and timeout failures record a failed generation and refund the stored charge through the existing safe path.
- An indeterminate debit is retained for reconciliation; the product does not promise a refund it cannot establish safely.
- A missing or failed preview does not block generation, but it prevents that voice from being enabled in the curated catalogue release.

## Verification

Automated tests cover:

1. Every enabled voice has complete approved metadata, a unique stable ID/slug, a known model, and a preview row.
2. Unknown, disabled, and mismatched model/voice pairs are rejected before generation or billing.
3. Per-model character limits, credit calculations, DashScope chunking, WAV joining, output-size protection, and deadline handling.
4. Successful DashScope generation persists the correct model, voice ID, label snapshot, output format, and signed private URL.
5. Confirmed failure refunds exactly the stored credit charge; indeterminate debits remain traceable.
6. The picker renders metadata for ILMU and DashScope, supports preview and selection, prevents simultaneous playback, and remains usable on phone layouts.

Manual staging acceptance covers every launch voice with the canonical preview text and an English generation check. ILMU alone receives Bahasa Melayu and Manglish checks, because it is the Malaysian-local option. A voice is removed from the catalogue if its preview or generated output is not clear and natural enough for editorial voiceover.

## Pricing research notes — 2026-08-21

Alibaba’s public documentation confirms which Qwen3-TTS models and voices are available, but it does not publish a direct pay-as-you-go per-character or per-word price for this API surface. Its Model Studio resource-plan guide directs customers to the Model Studio console for the complete model list and account pricing. The pricing gate above is therefore intentional: it uses the account’s actual Singapore-region billing result rather than an unrelated Alibaba product rate or an assumed conversion.

- [Speech synthesis models](https://help.aliyun.com/en/model-studio/tts-model/) — confirms Qwen3-TTS Flash and Instruct capabilities, and the language sets.
- [Non-real-time speech synthesis](https://help.aliyun.com/en/model-studio/non-realtime-tts-user-guide) — lists the supported Qwen3-TTS Flash and Instruct models for Singapore.
- [Qwen-TTS voice list](https://help.aliyun.com/en/model-studio/qwen-tts-voice-list) — provider descriptions, genders, supported languages, and model compatibility for each selected voice.
- [Model Studio resource plans](https://help.aliyun.com/en/model-studio/savings-plan-and-resource-package) — confirms the Singapore Qwen3-TTS Flash offering and that the complete price information is available in the Model Studio console.

## Out of scope

- A full DashScope catalogue browser or automatic provider syncing.
- An admin UI for catalogue management.
- User-adjustable delivery controls.
- Changes to video, retired Story Studio/Reels/Avatars, or other TTS surfaces.
- Inferring ethnicity or demographic attributes from a voice.
