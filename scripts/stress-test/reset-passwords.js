const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');

const client = createClient(
  'https://cfsktcwxalknmohpuocg.supabase.co',
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const users = JSON.parse(fs.readFileSync('scripts/stress-test/test-users.json', 'utf-8'));
const PATTERN = /^stress-test-\d+@a47-test\.local$/;

(async () => {
  let ok = 0, skip = 0;
  for (const u of users) {
    if (!PATTERN.test(u.email)) {
      console.log('SKIPPED non-test user:', u.email);
      skip++;
      continue;
    }
    const { error } = await client.auth.admin.updateUserById(u.userId, { password: 'StressTest2026!' });
    if (error) { console.error(u.email, error.message); skip++; }
    else ok++;
  }
  console.log('Done. Reset:', ok, 'Skipped:', skip);
})();
