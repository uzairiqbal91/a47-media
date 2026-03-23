/**
 * Quick cleanup — delete all ai_video_generations rows for stress test users.
 * Run before a fresh stress test to get clean counts.
 *
 * Usage:
 *   NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/stress-test/cleanup-test-videos.js
 */

const { createClient } = require('@supabase/supabase-js');

const client = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const TEST_PATTERN = /^stress-test-\d+@a47-test\.local$/;

(async () => {
  // Get test user IDs
  const { data: authUsers } = await client.auth.admin.listUsers({ perPage: 100 });
  const testUserIds = (authUsers?.users || [])
    .filter(u => u.email?.match(TEST_PATTERN))
    .map(u => u.id);

  console.log(`Found ${testUserIds.length} test users`);

  if (testUserIds.length === 0) {
    console.log('No test users found. Nothing to clean up.');
    process.exit(0);
  }

  // Count existing rows
  const { count } = await client
    .from('ai_video_generations')
    .select('id', { count: 'exact', head: true })
    .in('publisher_id', testUserIds);

  console.log(`Found ${count} test video rows to delete`);

  if (count === 0) {
    console.log('Nothing to clean up.');
    process.exit(0);
  }

  // Delete
  const { error } = await client
    .from('ai_video_generations')
    .delete()
    .in('publisher_id', testUserIds);

  if (error) {
    console.error('Delete failed:', error.message);
    process.exit(1);
  }

  console.log(`Deleted ${count} test video rows. Ready for fresh run.`);
})();
