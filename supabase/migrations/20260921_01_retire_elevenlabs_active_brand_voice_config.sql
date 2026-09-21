-- Retire only active ElevenLabs/legacy narration selections.
-- Historical catalogue rows, generated media, audio metadata, and schema remain intact.

update public.brand_kits as bk
set video_config = coalesce(bk.video_config, '{}'::jsonb) - 'voiceSlug' - 'voiceSource'
where (bk.video_config ? 'voiceSlug')
  and (
    coalesce(bk.video_config->>'voiceSource', 'video_voices') = 'video_voices'
    or exists (
      select 1
      from public.voice_samples as vs
      where vs.slug = bk.video_config->>'voiceSlug'
        and vs.provider = 'elevenlabs'
    )
  );
