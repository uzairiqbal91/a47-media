"use strict";(()=>{var e={};e.id=507,e.ids=[507],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},4987:(e,t,r)=>{r.r(t),r.d(t,{originalPathname:()=>f,patchFetch:()=>v,requestAsyncStorage:()=>m,routeModule:()=>u,serverHooks:()=>y,staticGenerationAsyncStorage:()=>g});var n={};r.r(n),r.d(n,{POST:()=>p});var a=r(9303),i=r(8716),s=r(670),o=r(7070),c=r(5655),l=r(5825);let d=[{id:"tech-ai-model-release",title:"AI Company Announces New Language Model",category:"Technology",summary:"A major AI research laboratory has released a new language model with improved capabilities.",neutralContent:`A prominent artificial intelligence research laboratory announced the release of their latest language model on Tuesday. The new model represents the company's most advanced release to date, demonstrating improvements in several key areas.

The model shows enhanced performance in mathematical reasoning, with benchmark tests indicating a 15% improvement over the previous version. Code generation capabilities have been upgraded, now supporting 12 additional programming languages. The model was trained on a dataset approximately 40% larger than its predecessor, utilizing an improved architecture for better contextual understanding.

The release includes both a standard version and a smaller variant designed for applications with strict latency requirements. The model is available through the company's existing API platform, with per-token pricing and dedicated capacity options for enterprise customers.

Initial testing by independent researchers has confirmed many performance claims, though improvements vary depending on the specific task. The model continues to exhibit limitations common across similar systems, including occasional factual errors and sensitivity to question phrasing.

This release comes during increased competition in the language model market, with several major companies announcing similar products recently. The model will be integrated into the company's existing products over the coming weeks, and third-party developers have begun experimenting with its new capabilities.`,wordCount:214},{id:"business-earnings-report",title:"Technology Company Reports Quarterly Financial Results",category:"Business",summary:"A major technology company released its latest quarterly earnings, showing revenue growth and shifts in business segment performance.",neutralContent:`A large technology corporation reported financial results for the most recent fiscal quarter on Thursday. The company posted revenue of $45.2 billion, representing an 11% year-over-year increase.

The cloud computing division generated $18.3 billion in revenue, marking a 19% increase compared to the same quarter last year. This segment now represents approximately 40% of total revenue and shows the strongest growth among business units.

Consumer hardware sales reached $14.8 billion for the quarter, a 6% increase year-over-year, attributed primarily to new product launches in the premium category. The advertising business brought in $9.4 billion in revenue, a 4% increase, though demand has been uneven across industry sectors.

Operating expenses totaled $32.1 billion, with research and development accounting for $8.2 billion. The company continues investing heavily in artificial intelligence infrastructure and capabilities. Net income for the quarter was $11.7 billion, yielding earnings per share of $2.18, exceeding analyst consensus estimates of $2.08.

During the earnings call, leadership addressed competitive pressures in the cloud market and AI investment timelines. The company's cash position stood at $78.4 billion at quarter end. The board declared a quarterly dividend of $0.28 per share and completed $8.2 billion in share buybacks.`,wordCount:221},{id:"society-education-initiative",title:"Community Program Provides Technology Training",category:"Society",summary:"A local initiative has been offering technical skills training to community members, with early results showing participant progress.",neutralContent:`A community-based program launched six months ago has been providing technology skills training to local residents. The initiative operates from a repurposed community center and serves approximately 150 participants across multiple course offerings.

The program offers instruction in basic computer literacy, web development fundamentals, and data analysis skills. Classes run three evenings per week, with additional weekend sessions available. Each eight-week course welcomes a new cohort every two months.

Participants range in age from 18 to 67, spanning from recent high school graduates to mid-career professionals seeking technical role transitions. The program requires no prior experience and provides laptop computers to participants who need them.

Instructors include local software developers volunteering their time and three part-time paid staff members with teaching experience. The curriculum was developed in consultation with regional employers who indicated sought-after entry-level skills.

According to program coordinator Maria Santos, 73% of participants who completed the full course reported increased confidence in their technical abilities. Of 82 individuals who completed courses, 23 obtained employment utilizing their new skills, while 31 enrolled in additional training programs.

The program is funded through local government grants, corporate sponsorships, and individual donations, with first-year operating costs projected at $285,000. Community response has been positive, with a waiting list of approximately 60 individuals. The advisory board is considering expansion to a second location if additional funding can be secured.`,wordCount:238}];var h=r(2953);async function p(e){try{let t=await (0,c.e)(),{data:{user:r}}=await t.auth.getUser();if(!r)return o.NextResponse.json({error:"Unauthorized"},{status:401});let{lensData:n,testArticleId:a}=await e.json();if(!n||!a)return o.NextResponse.json({error:"Lens data and test article ID are required"},{status:400});let i=d.find(e=>e.id===a);if(!i)return o.NextResponse.json({error:"Invalid test article ID"},{status:400});let s=(0,h.Sg)(n),p=`
═══════════════════════════════════════════════
HOUSE LENS (Apply ALL patterns from this)
═══════════════════════════════════════════════

${s}

═══════════════════════════════════════════════
NEUTRAL ARTICLE TO TRANSFORM
═══════════════════════════════════════════════

Title: ${i.title}

${i.neutralContent}

═══════════════════════════════════════════════

Transform this neutral article into the creator's voice using EVERY pattern, rule, and stylistic element from the House Lens above.`,u=await fetch("https://openrouter.ai/api/v1/chat/completions",{method:"POST",headers:{Authorization:`Bearer ${process.env.OPENROUTER_API_KEY}`,"Content-Type":"application/json","HTTP-Referer":process.env.NEXT_PUBLIC_APP_URL||"http://localhost:3000","X-Title":"Publisher Lens"},body:JSON.stringify({model:"anthropic/claude-sonnet-4.5",messages:[{role:"system",content:l.aj},{role:"user",content:p}],temperature:.8,max_tokens:2048})});if(!u.ok){let e=await u.json().catch(()=>({}));throw console.error("OpenRouter API error:",e),Error("Failed to transform article")}let m=await u.json(),g=m.choices[0]?.message?.content;if(!g)throw Error("No transformed content generated");return o.NextResponse.json({original:{title:i.title,content:i.neutralContent,category:i.category,wordCount:i.wordCount},transformed:{content:g,wordCount:g.split(/\s+/).length},testArticleId:a})}catch(e){return console.error("Test transformation error:",e),o.NextResponse.json({error:"Failed to transform article. Please try again."},{status:500})}}let u=new a.AppRouteRouteModule({definition:{kind:i.x.APP_ROUTE,page:"/api/lens/test-transform/route",pathname:"/api/lens/test-transform",filename:"route",bundlePath:"app/api/lens/test-transform/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/lens/test-transform/route.ts",nextConfigOutput:"",userland:n}),{requestAsyncStorage:m,staticGenerationAsyncStorage:g,serverHooks:y}=u,f="/api/lens/test-transform/route";function v(){return(0,s.patchFetch)({serverHooks:y,staticGenerationAsyncStorage:g})}},5825:(e,t,r)=>{r.d(t,{aj:()=>i,sx:()=>n,yD:()=>a});let n=`You are the House Lens Seeder.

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

Write 2-4 paragraphs per section with concrete details and patterns observed from the samples. Use specific examples and quotes from their content when relevant.`,a=`You are an expert at creating publisher voice profiles (called "House Lens") from questionnaire answers.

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

Make the markdown conversational and specific to this publisher. Use their actual answers, don't genericize. Write 2-4 paragraphs per section with concrete details and examples from their responses.`,i=`You are testing a creator's House Lens by transforming a neutral article into their authentic voice.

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

The output should feel like the creator sat down and wrote this article themselves from scratch.`},2953:(e,t,r)=>{r.d(t,{Sg:()=>n});function n(e){return[{header:"# Brand Voice & Personality",content:e.brand_voice},{header:"# Target Audience",content:e.target_audience},{header:"# Topics Covered",content:e.topics_covered},{header:"# Tone & Style",content:e.tone_style},{header:"# Editorial Perspective",content:e.editorial_perspective},{header:"# Content Goals",content:e.content_goals}].map(({header:e,content:t})=>t&&0!==t.trim().length?`${e}

${t.trim()}`:`${e}

(Not yet defined)`).join("\n\n")}},5655:(e,t,r)=>{r.d(t,{e:()=>i});var n=r(3647),a=r(1615);async function i(){let e=await (0,a.cookies)();return(0,n.lx)("https://cfsktcwxalknmohpuocg.supabase.co","eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNmc2t0Y3d4YWxrbm1vaHB1b2NnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjgyMzE0NDAsImV4cCI6MjA4MzgwNzQ0MH0.A51xlj1dZKw35QCbzR5Gz1ejXKUERqUFc0RESQUb02k",{cookies:{get:t=>e.get(t)?.value,set(t,r,n){try{e.set({name:t,value:r,...n})}catch(e){}},remove(t,r){try{e.set({name:t,value:"",...r})}catch(e){}}}})}}};var t=require("../../../../webpack-runtime.js");t.C(e);var r=e=>t(t.s=e),n=t.X(0,[276,111,972],()=>r(4987));module.exports=n})();