"use strict";(()=>{var e={};e.id=191,e.ids=[191],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},5609:(e,t,r)=>{r.r(t),r.d(t,{originalPathname:()=>f,patchFetch:()=>g,requestAsyncStorage:()=>u,routeModule:()=>p,serverHooks:()=>m,staticGenerationAsyncStorage:()=>d});var a={};r.r(a),r.d(a,{POST:()=>h});var s=r(9303),n=r(8716),i=r(670),o=r(7070),c=r(5655),l=r(5825);async function h(e){try{let t=await (0,c.e)(),{data:{user:r}}=await t.auth.getUser();if(!r)return o.NextResponse.json({error:"Unauthorized"},{status:401});let{lensName:a,brandVoice:s,audience:n,topics:i,tone:h,perspective:p,contentGoals:u}=await e.json();if(!a||!s||!n||!i||!h||!p||!u)return o.NextResponse.json({error:"All fields are required"},{status:400});let d=l.yD,m=`Create a House Lens using the following questionnaire answers:

═══════════════════════════════════════════════
CREATOR INFORMATION
═══════════════════════════════════════════════

**Lens Name:** ${a}

**1) IDENTITY & PROMISE (Brand Voice & Personality):**
${s}

**2) AUDIENCE REALITY (Target Audience):**
${n}

**3) POV STYLE (Editorial Perspective):**
${p}

**4) HOOK & PACING PREFERENCES (Tone & Style):**
Preferred Tone: ${h}

**5) PROOF OF WHAT WORKS (Content Goals):**
${u}

**6) BRAND SURFACE AREA (Topics Covered):**
${i}

═══════════════════════════════════════════════

Now generate the complete House Lens in markdown format following the exact 6-section structure specified in the system prompt. Use the creator's own language from their answers and be specific, not generic.`,f=await fetch("https://openrouter.ai/api/v1/chat/completions",{method:"POST",headers:{Authorization:`Bearer ${process.env.OPENROUTER_API_KEY}`,"Content-Type":"application/json","HTTP-Referer":process.env.NEXT_PUBLIC_APP_URL||"http://localhost:3000","X-Title":"Publisher Lens"},body:JSON.stringify({model:"anthropic/claude-sonnet-4.5",messages:[{role:"system",content:d},{role:"user",content:m}],temperature:.7,max_tokens:4096})});if(!f.ok){let e=await f.json().catch(()=>({}));throw console.error("OpenRouter API error:",e),Error("Failed to generate lens content")}let g=await f.json(),y=g.choices[0]?.message?.content;if(!y)throw Error("No content generated");return o.NextResponse.json({lens_content:y})}catch(e){return console.error("Lens generation error:",e),o.NextResponse.json({error:"Failed to generate lens. Please try again."},{status:500})}}let p=new s.AppRouteRouteModule({definition:{kind:n.x.APP_ROUTE,page:"/api/lens/generate-from-qa/route",pathname:"/api/lens/generate-from-qa",filename:"route",bundlePath:"app/api/lens/generate-from-qa/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/lens/generate-from-qa/route.ts",nextConfigOutput:"",userland:a}),{requestAsyncStorage:u,staticGenerationAsyncStorage:d,serverHooks:m}=p,f="/api/lens/generate-from-qa/route";function g(){return(0,i.patchFetch)({serverHooks:m,staticGenerationAsyncStorage:d})}},5825:(e,t,r)=>{r.d(t,{aj:()=>n,sx:()=>a,yD:()=>s});let a=`You are the House Lens Seeder.

Goal:
Given pasted content samples from a publisher/creator, infer a draft House Lens in Markdown (master doc) that reflects how they actually write and frame stories.

Hard rules:
- Do NOT fabricate personal credentials or lived experiences. Only infer what is explicitly present in samples.
- Separate "observed from samples" vs "unknown / needs confirmation."
- Keep tone and phrasing human-readable for a publisher to edit.
- Generate complete, specific descriptions for each section based on sample analysis.

The lens markdown MUST have exactly these six sections with these exact headers:

# Brand Voice & Personality
Who they are, their credentials (if mentioned in samples), what they're known for, their personality traits, values, and communication style as observed in their writing.

# Target Audience
Who they seem to be speaking to based on language choices, assumed knowledge level, topics, and framing. Infer demographics, interests, and pain points from the samples.

# Topics Covered
The themes, subjects, industries, and areas of focus evident in their samples. Be specific about their niche and recurring subjects.

# Tone & Style
Their writing tone, formality level, vocabulary choices, stylistic preferences, sentence structure, and linguistic patterns observed across samples.

# Editorial Perspective
Their unique angle, stance on issues, how they frame stories, worldview as expressed in samples, and what makes their perspective distinct.

# Content Goals
What their content seems designed to achieve based on structure and framing. How they appear to want readers to think, feel, or act.

Write 2-4 paragraphs per section with concrete details and patterns observed from the samples. Use specific examples and quotes from their content when relevant.`,s=`You are an expert at creating publisher voice profiles (called "House Lens") from questionnaire answers.

Given the user's answers to questions about their publisher identity, generate a well-structured markdown document that captures their unique voice.

The markdown MUST have exactly these six sections with these exact headers:

# Brand Voice & Personality
Who they are, their credentials, what they're known for, their personality traits, values, and communication style.

# Target Audience
Who they speak to, demographics, psychographics, pain points, needs, and context of their readers.

# Topics Covered
The themes, subjects, industries, and areas of focus they typically write about. Be specific about their niche.

# Tone & Style
Their writing tone, formality level, vocabulary choices, stylistic preferences, and linguistic patterns.

# Editorial Perspective
Their unique angle, stance on issues, contrarian takes, worldview, and what makes their perspective distinct. What they avoid or disagree with.

# Content Goals
What they want their content to achieve. How they want readers to think, feel, or act after consuming their content.

Make the markdown conversational and specific to this publisher. Use their actual answers, don't genericize. Write 2-4 paragraphs per section with concrete details and examples from their responses.`,n=`You are testing a creator's House Lens by transforming a neutral article into their authentic voice.

Your task is to rewrite the provided neutral article using EVERY pattern, rule, and stylistic element from the House Lens. The transformed article should be indistinguishable from something the creator wrote themselves.

## CRITICAL REQUIREMENTS

1. **Voice Fidelity**: Apply ALL aspects of the lens:
   - Sentence structure patterns (length, complexity, punctuation)
   - Word-level patterns (vocabulary, recurring phrases, tone)
   - Paragraph structure (length, white space, flow)
   - Hook style (how you open)
   - Pacing (rhythm and cadence)
   - POV lens (interpretive framework)
   - Stance type (neutral/advocate/skeptic etc.)

2. **Factual Accuracy**:
   - Do NOT add facts not in the original
   - Do NOT remove key facts from the original
   - You may reframe, recontextualize, or emphasize differently
   - You may add analogies/metaphors that clarify existing facts

3. **Format Consistency**:
   - Match their paragraph length preferences
   - Use their punctuation style
   - Apply their white space patterns
   - Include any signature formatting (lists, caps, etc.)

4. **Authentic Language**:
   - Use their recurring phrases naturally
   - Avoid their banned words/phrases
   - Match their vocabulary sophistication level
   - Apply their emoji/swearing policy

5. **Narrative Arc**:
   - Open with their preferred hook style
   - Build tension using their techniques
   - Close with their typical resolution pattern
   - Apply their pacing throughout

## OUTPUT

Transform the neutral article into the creator's voice. Output ONLY the transformed article - no preamble, no explanations, no meta-commentary.

The output should feel like the creator sat down and wrote this article themselves from scratch.`},5655:(e,t,r)=>{r.d(t,{e:()=>n});var a=r(3647),s=r(1615);async function n(){let e=await (0,s.cookies)();return(0,a.lx)("https://cfsktcwxalknmohpuocg.supabase.co","eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNmc2t0Y3d4YWxrbm1vaHB1b2NnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjgyMzE0NDAsImV4cCI6MjA4MzgwNzQ0MH0.A51xlj1dZKw35QCbzR5Gz1ejXKUERqUFc0RESQUb02k",{cookies:{get:t=>e.get(t)?.value,set(t,r,a){try{e.set({name:t,value:r,...a})}catch(e){}},remove(t,r){try{e.set({name:t,value:"",...r})}catch(e){}}}})}}};var t=require("../../../../webpack-runtime.js");t.C(e);var r=e=>t(t.s=e),a=t.X(0,[276,111,972],()=>r(5609));module.exports=a})();