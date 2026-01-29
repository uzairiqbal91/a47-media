"use strict";(()=>{var e={};e.id=973,e.ids=[973],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},3271:(e,t,r)=>{r.r(t),r.d(t,{originalPathname:()=>h,patchFetch:()=>y,requestAsyncStorage:()=>d,routeModule:()=>p,serverHooks:()=>f,staticGenerationAsyncStorage:()=>m});var n={};r.r(n),r.d(n,{POST:()=>l});var s=r(9303),o=r(8716),a=r(670),i=r(7070),c=r(5655),u=r(7277);async function l(e,{params:t}){try{let{id:r}=await t,{instruction:n}=await e.json();if(!n)return i.NextResponse.json({error:"Refinement instruction is required"},{status:400});let s=await (0,c.e)(),{data:o,error:a}=await s.from("runs").select(`
        *,
        lens_versions!runs_lens_version_id_fkey (
          id,
          json_payload
        ),
        format_specs!runs_format_spec_id_fkey (
          id,
          spec_name,
          format,
          spec_details
        )
      `).eq("id",r).single();if(a||!o)return i.NextResponse.json({error:"Run not found"},{status:404});let{data:l,error:p}=await s.from("content_outputs").select("*").eq("run_id",r).eq("is_current",!0).single();if(p||!l)return i.NextResponse.json({error:"Current content not found. Please generate content first."},{status:404});let d=o.lens_versions,m=o.format_specs,f=d.json_payload?Object.entries(d.json_payload).map(([e,t])=>{let r=t.title||e,n=Array.isArray(t.content)?t.content.join("\n"):t.content||"";return`## ${r}
${n}`}).join("\n\n"):"(No creator lens defined)",h=`You are a content refinement specialist.

Your job: Apply the user's refinement instruction to existing content while maintaining:
1. Creator's House Lens voice and style
2. Output format requirements
3. Core narrative structure and key facts
4. Overall quality and professionalism

Rules:
- Only apply the specific refinement requested
- Do NOT change unrelated aspects of the content
- Maintain the creator's authentic voice
- Keep format constraints (word count targets, structure, platform specs)
- Preserve all factual accuracy

Output the same JSON structure as the original content with the refinement applied.`,y=`
Current Content:
${JSON.stringify(l.content,null,2)}

---

Creator House Lens:
${f}

---

Output Format Specification:
Format: ${m.spec_name}
Category: ${m.format}
Spec Details: ${JSON.stringify(m.spec_details,null,2)}

---

Refinement Instruction:
${n}

---

Apply this refinement to the content. Return the complete refined content in the same JSON structure.
`.trim(),g=await (0,u.hn)(h,y,{temperature:.7,maxTokens:8192}),_=(0,u.RG)(g),v=l.version_number+1,{error:x}=await s.from("content_outputs").update({is_current:!1}).eq("run_id",r).eq("is_current",!0);if(x)return console.error("Failed to update current content:",x),i.NextResponse.json({error:"Failed to save refined content. Please try again."},{status:500});let{error:j}=await s.from("content_outputs").insert({run_id:r,content:_,version_number:v,is_current:!0,status:"final"});if(j)return console.error("Failed to save refined content:",j),i.NextResponse.json({error:"Failed to save refined content. Please try again."},{status:500});return i.NextResponse.json({success:!0,data:_,version:v})}catch(e){return console.error("Content refinement error:",e),i.NextResponse.json({error:"Platform is facing technical issues. Please try again later."},{status:500})}}let p=new s.AppRouteRouteModule({definition:{kind:o.x.APP_ROUTE,page:"/api/runs/[id]/content/refine/route",pathname:"/api/runs/[id]/content/refine",filename:"route",bundlePath:"app/api/runs/[id]/content/refine/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/runs/[id]/content/refine/route.ts",nextConfigOutput:"",userland:n}),{requestAsyncStorage:d,staticGenerationAsyncStorage:m,serverHooks:f}=p,h="/api/runs/[id]/content/refine/route";function y(){return(0,a.patchFetch)({serverHooks:f,staticGenerationAsyncStorage:m})}},7277:(e,t,r)=>{async function n(e,t,r={}){let{temperature:n=.7,maxTokens:s=4096}=r,o={model:"anthropic/claude-sonnet-4.5",messages:[{role:"system",content:e},{role:"user",content:t}],temperature:n,max_tokens:s,stream:!1},a=null;for(let e=0;e<3;e++)try{let e=await fetch("https://openrouter.ai/api/v1/chat/completions",{method:"POST",headers:{Authorization:`Bearer ${process.env.OPENROUTER_API_KEY}`,"Content-Type":"application/json","HTTP-Referer":process.env.NEXT_PUBLIC_SITE_URL||"http://localhost:3000","X-Title":"Publisher Lens"},body:JSON.stringify(o)});if(!e.ok){let t=await e.json().catch(()=>({}));throw Error(`OpenRouter API error: ${e.status} - ${JSON.stringify(t)}`)}let t=await e.json();if(!t.choices||!t.choices[0]||!t.choices[0].message)throw Error("Invalid response format from OpenRouter");return t.choices[0].message.content}catch(t){a=t,console.error(`OpenRouter attempt ${e+1} failed:`,t),e<2&&await new Promise(t=>setTimeout(t,1e3*(e+1)))}throw Error(`Failed to generate content after 3 attempts. Please try again later. ${a?.message||""}`)}function s(e){let t=e.trim();t.startsWith("```json")?t=t.slice(7):t.startsWith("```")&&(t=t.slice(3)),t.endsWith("```")&&(t=t.slice(0,-3)),t=t.trim();try{return JSON.parse(t)}catch(e){throw console.error("Failed to parse AI response as JSON:",e),console.error("Response:",t),Error("AI returned invalid JSON format")}}r.d(t,{RG:()=>s,hn:()=>n})},5655:(e,t,r)=>{r.d(t,{e:()=>o});var n=r(3647),s=r(1615);async function o(){let e=await (0,s.cookies)();return(0,n.lx)("https://cfsktcwxalknmohpuocg.supabase.co","eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNmc2t0Y3d4YWxrbm1vaHB1b2NnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjgyMzE0NDAsImV4cCI6MjA4MzgwNzQ0MH0.A51xlj1dZKw35QCbzR5Gz1ejXKUERqUFc0RESQUb02k",{cookies:{get:t=>e.get(t)?.value,set(t,r,n){try{e.set({name:t,value:r,...n})}catch(e){}},remove(t,r){try{e.set({name:t,value:"",...r})}catch(e){}}}})}}};var t=require("../../../../../../webpack-runtime.js");t.C(e);var r=e=>t(t.s=e),n=t.X(0,[276,111,972],()=>r(3271));module.exports=n})();