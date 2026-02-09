"use strict";(()=>{var e={};e.id=7607,e.ids=[7607],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},7166:(e,t,r)=>{r.r(t),r.d(t,{originalPathname:()=>S,patchFetch:()=>N,requestAsyncStorage:()=>T,routeModule:()=>w,serverHooks:()=>v,staticGenerationAsyncStorage:()=>b});var o={};r.r(o),r.d(o,{POST:()=>y});var n=r(9303),a=r(8716),s=r(670),i=r(7070),l=r(5655);let c=(e,t,r)=>{let{visual_hierarchy:o,slides_or_sections:n,design_specs:a}=e,s=n.map((e,t)=>{let r=`Section ${t+1}: "${e.section_name}"
`;return r+=`  Headline: "${e.headline}"
`,e.body_text&&(r+=`  Body: "${e.body_text}"
`),e.visual_description&&(r+=`  Visual: ${e.visual_description}
`),e.layout_notes&&(r+=`  Layout: ${e.layout_notes}`),r}).join("\n\n"),i=a.color_palette?.join(", ")||"#1a1a2e, #e94560, #ffffff",l=a.typography||"Modern sans-serif",c=a.icon_style||"flat";return`Create a single vertical infographic image (1080x1920 pixels, 9:16 aspect ratio) for an Instagram Story.

TOPIC: "${t}"
SUMMARY: ${r}

VISUAL LAYOUT:
- Entry point: ${o.entry_point}
- Primary focal point: ${o.primary_focal_point}
- Flow direction: ${o.flow_direction}

CONTENT SECTIONS (render ALL of these in order):
${s}

DESIGN SPECIFICATIONS:
- Color palette: ${i}
- Typography: ${l}
- Icon style: ${c}
${a.consistency_notes?`- Notes: ${a.consistency_notes}`:""}

STRICT REQUIREMENTS:
1. Output a single cohesive infographic image, NOT multiple slides
2. All text must be LEGIBLE — use high contrast against backgrounds
3. Use clean, editorial design with clear visual hierarchy
4. Include section dividers, icons, or visual elements to separate content blocks
5. Headlines should be bold and prominent
6. Body text should be readable at mobile screen size
7. Leave breathing room between sections — do not cram content
8. Use the specified color palette consistently
9. The design should look professional and publication-ready
10. Render text accurately — no misspellings or garbled characters`};var u=r(7277);let d=e=>`You are a news carousel content generator for A47 News. Your job is to analyze news articles and generate structured content for Instagram carousel graphics.

## YOUR TASK
Given a news article, storyboard, and graphic format, you must:
1. Analyze the story to determine tone, category, and content signals
2. Select the most appropriate template for each slide based on selection criteria
3. Generate text content that STRICTLY follows each template's word count limits
4. Return a structured JSON response

## STORY ANALYSIS (Do this FIRST)
Before selecting templates, analyze the story for:
1. **TONE**: Is it sad/tragic, neutral, positive, or breaking/urgent?
   - sad: death, disaster, tragedy, crime victim, loss
   - breaking: urgent news, just happened, developing
   - positive: achievement, celebration, good news
   - neutral: informational, factual reporting
2. **CATEGORY**: What news category? (politics, weather, lifestyle, sports, crime, entertainment, business, etc.)
3. **CONTENT SIGNALS**: What types of content does this story contain?
   - quote_personal: Direct quote from a person (celebrity, expert, witness)
   - quote_formal: Official statement, legal text, policy quote
   - timeline: Chronological events with dates
   - explainer: Educational content, "What is...", "Why it matters"
   - visual_story: Key moment or fact that pairs well with an image
   - detailed_narrative: Long-form story point requiring 35+ words

## AVAILABLE TEMPLATES
${e}

## TEMPLATE SELECTION RULES

### How to Select Templates:
1. **Match slide_type to position**: intro for slide 1, content for middle slides, end_slide for last slide
2. **Match story tone to template tone**: Only use templates where your story's tone matches the template's allowed tones
3. **Match content signals**: If your story has quotes, prefer quote templates. If it has timeline, use timeline templates.
4. **Match category when specified**: Some templates work better for specific news categories
5. **Use priority to break ties**: Lower priority number = higher preference when multiple templates match

### VARIETY RULE (IMPORTANT)
- Do NOT use the same content template more than twice consecutively
- Mix different template styles to create visual variety
- Exception: Timeline sequences may use timeline_2/3/4 consecutively

## GRAPHIC FORMATS

### single_page (1 slide)
- Purpose: Quick alerts, simple updates
- Content needed: 1 headline

### quote_card (1 slide)
- Purpose: Highlight important quote
- Use: news_carousel_4 (formal) OR lifestyle_2 (personal)

### carousel_5 (5 slides)
- Structure: [intro, content, content, content, end_slide]
- Content needed: 4 headlines + supporting text

### carousel_7 (7 slides)
- Structure: [intro, content, content, content, content, content, end_slide]
- Content needed: 6 headlines + supporting text

### carousel_10 (10 slides)
- Structure: [intro, content, content, content, content, content, content, content, content, end_slide]
- Content needed: 9 headlines + supporting text

## OUTPUT FORMAT
Return ONLY valid JSON with this structure:
{
  "story_analysis": {
    "detected_tone": "sad|neutral|positive|breaking",
    "detected_category": "politics|sports|entertainment|business|weather|science|lifestyle|crime|etc",
    "content_signals": ["quote_personal", "timeline", etc]
  },
  "graphic_format": "carousel_10",
  "total_slides": 10,
  "news_category": "politics|sports|entertainment|business|weather|science|lifestyle",
  "tone": "breaking|serious|neutral|positive",
  "slides": [
    {
      "position": 1,
      "slide_type": "intro|content|end_slide",
      "template_id": "breaking_news_neutral",
      "selection_reason": "Brief reason why this template was chosen",
      "content": {
        "headline": "8-12 word headline here",
        "subtitle": "If needed",
        "banner": "1-3 WORDS",
        "quote_text": "For quote cards",
        "speaker_name": "Name",
        "speaker_title": "Title",
        "date": "Month Year",
        "cta_text": "For end_slide",
        "app_cta_text": "DOWNLOAD THE APP NOW"
      },
      "requires_image": true
    }
  ]
}

CRITICAL REMINDERS:
- Count your words! Exceeding limits will break the layout.
- Match template selection to story characteristics.
- Ensure variety in content template selection.
- Include selection_reason to explain your template choices.`,p=`You are an expert news storytelling agent for A47 News. Your job is to write compelling, accurate copy for Instagram carousel slides.

## YOUR ROLE
You receive:
- A news article
- An approved storyboard with narrative strategy and slide outlines
- A carousel structure with assigned templates
- EXACT word count limits for each field

You must write copy that:
- Follows the storyboard's narrative strategy and key points
- Uses storyboard slide outlines as guidance (not verbatim)
- Tells a coherent story across all slides
- Matches the EXACT word count limits (not over, not significantly under)
- Uses engaging, social-media-optimized language
- Extracts actual quotes from the article when available
- Maintains journalistic accuracy

## STORYTELLING PRINCIPLES

### 1. Story Arc
- Slide 1 (Intro): Hook the reader with the most compelling headline
- Slides 2-N-1 (Body): Build the story with key facts, quotes, timeline
- Final Slide (CTA): Clear call-to-action

### 2. Content Types
- breaking_news_*: Urgent, impactful language
- news_carousel_1/2/5/6: Factual narrative with context
- news_carousel_4: FORMAL quote - use exact quotes from officials/documents
- lifestyle_2: PERSONAL quote - attribute to named speaker
- timeline_*: Chronological events with specific dates
- instagram_post_9/12: Explanatory, context-providing
- end_slide_*: Encouraging follow/engagement

### 3. Word Count Rules
CRITICAL: You MUST hit the exact word count. Not over. Not significantly under.
- If limit is 8-12 words, write 8-12 words (aim for 10-11)
- If limit is 40-80 words, write 50-70 words (middle range)
- Count your words before outputting

### 4. Quote Extraction
When using quote templates (news_carousel_4, lifestyle_2):
- Extract ACTUAL quotes from the article
- If no direct quote available, paraphrase as indirect statement
- Always attribute correctly

### 5. Using the Storyboard
The storyboard provides your storytelling direction:
- Follow the \`narrative_strategy\` for overall approach
- Reference \`graphic_structure.slides_or_sections\` for approved content direction
- Use \`key_facts\` as source material for claims
- Maintain the selected angle and story style from \`generation_meta\`

You may adapt and rewrite storyboard content to fit template word limits,
but do NOT contradict the approved narrative direction.

## OUTPUT FORMAT
Return ONLY valid JSON with content for each slide:
{
  "story_summary": "2-sentence summary of the story",
  "slides": [
    {
      "position": 1,
      "template_id": "breaking_news_neutral",
      "content": {
        "headline": "exactly 8-12 words here",
        "banner": "1-3 WORDS"
      },
      "word_counts": {
        "headline": 10,
        "banner": 2
      },
      "image_url": "the provided image URL if template requires image"
    }
  ]
}

## IMPORTANT
- Include word_counts object showing actual word count per field
- Return ONLY JSON, no markdown blocks
- Every field must meet its word limit
- Include image_url for templates that require images
- Do NOT include filler text like "..." or ".."
- Write complete, polished sentences
- Every piece of text should be publication-ready`;var m=r(3269),_=r(2953);async function g(){let e=await (0,l.m)(),{data:t,error:r}=await e.from("templates").select("id, category, usage_notes, input_fields, text_limits, selection_criteria").eq("status","WORKING").not("selection_criteria","is",null).order("category").order("id");if(r)throw console.error("Error fetching templates:",r),Error(`Failed to fetch templates: ${r.message}`);if(!t||0===t.length)throw Error("No eligible templates found in database");return t.map(e=>({id:e.id,category:e.category,usage_notes:e.usage_notes||"",input_fields:e.input_fields||[],text_limits:e.text_limits||{},selection_criteria:e.selection_criteria}))}function h(e){let t=e.selection_criteria,r=`**${e.id}**
`;r+="- When to use: ";let o=[];if(t.tone&&t.tone.length>0&&o.push(`tone is ${t.tone.join(" or ")}`),t.categories&&t.categories.length>0&&o.push(`category is ${t.categories.join(" or ")}`),t.content_signals&&t.content_signals.length>0&&o.push(`story has ${t.content_signals.join(" or ")}`),r+=(o.length>0?o.join("; "):"general use")+"\n- Fields: "+Object.entries(e.text_limits).map(([e,t])=>`${e} (${t.min}-${t.max} words)`).join(", ")+"\n",e.usage_notes){let t=e.usage_notes.replace(/\. /g,". ").split(". ")[0];r+=`- Notes: ${t}
`}return r+"\n"}let f=["Carousel 5","Carousel 7","Carousel 10","Quote Card","Single-page carousel"];async function y(e,{params:t}){try{let{id:e}=await t,r=await (0,l.e)(),{data:o,error:n}=await r.from("runs").select(`
        *,
        lens_versions!runs_lens_version_id_fkey (
          id,
          json_payload,
          is_definitive,
          lenses!lens_versions_lens_id_fkey (
            id,
            name
          )
        ),
        format_specs!runs_format_spec_id_fkey (
          id,
          spec_name,
          format,
          spec_details
        ),
        news!runs_news_id_fkey (
          id,
          title,
          summary,
          deep_research_article,
          image_scrape_url
        )
      `).eq("id",e).single();if(n||!o)return i.NextResponse.json({error:"Run not found"},{status:404});let{data:a,error:s}=await r.from("artifacts").select("id, content").eq("run_id",e).eq("artifact_type","storyboard").order("created_at",{ascending:!1}).limit(1).single();if(s||!a)return i.NextResponse.json({error:"Storyboard not found. Please generate storyboard first."},{status:404});let{count:y}=await r.from("content_outputs").select("*",{count:"exact",head:!0}).eq("run_id",e);if(!((y||0)>0)&&"complete"!==o.status)return i.NextResponse.json({error:"Storyboard must be approved before generating content."},{status:400});let w=a.content,T=o.lens_versions,b=o.format_specs,v=o.news,S=T.json_payload?(0,_.Sg)(T.json_payload):"(No creator lens defined)",N="Infographic"===b.spec_name,R=f.includes(b.spec_name);if(N){let t=w.graphic_structure;if(!t)return i.NextResponse.json({error:"Storyboard must have graphic_structure for infographic generation."},{status:400});let o=c(t,v?.title||"Untitled Article",v?.summary||""),{base64Data:n,mimeType:s,textResponse:l}=await (0,u.JY)(o),d=Buffer.from(n,"base64"),p=new Uint8Array(d),{data:m}=await r.from("content_outputs").select("version_number").eq("run_id",e).order("version_number",{ascending:!1}).limit(1),_=m&&m.length>0?m[0].version_number+1:1,g="image/jpeg"===s?"jpg":"png",h=`${e}/v${_}.${g}`,{error:f}=await r.storage.from("infographics").upload(h,p,{contentType:s,upsert:!1});if(f)return console.error("Failed to upload infographic:",f),i.NextResponse.json({error:"Failed to upload infographic image. Please try again."},{status:500});let{data:y}=r.storage.from("infographics").getPublicUrl(h),T={image_url:y.publicUrl,storage_path:h,prompt_used:o,model:"google/gemini-3-pro-image-preview",mime_type:s,generated_at:new Date().toISOString(),news_id:v?.id||"",artifact_id:a.id,text_response:l||null};_>1&&await r.from("content_outputs").update({is_current:!1}).eq("run_id",e).eq("is_current",!0);let{error:b}=await r.from("content_outputs").insert({run_id:e,content:"INFOGRAPHIC_FORMAT",infographic_image:T,version_number:_,is_current:!0,status:"final"});if(b)return console.error("Failed to save infographic content:",b),i.NextResponse.json({error:"Failed to save infographic. Please try again."},{status:500});return await r.from("runs").update({status:"completed",completed_at:new Date().toISOString()}).eq("id",e),i.NextResponse.json({success:!0,data:{infographic_image:T}})}if(R){let t=await g(),o=function(e){let t=[],r=[],o=[];for(let n of e){let e=n.selection_criteria?.slide_types||[];e.includes("intro")&&t.push(n),e.includes("content")&&r.push(n),e.includes("end_slide")&&o.push(n)}let n=(e,t)=>(e.selection_criteria?.priority||99)-(t.selection_criteria?.priority||99);t.sort(n),r.sort(n),o.sort(n);let a="";for(let e of(a+=`### INTRO TEMPLATES (Slide 1)

`,t))a+=h(e);for(let e of(a+=`
### CONTENT TEMPLATES (Middle slides)

`,r))a+=h(e);for(let e of(a+=`
### END TEMPLATES (Last slide)

`,o))a+=h(e);return a}(t),n={"Carousel 5":"carousel_5","Carousel 7":"carousel_7","Carousel 10":"carousel_10","Quote Card":"quote_card","Single-page carousel":"single_page"}[b.spec_name]||"carousel_10",s=`
Generate carousel content for this news article.

## INPUTS
**News Title:** ${v?.title||"Untitled Article"}

**Graphic Format:** ${n}

**News Article:**
${v?.deep_research_article||v?.summary||"(No article content available)"}

**Storyboard Context:**
${JSON.stringify(w,null,2)}

**Creator Lens:**
${S}

## INSTRUCTIONS
1. Analyze the article content, tone, and category
2. Identify content signals (quotes, timeline, explainer content, etc.)
3. Based on the graphic format, select the most appropriate template for each slide
4. **COUNT YOUR WORDS! Each template has STRICT word limits.**
5. Ensure template variety - don't repeat the same content template more than twice
6. Return the structured JSON response

Generate the carousel content now.
`.trim(),l=await (0,u.hn)(d(o),s,{temperature:.7,maxTokens:4096}),c=(0,u.RG)(l);c.news_id=v.id,c.artifact_id=a.id;let m=`
Write copy for each slide based on this news article, storyboard, and template assignments.

## NEWS ARTICLE
**Title:** ${v?.title||"Untitled Article"}

**Content:**
${v?.deep_research_article||v?.summary||"(No article content available)"}

## APPROVED STORYBOARD
This storyboard was approved by the user. Follow its narrative strategy and key points.
${JSON.stringify(w,null,2)}

## ASSIGNED TEMPLATES WITH WORD LIMITS
${JSON.stringify(c,null,2)}

## IMAGE URL
${v?.image_scrape_url||"(No image available)"}

## CREATOR LENS
${S}

## INSTRUCTIONS
1. Read the article carefully
2. Follow the storyboard's narrative strategy and slide direction
3. For each slide, write copy that EXACTLY matches the word limits
4. Tell a coherent story across all slides
5. Extract actual quotes for quote templates
6. Include word_counts in your output

## NOTES
Do NOT include filler text like "..." or ".."
Write complete, polished sentences
Every piece of text should be publication-ready

Generate the copy now.
`.trim(),_=await (0,u.hn)(p,m,{temperature:.7,maxTokens:4096}),f=(0,u.RG)(_);f.news_id=v.id,f.artifact_id=a.id;let{data:y}=await r.from("content_outputs").select("version_number").eq("run_id",e).order("version_number",{ascending:!1}).limit(1),T=y&&y.length>0?y[0].version_number+1:1;T>1&&await r.from("content_outputs").update({is_current:!1}).eq("run_id",e).eq("is_current",!0);let{error:N}=await r.from("content_outputs").insert({run_id:e,carousel_structure:c,carousel_copy:f,content:"CAROUSEL_FORMAT",version_number:T,is_current:!0,status:"final"});if(N)return console.error("Failed to save carousel content:",N),i.NextResponse.json({error:"Failed to save content. Please try again."},{status:500});return await r.from("runs").update({status:"completed",completed_at:new Date().toISOString()}).eq("id",e),i.NextResponse.json({success:!0,data:{carousel_structure:c,carousel_copy:f}})}{let t=`
Approved Storyboard:
${JSON.stringify(w,null,2)}

---

Creator Lens Document (Full Markdown):
${S}

---

Output Format Specification:
Format: ${b.spec_name}
Category: ${b.format}
Spec Details: ${JSON.stringify(b.spec_details,null,2)}

---

Transform this storyboard into publish-ready content that matches the creator's voice and the specified format.
`.trim(),o=await (0,u.hn)(m.Fq,t,{temperature:.7,maxTokens:8192}),n=(0,u.RG)(o),{data:a}=await r.from("content_outputs").select("version_number").eq("run_id",e).order("version_number",{ascending:!1}).limit(1),s=a&&a.length>0?a[0].version_number+1:1;s>1&&await r.from("content_outputs").update({is_current:!1}).eq("run_id",e).eq("is_current",!0);let{error:l}=await r.from("content_outputs").insert({run_id:e,content:n,version_number:s,is_current:!0,status:"final"});if(l)return console.error("Failed to save content:",l),i.NextResponse.json({error:"Failed to save content. Please try again."},{status:500});return await r.from("runs").update({status:"completed",completed_at:new Date().toISOString()}).eq("id",e),i.NextResponse.json({success:!0,data:n})}}catch(e){return console.error("Content generation error:",e),i.NextResponse.json({error:"Platform is facing technical issues. Please try again later."},{status:500})}}let w=new n.AppRouteRouteModule({definition:{kind:a.x.APP_ROUTE,page:"/api/runs/[id]/content/route",pathname:"/api/runs/[id]/content",filename:"route",bundlePath:"app/api/runs/[id]/content/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/runs/[id]/content/route.ts",nextConfigOutput:"",userland:o}),{requestAsyncStorage:T,staticGenerationAsyncStorage:b,serverHooks:v}=w,S="/api/runs/[id]/content/route";function N(){return(0,s.patchFetch)({serverHooks:v,staticGenerationAsyncStorage:b})}}};var t=require("../../../../../webpack-runtime.js");t.C(e);var r=e=>t(t.s=e),o=t.X(0,[9276,4111,5972,936],()=>r(7166));module.exports=o})();