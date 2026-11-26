# Local Testing Instructions for ENG-2396 / ENG-2397

## Prerequisites

Your localhost must be pointing at the staging database (per Haris's note, Vercel cron only runs on production).

## Database Migration

The migration `20261126_01_automation_variety_story_mode.sql` is documentary only (no schema changes needed). The `selection_criteria` JSON column already accepts these keys.

**Apply to staging:**
```bash
# If using Supabase CLI pointing at staging:
supabase db push --include-all

# Or apply manually in Supabase dashboard (staging project):
# Just run: SELECT 1;
```

## Feature 1: ENG-2396 — Variety (Fresh Idea Each Run)

### Via UI

1. Navigate to staging workspace automations: `http://localhost:3000/w/{workspaceId}/automations`
2. Click "New automation"
3. Select output type: **Post** or **Ad**
4. Turn on the **"Variety (fresh idea each run)"** toggle
5. Fill in instruction (e.g., "Create a daily news brief about AI developments")
6. Set schedule and save

### Via MCP (a47 namespace or a47-staging)

```typescript
// Create automation with variety
await callDynamicTool('a47-staging', 'create_automation', {
  workspace_id: '<workspace-id>',
  name: 'Test Variety Automation',
  instruction: 'Create a daily brief about tech trends',
  variety: true,
  output_type: 'post',
  schedule_type: 'daily',
  schedule_time: '09:00',
  status: 'active'
})
```

### Trigger a Run Manually

Since Vercel cron only runs on production, trigger runs manually from localhost:

```bash
# Option 1: Via drive-preview-crons script
NODE_ENV=development tsx scripts/drive-preview-crons.ts

# Option 2: Direct cron route call (needs CRON_SECRET env var)
curl -X GET http://localhost:3000/api/cron/automation \
  -H "Authorization: Bearer $CRON_SECRET"
```

### Verify Variety Behavior

1. Check the automation's last run result:
   ```bash
   # Via MCP
   get_automation_result(workspace_id, automation_id)
   ```

2. Look at `last_run_note` or the generated draft to see if the concept is fresh

3. Run it multiple times and verify concepts don't repeat (the agent gets the note: "Generate a fresh idea or episode concept for this run. Take recent runs into account and avoid repeating the same concepts.")

## Feature 2: ENG-2397 — Story Mode (Character-Driven Reels)

### Via UI

1. Navigate to staging workspace automations: `http://localhost:3000/w/{workspaceId}/automations`
2. Click "New automation"
3. Select output type: **Ad**
4. Turn on the **"Story mode (character-driven Reels)"** toggle
5. Set `ad_mode: reel` if needed (staff only)
6. Add instruction describing the story/characters (e.g., "Reed and Mara discover a hidden note in the old library")
7. **Leave product_url empty** (story mode doesn't require it)
8. Set schedule and save

### Via MCP

```typescript
// Create Reel automation with story mode
await callDynamicTool('a47-staging', 'create_automation', {
  workspace_id: '<workspace-id>',
  name: 'Story Mode Reel',
  instruction: 'Characters: Reed and Mara explore the haunted castle. Act out the story on screen.',
  story_mode: true,
  output_type: 'ad',
  ad_mode: 'reel',  // Staff only
  product_url: '',  // Optional with story mode
  template: 'motion',
  duration_sec: 15,
  confirm_spend: true,
  schedule_type: 'daily',
  status: 'active'
})
```

### Trigger a Run

Same as above:

```bash
NODE_ENV=development tsx scripts/drive-preview-crons.ts
```

### Verify Story Mode Behavior

1. Check that the automation runs even without a product_url
2. Verify the generated video uses brand characters, voices, and photos
3. Confirm characters act out the story on screen (not just static shots)
4. Check the automation result:
   ```bash
   get_automation_result(workspace_id, automation_id)
   ```

## Combined Testing

You can enable **both** variety and story_mode on the same automation:

```typescript
await callDynamicTool('a47-staging', 'create_automation', {
  workspace_id: '<workspace-id>',
  name: 'Variety + Story Mode',
  instruction: 'Daily character-driven story Reel',
  variety: true,
  story_mode: true,
  output_type: 'ad',
  ad_mode: 'reel',
  confirm_spend: true,
  schedule_type: 'daily'
})
```

## Expected Results

### ENG-2396 (Variety)
- Each run generates a different concept/episode
- Recent run concepts are taken into account
- No exact repetition of ideas across runs

### ENG-2397 (Story Mode)
- Ad automations run successfully without product_url when story_mode is on
- Generated videos use brand's saved characters, voices, and photos
- Characters visibly act out the story on screen (not static)
- Follows the automation instruction for story beats

## Troubleshooting

If runs don't start:
1. Check staging database connection
2. Verify workspace has usage credits
3. Check automation status is "active"
4. Look at `last_run_note` for error messages
5. Check automation bell notifications in the workspace

## Environment Variables Needed

```bash
# For drive-preview-crons.ts
DATABASE_URL=<staging-postgres-url>
SUPABASE_URL=<staging-supabase-url>
SUPABASE_SERVICE_ROLE_KEY=<staging-service-key>

# For direct cron route
CRON_SECRET=<your-cron-secret>
```

## CI/Tests

After merging to staging, CI will run:
- TypeScript compilation check
- Lint checks
- Unit tests for automation tools
- Integration tests for the full flow

The PR includes updates to:
- MCP tool schemas (clear documentation for variety and story_mode)
- Automation create/update logic
- UI toggles with helpful descriptions
- Agent runner to pass variety flag
- Ad automation runner to skip product page requirement for story mode
