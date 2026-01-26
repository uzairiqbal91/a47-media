"use strict";(()=>{var e={};e.id=191,e.ids=[191],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},5609:(e,t,r)=>{r.r(t),r.d(t,{originalPathname:()=>m,patchFetch:()=>g,requestAsyncStorage:()=>d,routeModule:()=>p,serverHooks:()=>h,staticGenerationAsyncStorage:()=>l});var a={};r.r(a),r.d(a,{POST:()=>u});var n=r(9303),o=r(8716),s=r(670),i=r(7070),c=r(5655);async function u(e){try{let t=await (0,c.e)(),{data:{user:r}}=await t.auth.getUser();if(!r)return i.NextResponse.json({error:"Unauthorized"},{status:401});let{lensName:a,brandVoice:n,audience:o,topics:s,tone:u,perspective:p,contentGoals:d}=await e.json();if(!a||!n||!o||!s||!u||!p||!d)return i.NextResponse.json({error:"All fields are required"},{status:400});let l=`You are an expert content strategist creating a "House Lens" - a comprehensive guide that captures a creator's unique voice, perspective, and editorial style.

Based on the answers provided, generate a detailed House Lens in markdown format that includes:

1. **Brand Voice & Personality**: Core characteristics and values
2. **Target Audience**: Who they write for and why
3. **Content Focus**: Topics and themes
4. **Tone & Style**: How they communicate
5. **Editorial Perspective**: Unique angles and approaches
6. **Content Goals**: What they aim to achieve
7. **Writing Guidelines**: Specific dos and don'ts
8. **Example Patterns**: Common structures and frameworks they use

The lens should be comprehensive (800-1200 words) and serve as a complete guide for AI to replicate this creator's voice.`,h=`Create a House Lens for: "${a}"

**Brand Voice & Personality:**
${n}

**Target Audience:**
${o}

**Topics Covered:**
${s}

**Preferred Tone:**
${u}

**Editorial Perspective:**
${p}

**Content Goals:**
${d}

Generate a comprehensive House Lens in markdown format that captures this creator's unique voice and can guide content creation.`,m=await fetch("https://openrouter.ai/api/v1/chat/completions",{method:"POST",headers:{Authorization:`Bearer ${process.env.OPENROUTER_API_KEY}`,"Content-Type":"application/json","HTTP-Referer":process.env.NEXT_PUBLIC_APP_URL||"http://localhost:3000","X-Title":"Publisher Lens"},body:JSON.stringify({model:"anthropic/claude-sonnet-4.5",messages:[{role:"system",content:l},{role:"user",content:h}],temperature:.7,max_tokens:4096})});if(!m.ok){let e=await m.json().catch(()=>({}));throw console.error("OpenRouter API error:",e),Error("Failed to generate lens content")}let g=await m.json(),v=g.choices[0]?.message?.content;if(!v)throw Error("No content generated");return i.NextResponse.json({lens_content:v})}catch(e){return console.error("Lens generation error:",e),i.NextResponse.json({error:"Failed to generate lens. Please try again."},{status:500})}}let p=new n.AppRouteRouteModule({definition:{kind:o.x.APP_ROUTE,page:"/api/lens/generate-from-qa/route",pathname:"/api/lens/generate-from-qa",filename:"route",bundlePath:"app/api/lens/generate-from-qa/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/lens/generate-from-qa/route.ts",nextConfigOutput:"",userland:a}),{requestAsyncStorage:d,staticGenerationAsyncStorage:l,serverHooks:h}=p,m="/api/lens/generate-from-qa/route";function g(){return(0,s.patchFetch)({serverHooks:h,staticGenerationAsyncStorage:l})}},5655:(e,t,r)=>{r.d(t,{e:()=>o});var a=r(3647),n=r(1615);async function o(){let e=await (0,n.cookies)();return(0,a.lx)("https://cfsktcwxalknmohpuocg.supabase.co","eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNmc2t0Y3d4YWxrbm1vaHB1b2NnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjgyMzE0NDAsImV4cCI6MjA4MzgwNzQ0MH0.A51xlj1dZKw35QCbzR5Gz1ejXKUERqUFc0RESQUb02k",{cookies:{get:t=>e.get(t)?.value,set(t,r,a){try{e.set({name:t,value:r,...a})}catch(e){}},remove(t,r){try{e.set({name:t,value:"",...r})}catch(e){}}}})}}};var t=require("../../../../webpack-runtime.js");t.C(e);var r=e=>t(t.s=e),a=t.X(0,[276,111,972],()=>r(5609));module.exports=a})();