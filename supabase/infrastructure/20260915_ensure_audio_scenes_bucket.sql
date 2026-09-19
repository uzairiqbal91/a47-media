-- Run through an authorized infrastructure rollout; all object access uses server routes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('audio-scenes', 'audio-scenes', false, 26214400, array[
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/opus',
  'audio/L16',
  'image/jpeg',
  'image/png',
  'image/webp'
]::text[])
on conflict (id) do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
