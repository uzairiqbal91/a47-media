# DashScope Voice-Enrolment Migration Design

## Objective

Move **new** Voice Studio clone creation away from DashScope's retiring
`qwen-voice-enrollment` service before its stated 10 October 2026 retirement,
without interrupting existing Qwen3 clones, weakening recording privacy, or
changing a user's charge before a provider voice is genuinely ready.

## Evidence and scope

- Alibaba Cloud's [model decommissioning policy](https://help.aliyun.com/en/model-studio/model-depreciation)
  lists `qwen-voice-enrollment` as retiring on 10 October 2026. It does not list
  `qwen3-tts-vc-2026-01-22` for retirement at the time of this design.
- Alibaba's [voice cloning guide](https://help.aliyun.com/en/model-studio/voice-cloning-user-guide)
  identifies Qwen-Audio TTS as the replacement family. Its
  [HTTP API guide](https://help.aliyun.com/en/model-studio/voice-clone-design-http-api)
  documents the replacement management service as `voice-enrollment`.
- This change is limited to supported AI Voice. It must not expose or extend any
  retired Story Studio, Reels, or Avatar surface.

## Decisions

1. New clones will target `qwen-audio-3.0-tts-flash` through the replacement
   `voice-enrollment` management API, subject to the compatibility and cost gate
   below. The clone's provider voice ID is bound to this synthesis model.
2. Existing rows remain on their stored `qwen3-tts-vc-2026-01-22` model and use
   the legacy management/synthesis protocol. There is no automatic re-enrolment,
   re-use of a recording, or new charge for an existing clone.
3. A clone receives its final credit charge only after the provider's status is
   `OK`. A provider status of `DEPLOYING` remains a normal `registering` state;
   a rejected/missing voice releases the reservation.
4. The app will store an explicit provider adapter (`qwen_tts_legacy` or
   `qwen_audio`) alongside the existing DashScope voice ID and model. It will not
   infer the management API from a model-name prefix.
5. The existing private `voice-clone-samples` bucket stays private. No permanent
   public clone recordings are permitted. The rollout is blocked until a paid
   sandbox proof shows that DashScope can fetch a short-lived Supabase signed URL
   and that it is not retained or exposed by the application. If that proof fails,
   do not switch providers; choose a separately reviewed, temporary delivery
   mechanism with equivalent access controls.
6. New-clone pricing is a deployment gate, not a guess. The team will measure the
   Singapore tenant's actual provider charge, expected creation volume, and the
   current 5-credit policy before enabling the new adapter. An approved credit
   amount is then stored as the billed amount for each clone attempt.

## User experience

- Creating a new clone continues to show one pending library card. It changes to
  ready only after the provider confirms `OK`.
- The form asks for the language spoken in the recording (initially English or
  Bahasa Melayu) and sends only the matching Qwen-Audio language hint. It does
  not infer ethnicity, nationality, or spoken language from a person or audio.
- Existing Qwen3 clones retain their names, audio output, usage history, and
  deletion behaviour. A user may choose to create a separate new clone later;
  that is never represented as an automatic upgrade.

## Release and rollback

- Ship the data schema and both adapters before changing the creation default.
- Enable Qwen-Audio creation behind a server-side flag after the compatibility,
  privacy, and pricing gates pass in staging.
- Rollback changes only the creation flag. Ready Qwen-Audio clones continue using
  their stored adapter; the legacy adapter remains available until all legacy
  rows are gone and Alibaba's lifecycle date has passed.
