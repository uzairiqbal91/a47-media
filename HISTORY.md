# Publisher Lens - Project History

*Last Updated: January 29, 2025*

## 🔄 Version History

### v0.1 (Completed - Jan 2025)
- Marketing landing page
- Authentication system
- House Lens CRUD
- Database schema
- Initial deployment

### v0.2 (Completed - Jan 26, 2025)
- User dashboard
- Complete 7-step wizard
- Full AI integration (angles, styles, storyboards, content)
- History tracking
- Lens creation via Q&A and sample seeding
- All API routes functional
- **Status**: Production-ready, 7 active users

### v0.3 (Current - Jan 27-29, 2025)

#### Jan 27 - Lens Architecture Overhaul
- Removed markdown_content from database, JSON-first storage
- Structured 6-section editor with collapsible UI
- Iterative workflow: draft → test → refine → definitive
- Inline rename functionality
- 3 test articles (~250 words each)

#### Jan 28 - Angle Generation Sprint
- 40% speed improvement (2+ min → 25-79 sec)
- Streamlined system prompt (400 → 150 lines)
- X algorithm engagement prediction
- Artifact versioning system (version_number, is_active, superseded_at)
- Lens validation (requires 3+ sections with 50+ chars)
- Version navigation UI (Previous/Next controls)

#### Jan 29 - Format-Specific Storyboards
- TypeScript types for video/audio/text/graphic structures (165 lines)
- Rebuilt GENERATE_STORYBOARD prompt (~350 lines, format-aware)
- Format detection in API (video/audio/text/graphic)
- Four specialized display components in Step 6
- UI simplification (hidden: key facts, pacing, quality checks)
- Collapsible sections with smooth animations

### v0.4 (Planned - Q1 2025)
- Team/workspace features
- Direct publishing to social platforms
- URL-based article ingestion
- Advanced analytics and insights
- Keyboard shortcuts for power users
- A/B testing for content variations

---

## 🚨 Resolved Issues

### Jan 27, 2025
1. **Lens Architecture Overhaul**
   - Fixed AI prompt format mismatch (was generating wrong section headers)
   - Removed markdown_content from database, implemented JSON-first storage

2. **Empty Lens List Issue**
   - Lens list page was querying deleted `markdown_content` column
   - Updated to query `json_payload` and `is_definitive` flag

3. **Empty Editor Fields Issue**
   - Root cause: AI prompts generated "## 1) Identity & Promise" format
   - Parser expected "# Brand Voice & Personality" format
   - Updated both QA and Sample extraction prompts to match parser

4. **JSX Webpack Cache Issue**
   - Webpack was serving stale compiled version causing persistent errors
   - Solution: Server restart + code refactor to early return pattern

### Jan 28, 2025
5. **Angles API Lens Data Bug**
   - API was querying deleted `markdown_content` column
   - Updated to query `json_payload` and convert to markdown
   - Applied same fix to styles API

6. **Duplicate Artifacts Issue**
   - Multiple artifacts created for same run + artifact_type
   - Implemented versioning system with unique constraints
   - API checks for existing active version before creating new

7. **Empty Lens Validation**
   - Incomplete lenses were being saved and used
   - Created validation utility requiring 3+ sections with 50+ chars
   - Added validation to LensEditor (blocks "Mark as Definitive")

8. **Step2SelectLens Compilation Error**
   - Webpack cache serving stale compiled version
   - Solution: Deleted .next cache directory and restarted dev server

### Jan 29, 2025
9. **Storyboard Page Too Long**
   - Hidden: Key Facts, Pacing & Emotional Cadence, Quality Checks
   - Result: Page ~40% shorter, focuses on production blueprint only

---

## 🚨 Breaking Changes & Migration Notes (Jan 27, 2025)

### Database Schema Changes
1. **Removed Column**: `markdown_content` from `lens_versions` table
   - Impact: Old queries selecting this column will fail
   - Migration: All pages/components updated to use `json_payload`

2. **Added Column**: `is_definitive` BOOLEAN to `lens_versions` table
   - Impact: New lenses can be marked as draft or definitive
   - Migration: Existing lenses set to `is_definitive: true` during migration

### Behavioral Changes
1. **Lens List Filtering**: Now shows ONLY definitive lenses
   - Old: All lenses with `is_current: true` appeared
   - New: Must have `is_definitive: true` AND `is_current: true`
   - Impact: Draft lenses invisible until marked definitive

2. **AI Prompt Format**: Changed section headers
   - Old: AI generated `## 1) Identity & Promise` format
   - New: AI generates `# Brand Voice & Personality` format
   - Impact: Old lenses with empty json_payload need recreation

### Component API Changes
- `LensTestFlow`: Now accepts `lensData: LensData` instead of `lensMarkdown: string`
- `StructuredLensEditor`: New component replacing markdown editor
- `LensNameEditor`: New inline editing component

---

## 📝 Key Historical Decisions

### Confirmed Decisions
- Single-user focus (no teams/workspaces yet)
- OpenRouter for AI (no direct OpenAI/Anthropic)
- Clipboard copy only (no export features yet)
- No direct publishing (Phase 3)
- News from external pipeline (no URL ingestion)

### Technical Constraints
- Must maintain brand voice consistency
- 15-minute max generation time
- Mobile-responsive required
- WCAG AA accessibility
- 60fps animations

### Business Rules
- Human-in-the-loop always
- Quality over speed
- Voice is sacred
- Format-native thinking
- Transparent AI
