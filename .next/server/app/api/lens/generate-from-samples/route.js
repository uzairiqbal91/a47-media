"use strict";(()=>{var e={};e.id=547,e.ids=[547],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},1718:(e,t,r)=>{r.r(t),r.d(t,{originalPathname:()=>h,patchFetch:()=>g,requestAsyncStorage:()=>u,routeModule:()=>l,serverHooks:()=>m,staticGenerationAsyncStorage:()=>d});var n={};r.r(n),r.d(n,{POST:()=>p});var a=r(9303),s=r(8716),o=r(670),i=r(7070),c=r(5655);async function p(e){try{let t=await (0,c.e)(),{data:{user:r}}=await t.auth.getUser();if(!r)return i.NextResponse.json({error:"Unauthorized"},{status:401});let{lensName:n,samples:a}=await e.json();if(!n||!a||!Array.isArray(a)||a.length<3)return i.NextResponse.json({error:"Lens name and at least 3 samples are required"},{status:400});let s=`You are an expert content analyst creating a "House Lens" - a comprehensive guide that captures a creator's unique voice, perspective, and editorial style.

Analyze the provided writing samples to extract and document:

1. **Brand Voice & Personality**: Tone, personality traits, values
2. **Writing Style**: Sentence structure, vocabulary, rhythm
3. **Content Patterns**: Common themes, structures, frameworks
4. **Audience Understanding**: Who they write for (inferred from content)
5. **Editorial Perspective**: Unique angles and approaches
6. **Engagement Techniques**: How they hook and retain readers
7. **Content Goals**: What they aim to achieve (inferred)
8. **Writing Guidelines**: Specific patterns, dos and don'ts

The lens should be comprehensive (800-1200 words) and serve as a complete guide for AI to replicate this creator's voice.`,o=`Create a House Lens for: "${n}"

Analyze these ${a.length} writing samples to extract the creator's voice and style:

${a.map((e,t)=>`
**Sample ${t+1}:**
${e}

---
`).join("\n")}

Based on these samples, generate a comprehensive House Lens in markdown format that captures this creator's unique voice, patterns, and can guide future content creation.`,p=await fetch("https://openrouter.ai/api/v1/chat/completions",{method:"POST",headers:{Authorization:`Bearer ${process.env.OPENROUTER_API_KEY}`,"Content-Type":"application/json","HTTP-Referer":process.env.NEXT_PUBLIC_APP_URL||"http://localhost:3000","X-Title":"Publisher Lens"},body:JSON.stringify({model:"anthropic/claude-sonnet-4.5",messages:[{role:"system",content:s},{role:"user",content:o}],temperature:.7,max_tokens:4096})});if(!p.ok){let e=await p.json().catch(()=>({}));throw console.error("OpenRouter API error:",e),Error("Failed to generate lens content")}let l=await p.json(),u=l.choices[0]?.message?.content;if(!u)throw Error("No content generated");return i.NextResponse.json({lens_content:u})}catch(e){return console.error("Lens generation error:",e),i.NextResponse.json({error:"Failed to generate lens. Please try again."},{status:500})}}let l=new a.AppRouteRouteModule({definition:{kind:s.x.APP_ROUTE,page:"/api/lens/generate-from-samples/route",pathname:"/api/lens/generate-from-samples",filename:"route",bundlePath:"app/api/lens/generate-from-samples/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/lens/generate-from-samples/route.ts",nextConfigOutput:"",userland:n}),{requestAsyncStorage:u,staticGenerationAsyncStorage:d,serverHooks:m}=l,h="/api/lens/generate-from-samples/route";function g(){return(0,o.patchFetch)({serverHooks:m,staticGenerationAsyncStorage:d})}},5655:(e,t,r)=>{r.d(t,{e:()=>s});var n=r(3647),a=r(1615);async function s(){let e=await (0,a.cookies)();return(0,n.lx)("https://cfsktcwxalknmohpuocg.supabase.co","eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNmc2t0Y3d4YWxrbm1vaHB1b2NnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjgyMzE0NDAsImV4cCI6MjA4MzgwNzQ0MH0.A51xlj1dZKw35QCbzR5Gz1ejXKUERqUFc0RESQUb02k",{cookies:{get:t=>e.get(t)?.value,set(t,r,n){try{e.set({name:t,value:r,...n})}catch(e){}},remove(t,r){try{e.set({name:t,value:"",...r})}catch(e){}}}})}}};var t=require("../../../../webpack-runtime.js");t.C(e);var r=e=>t(t.s=e),n=t.X(0,[276,111,972],()=>r(1718));module.exports=n})();