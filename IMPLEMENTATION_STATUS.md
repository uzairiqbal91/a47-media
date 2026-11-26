# Implementation Status for ENG-2396 / ENG-2397

## Current State (After PR Review Fixes)

### ✅ What Works

**Infrastructure (Both Features)**
- Flags are properly saved to `selection_criteria` JSON
- MCP tools expose `variety` and `story_mode` parameters
- UI toggles read and write flags correctly
- Create/update/activate flows handle flags
- Spend confirmation works correctly for story mode

**ENG-2396 (Variety) - Partial**
- ✅ Flag saved and passed to agent runner
- ✅ Agent gets text note about generating fresh concepts
- ❌ **NOT IMPLEMENTED**: Agent doesn't see recent runs' actual concepts/titles/captions
- ❌ **NOT IMPLEMENTED**: Variety doesn't apply to reel/ad path yet

**ENG-2397 (Story Mode) - Partial**
- ✅ Flag saved and passed through execution chain
- ✅ Product page requirement properly skipped when story_mode is on
- ✅ Spend confirmation still required (not skipped)
- ❌ **NOT IMPLEMENTED**: Generation doesn't actually use brand characters/voices/photos
- ❌ **NOT IMPLEMENTED**: Still runs product-ad planner with empty productUrl (may crash/fail)
- ❌ **NOT IMPLEMENTED**: Visual/audio references not supported yet

### ❌ What Doesn't Work

**Story Mode Generation**
The flag is saved but generation behavior is **unchanged**. When story_mode is on:
- `makeAd()` is still called with empty `productUrl`
- Product-ad planning flow still runs (designed around reading product facts)
- Will likely fail when trying to `readProductFacts` with empty URL
- Brand characters/voices/photos are not used
- Story-driven beats are not generated

**Variety Context**
The flag is saved but agent doesn't see **actual recent runs**:
- Just gets a text note to "avoid repeating concepts"
- No recent run titles/concepts/captions are fed to the agent
- Can't actually avoid repetition without seeing what was already made
- Only works for post path, not reel/ad path

**Tests**
- No unit tests added yet
- Existing tests may fail with current changes
- CI status unknown

### 🔧 Why Story Mode Isn't Wired Yet

The ad generation flow (`makeAd` → `readProductFacts` → `planAdSet`) is **deeply coupled** to having a product URL:

1. `readProductFacts(productUrl)` expects a valid URL to scrape
2. Product facts drive the entire planning flow
3. Templates/styles are designed for product showcases
4. The brief generation assumes product-ad structure

**To properly implement story mode requires:**
1. New planning path that doesn't call `readProductFacts`
2. Brand character/voice/photo loading instead
3. Story-driven beat generation (not product beats)
4. Modified brief/script prompting for character actions
5. Possibly new templates or template modes

This is a **significant refactor** beyond flag-passing.

### 🔧 Why Variety Doesn't Feed Recent Runs

Need to:
1. Query recent automation runs from database (which table stores outputs?)
2. Extract concepts/titles/captions from those runs
3. Format and pass to agent in enriched instruction
4. Apply to both post agent-runner path AND reel/ad path

## What Should Be Done Next

### Priority 1: Story Mode Generation (ENG-2397)

**Option A: Skip product facts gracefully**
```typescript
// In makeAd or readProductFacts
if (storyMode && !productUrl) {
  return {
    ok: true,
    facts: {
      name: 'Story Reel',
      category: 'story',
      // ... stub facts that allow planning to proceed
    }
  }
}
```
Then modify planning to use brand assets when story mode is on.

**Option B: Separate story mode path**
```typescript
if (input.storyMode) {
  return await makeStoryReel(input) // New function
}
```

### Priority 2: Variety with Actual Context (ENG-2396)

```typescript
// Query recent runs
const recentRuns = await client
  .from('agent_tasks' or 'content_feed'?) // Which table?
  .select('output') // Which fields have the concepts?
  .eq('automation_id', automationId)
  .order('created_at', { ascending: false })
  .limit(5)

// Extract concepts
const concepts = recentRuns.map(run => extractConcept(run))

// Add to instruction
const contextNote = `Recent concepts to avoid: ${concepts.join(', ')}`
```

### Priority 3: Tests

Add tests for:
- Story mode activation without product URL
- Story mode still requires confirm_spend
- Variety enriching instruction
- Post automations unchanged
- Ad automations unchanged (when flags are off)

### Priority 4: Documentation

Update PR body and test instructions to match what actually works.

## Recommendation

**For this PR:**
1. Keep flags and infrastructure
2. Add tests for what currently works (flag storage, spend confirmation)
3. Document limitations clearly
4. Mark story mode as "infrastructure only" in PR

**For follow-up work:**
1. ENG-2397 continuation: Implement actual story mode generation
2. ENG-2396 continuation: Feed recent runs to variety mode
3. Separate PRs for each with proper testing

This keeps the current PR scoped and deliverable while being honest about what works.
