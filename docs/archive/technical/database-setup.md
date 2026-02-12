# Database Setup Guide

## Format Specs Table Population

The `format_specs` table needs to be populated with the standard content format specifications before the Create pipeline can work.

### Steps to Populate:

1. **Open Supabase SQL Editor**
   - Go to https://supabase.com/dashboard/project/cfsktcwxalknmohpuocg
   - Navigate to: SQL Editor (left sidebar)
   - Click "New query"

2. **Run the SQL Script**
   - Copy the entire contents of `docs/populate_format_specs.sql`
   - Paste into the SQL editor
   - Click "Run" or press Cmd/Ctrl + Enter

3. **Verify Installation**
   - You should see 14 rows inserted (5 video, 3 audio, 4 text, 3 graphic formats)
   - Check the table:
   ```sql
   SELECT format, spec_name, is_active FROM format_specs ORDER BY format, spec_name;
   ```

### Format Specifications Included:

#### Video (5 formats)
- 30 Second Short (TikTok/Reels)
- 60 Second Short (TikTok/Reels)
- 90 Second Extended (Multi-platform)
- 1-3 Minute Video (YouTube/LinkedIn)
- Long-form (3+ min) (YouTube)

#### Audio (3 formats)
- Short Audio (<3 min)
- Long Audio (3-10 min)
- Podcast (2-host)

#### Text (4 formats)
- Tweet Thread (8 tweets)
- Tweet Thread (15 tweets)
- Short Article (500-800 words)
- Long Article (1500-2500 words)

#### Graphic (3 formats)
- Single-Page Graphic
- Carousel (5-7 slides)
- Infographic

### Troubleshooting:

**If you get "duplicate key" errors:**
- The table is already populated (this is good!)
- The script uses `ON CONFLICT DO NOTHING` to prevent duplicates

**If the table doesn't exist:**
- Check that you're connected to the correct Supabase project
- Verify the table schema exists:
```sql
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_name = 'format_specs';
```

**Expected columns:**
- id (uuid)
- format (text) - 'video' | 'audio' | 'text' | 'graphic'
- spec_name (text)
- spec_details (jsonb)
- is_active (boolean)
- created_at (timestamp)

### Next Steps:

Once the format_specs table is populated, you can:
1. Test the Create wizard (Step 3: Format Selection)
2. Verify formats appear in the UI
3. Generate content using any format

### Future: Adding Custom Formats

To add your own custom format specification:

```sql
INSERT INTO format_specs (format, spec_name, spec_details, is_active) VALUES
('video', 'Your Custom Format', '{"duration_min": 120, "duration_max": 180, "aspect_ratio": "16:9", "custom_field": "value"}', true);
```

Make sure to follow the JSON structure conventions for consistency.
