# Creator video social posting (ENG-1136)

## Enable on staging

1. Confirm the deployment uses the staging Supabase project using the [preview smoke-test runbook](preview-smoke-test.md). Apply `supabase/migrations/20261009_03_creator_video_social.sql` before enabling the feature. It adds private owner drafts, durable channel attempts, an atomic service-only claim RPC and an in-flight deletion guard; it does not create public media access.
2. Verify the existing private `ai_videos` bucket, Supabase service credentials, `POSTFORME_API_KEY`, `POSTFORME_WEBHOOK_SECRET`, `CRON_SECRET` and social OAuth callback configuration belong to the intended staging environment. Keep provider credentials server-side. Connect personal test accounts through the existing Connections flow. Confirm the provider webhook for those accounts reaches this deployment's `/api/social/webhook`; do not redirect a production webhook to a preview.
3. Set `NEXT_PUBLIC_CREATOR_SOCIAL_POSTING=true` in the staging build environment and rebuild. The default is false. The existing New Direction library and its design tokens supply the cards and dialog frame.
4. Run `npm run build`. Its existing build hook stages FFmpeg; `next.config.js` explicitly includes the staged binary for `/api/ai-videos/[id]/social/crop`. Check that the deployed crop function contains `node_modules/showcase-ffmpeg/ffmpeg` and supports its 300-second function duration. Cropping is CPU processing of existing media, with a 100 MB input, 50 MB output, three-minute duration and 4K source limit; it does not submit AI generation or debit credits.
5. Preview deployments do not receive Vercel cron ticks. After confirming the staging target, run `npm run preview:crons -- https://<preview-url> --only /api/cron/poll-postforme-posts --watch` using the matching preview `CRON_SECRET`. Webhooks and this authenticated reconciliation route settle posts even when the posting flag is disabled.

## Review and smoke test

Use personal test accounts and a completed personal AI video. Posting can create real social posts; agree the test content and destinations with the account owner before submitting. Workspace videos, avatar videos, generation previews and unfinished videos are ineligible.

- Open a video from the Library. Save a caption, selected channels and destination settings to drafts; reload and confirm persistence. Upload an owned cover or choose a video frame. For a landscape source, create the vertical version and verify the original remains playable.
- Disconnect a destination, save and follow Connect. OAuth should return to `/dashboard/library?postVideo=<generation-id>` with the saved draft reopened, including an item older than the first page. Returning from OAuth must not submit a post.
- Submit to the agreed destinations. The dialog and Library must show Posting until a matching provider result confirms success. View appears only when the confirmed result includes a safe destination URL. Provider acceptance or an aggregate processed status alone must not show Live.
- Verify duplicate clicks claim each channel once. Simulate a partial failure with a test provider response; retry only failed destinations and preserve completed ones. An unknown transport outcome stays pending for reconciliation, so retry cannot create a second live post.
- Verify owner isolation and external-user rejection. A second user must not read drafts, claim posts or access another user's cover/crop. Browser-readable post summaries exclude provider IDs and immutable account/media payloads.
- Verify deletion returns 409 while a channel is uploading and leaves the video intact. Once every attempt is terminal, normal deletion may proceed.
- Check the composer and success states at phone, 777-pixel tablet and desktop widths, keyboard close/focus return, and the Posted / Not posted / Drafts filters.

## Rollback and scope

Set `NEXT_PUBLIC_CREATOR_SOCIAL_POSTING=false` and rebuild to hide entry points and stop new social/crop submissions. Keep the migration, webhook and reconciliation in place until in-flight attempts settle. Do not delete uploading records or manually retry uncertain attempts; investigate the captured attempt/account in the provider first.

The copy-link/share-link public visitor journey is deferred to ENG-1203. This change only supports authenticated creator posting and the phone fallback's local media file/caption; it does not add public visitor routes or public Supabase access. Live provider/OAuth smoke testing remains a staging review step.
