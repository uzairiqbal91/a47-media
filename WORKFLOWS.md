# A47 Media Workbench - Workflows & User Journeys

*Last Updated: February 11, 2026*

## The 6-Step Content Pipeline

### Step 1: Select Article
- **Browse A47 Articles**: Choose from trending editorial news (24hr filter, fallback to 9 most recent). Shows title, summary, category, region, virality score.
- **Search the Web**: Enter keywords to search for articles via Grok. Results are verified, processed through deep research + summarization, and inserted into the `news` table.
- Two-tile layout lets users pick their source method.

### Step 2: Select Lens
- Choose which House Lens to apply
- User can have multiple lenses for different voices
- Radio selection with preview

### Step 3: Select Format
- **Video**: 30s, 30-60s, 60-90s, 1-3min, Long-form
- **Audio**: Short (<3min), Long (>3min), Podcast (2-host)
- **Text**: Tweet threads, Blog posts, LinkedIn, Newsletter
- **Graphic**: Single-page, Carousels (5/7/10), Infographic, Quote cards

### Step 4: Generate Angles
- AI generates 3-5 content angles
- Each shows: Title, Thesis, Angle type badge, Risk level
- User selects one or regenerates

### Step 5: Review Storyboard
- AI auto-selects narrative framework (from 18 reference examples) and provides rationale
- Format-specific production blueprint:
  - **Video**: Acts/beats with timing, shot types, narration, B-roll
  - **Audio**: Segments with scripts/bullet points, pacing cues, sound design
  - **Text**: Title/SEO, heading hierarchy, word counts, introduction, conclusion
  - **Graphic**: Visual hierarchy, slide-by-slide, design specs
- Inline editing for all formats with per-section edit mode
- Narrative strategy summary
- Collapsible sections

### Step 6: Generate Content
- Format-specific final output
- For carousel formats: two-step generation (structure with template assignment → copy with text content)
- 6 quick refinement presets: Shorter, Longer, More Casual, More Formal, Add Data, More Story
- Custom feedback option
- Version history tracking with Previous/Next navigation
- Copy-to-clipboard functionality
- For graphic formats: fires n8n webhook (fire-and-forget), then polls for images progressively with "X of Y" progress display
- Image thumbnails appear as they arrive; count-based progress bar

---

## Keyword Search Workflow

When a user chooses "Search the Web" in Step 1:

1. **Search**: User enters keywords → Grok (`x-ai/grok-4.1-fast:online`) returns relevant articles with titles, summaries, and URLs
2. **Verify**: Parallel HEAD requests with 5s timeout filter out fabricated/unreachable URLs
3. **Select**: User selects one or more articles via checkboxes
4. **Process** (per article):
   - Beautiful Soup scrapes the URL for hero images
   - Grok deep research extracts full article content
   - Claude summarizes into structured format (title, summary, content, category, region)
   - Inserted into `news` table with `source_type = 'user_search'` and `publisher_id` for privacy
5. **Continue**: Processed articles appear in the article list; user selects one to continue through Steps 2-6

---

## Lens Creation & Editing Workflow

### Complete Iterative Flow

#### 1. Generate Lens (Q&A or Samples)
- **Q&A**: 6-step questionnaire about brand, audience, topics, tone, perspective, goals
- **Samples**: Paste 3-5 content examples, AI analyzes voice patterns
- AI generates structured lens with exact 6 section headers

#### 2. Review & Edit (Structured Editor)
- 6 collapsible sections displayed in clean UI:
  1. Brand Voice & Personality
  2. Target Audience
  3. Topics Covered
  4. Tone & Style
  5. Editorial Perspective
  6. Content Goals
- Inline editing with real-time updates
- Character count for each section

#### 3. Save Draft Version
- Click "Save Version" button
- Creates new version with `is_definitive: false`
- Stays on edit page for continued refinement
- Success toast notification

#### 4. Test Lens (Optional but Recommended)
- Dropdown selector shows 3 neutral test articles:
  - Tech: AI Model Release (~214 words)
  - Business: Retail Expansion (~221 words)
  - Society: Public Transit Initiative (~238 words)
- Click "Generate Test" to transform neutral article using lens
- Review if voice sounds authentic
- Iterate: edit lens → save → test again

#### 5. Mark as Definitive & Finish
- When satisfied, click "Save as Definitive & Finish"
- Confirmation dialog: "Are you satisfied with this lens?"
- Updates all previous versions: `is_definitive: false`, `is_current: false`
- Creates final version: `is_definitive: true`, `is_current: true`
- Redirects to lens list page
- Only definitive lenses appear in main list

### Lens Management Features
- **List View**: Grid layout showing only definitive lenses
- **Preview**: Shows first populated section
- **Status Badge**: Green "Definitive" badge for finalized lenses
- **Inline Rename**: Hover over lens name → click edit icon → rename with Enter/Escape shortcuts
- **Version History**: View all versions on detail page
- **Edit Anytime**: Click "Edit Lens" to continue refining (creates new draft version)

---

## Figma Template Workflow

1. **Install Plugin**: Get Figma Community plugin from `/dashboard/templates/plugin`
2. **Export JSON**: Run plugin in Figma to export template as JSON
3. **Upload**: Upload JSON at `/dashboard/templates/upload` → calls Figma Backend to convert
4. **Edit Layers**: View canvas preview, edit text layers via dynamic form
5. **Render**: Generate final image via Figma Backend render endpoint
6. **Manage**: View, edit, delete templates at `/dashboard/templates`

---

## Onboarding Flow Recommendations

### First-Time User Journey
1. **Welcome Screen**
   - Brief platform overview
   - "Create Your First Lens" CTA

2. **Lens Creation**
   - Guide to Q&A wizard (recommended for new users)
   - Or seed from samples (for existing creators)
   - Save and preview

3. **First Content Generation**
   - Select a trending article (or search the web for one)
   - Walk through 6 steps with tooltips
   - Celebrate first generated content

4. **Quick Wins**
   - Show copy button prominently
   - Suggest trying different formats
   - Encourage lens refinement

### Returning User Optimizations
- Remember last used lens
- Show recent articles first
- Quick-access to previous formats
- Keyboard shortcuts for power users

---

## Success Metrics

### User Success
- Time to first content < 15 minutes
- Brand voice consistency > 90%
- User satisfaction > 4.5/5

### Platform Success
- Daily active usage
- Content pieces per session
- Retention rate > 60%

### Technical Success
- Page load < 2 seconds
- AI response < 10 seconds
- Error rate < 1%
