"use strict";(()=>{var e={};e.id=997,e.ids=[997],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},382:(e,t,s)=>{s.r(t),s.d(t,{originalPathname:()=>_,patchFetch:()=>A,requestAsyncStorage:()=>g,routeModule:()=>p,serverHooks:()=>m,staticGenerationAsyncStorage:()=>f});var r={};s.r(r),s.d(r,{POST:()=>d});var n=s(9303),a=s(8716),o=s(670),i=s(7070),l=s(5655),c=s(7277),u=s(9170);async function d(e,{params:t}){try{let{id:e}=await t;console.log("[Angles API] POST request received for runId:",e);let s=await (0,l.e)();console.log("[Angles API] Supabase client created");let{data:r,error:n}=await s.from("runs").select(`
        *,
        news!runs_news_id_fkey (
          news_id,
          title,
          deep_research_article,
          sources,
          date
        ),
        lens_versions!runs_lens_version_id_fkey (
          id,
          markdown_content,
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
        )
      `).eq("id",e).single();if(console.log("[Angles API] Database query result:",{run:!!r,error:n}),n||!r)return console.error("[Angles API] Run not found:",n),i.NextResponse.json({error:"Run not found"},{status:404});let a=r.news,o=r.lens_versions,d=r.format_specs,p=`
Base Article:
Title: ${a.title}
Sources: ${JSON.stringify(a.sources)}
Published: ${new Date(a.date).toLocaleDateString()}

Full Article Content:
${a.deep_research_article}

---

Creator Lens Document (Full Markdown):
${o.markdown_content}

---

Output Format Specification:
Format: ${d.spec_name}
Category: ${d.format}
Spec Details: ${JSON.stringify(d.spec_details,null,2)}

---

Generate 3-5 distinct story angles for this article based on the creator lens and output format.
`.trim();console.log("[Angles API] Calling OpenRouter API...");let g=await (0,c.hn)(u.G.GENERATE_ANGLES,p,{temperature:.7,maxTokens:8192});console.log("[Angles API] OpenRouter API response received");let f=(0,c.RG)(g);console.log("[Angles API] Response parsed successfully");let{error:m}=await s.from("artifacts").insert({run_id:e,artifact_type:"angles",content:f});if(m)return console.error("[Angles API] Failed to save artifact:",m),i.NextResponse.json({error:"Failed to save angles. Please try again."},{status:500});return console.log("[Angles API] Artifact saved successfully"),i.NextResponse.json({success:!0,data:f})}catch(e){return console.error("Angles generation error:",e),i.NextResponse.json({error:"Platform is facing technical issues. Please try again later."},{status:500})}}let p=new n.AppRouteRouteModule({definition:{kind:a.x.APP_ROUTE,page:"/api/runs/[id]/angles/route",pathname:"/api/runs/[id]/angles",filename:"route",bundlePath:"app/api/runs/[id]/angles/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/runs/[id]/angles/route.ts",nextConfigOutput:"",userland:r}),{requestAsyncStorage:g,staticGenerationAsyncStorage:f,serverHooks:m}=p,_="/api/runs/[id]/angles/route";function A(){return(0,o.patchFetch)({serverHooks:m,staticGenerationAsyncStorage:f})}}};var t=require("../../../../../webpack-runtime.js");t.C(e);var s=e=>t(t.s=e),r=t.X(0,[276,111,972,811],()=>s(382));module.exports=r})();