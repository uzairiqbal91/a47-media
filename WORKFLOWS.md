# Publisher Lens - Workflows & User Journeys

*Last Updated: January 29, 2025*

## 🔄 The 7-Step Content Pipeline

### Step 1: Select Article
- Choose from trending news (24hr filter, fallback to 9 most recent)
- Articles from `news` table (external pipeline, pre-processed)
- Shows title, summary, category, region, virality score

### Step 2: Select Lens
- Choose which House Lens to apply
- User can have multiple lenses for different voices
- Radio selection with preview

### Step 3: Select Format
- **Video**: 30s, 30-60s, 60-90s, 1-3min, Long-form
- **Audio**: Short (<3min), Long (>3min), Podcast (2-host)
- **Text**: Tweet threads, Blog posts, LinkedIn, Newsletter
- **Graphic**: Single-page, Carousels, Infographic, Quote cards

### Step 4: Generate Angles
- AI generates 3-5 content angles
- Each shows: Title, Thesis, Angle type badge, Risk level
- User selects one or regenerates

### Step 5: Select Style
- 9 narrative styles (Hero Arc, Countdown, Myth Buster, etc.)
- AI recommends top 3 for selected angle
- Shows fit score percentage

### Step 6: Review Storyboard
- Format-specific production blueprint:
  - **Video**: Acts/beats with timing, shot types, narration, B-roll
  - **Audio**: Segments with scripts/bullet points, pacing cues, sound design
  - **Text**: Title/SEO, heading hierarchy, word counts, introduction, conclusion
  - **Graphic**: Visual hierarchy, slide-by-slide, design specs
- Narrative strategy summary
- Audience starting point
- Collapsible sections

### Step 7: Generate Content
- Format-specific final output
- 8 quick refinement presets:
  - More Dramatic, Add Humor, Simplify, More Data
  - Shorter, More Emotional, Add Edge, More Authoritative
- Custom feedback option
- Version history tracking
- Copy-to-clipboard functionality

---

## 🎨 Lens Creation & Editing Workflow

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

## 🎓 Onboarding Flow Recommendations

### First-Time User Journey
1. **Welcome Screen**
   - Brief platform overview
   - "Create Your First Lens" CTA

2. **Lens Creation**
   - Guide to Q&A wizard (recommended for new users)
   - Or seed from samples (for existing creators)
   - Save and preview

3. **First Content Generation**
   - Select a trending article
   - Walk through 7 steps with tooltips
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

## 📈 Success Metrics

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
