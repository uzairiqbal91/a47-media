"use strict";(()=>{var e={};e.id=997,e.ids=[997],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},382:(e,r,s)=>{s.r(r),s.d(r,{originalPathname:()=>A,patchFetch:()=>v,requestAsyncStorage:()=>f,routeModule:()=>g,serverHooks:()=>m,staticGenerationAsyncStorage:()=>_});var t={};s.r(t),s.d(t,{POST:()=>p});var n=s(9303),o=s(8716),a=s(670),i=s(7070),l=s(5655),c=s(7277),u=s(9170),d=s(2953);async function p(e,{params:r}){try{let{id:e}=await r;console.log("[Angles API] POST request received for runId:",e);let s=await (0,l.e)();console.log("[Angles API] Supabase client created");let{data:t,error:n}=await s.from("runs").select(`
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
        )
      `).eq("id",e).single();if(console.log("[Angles API] Database query result:",{run:!!t,error:n}),n||!t)return console.error("[Angles API] Run not found:",n),i.NextResponse.json({error:"Run not found"},{status:404});let o=t.news,a=t.lens_versions,p=t.format_specs,g=a.json_payload?(0,d.Sg)(a.json_payload):"(No creator lens defined)";console.log("[Angles API] Lens data converted to markdown");let f=`
Base Article:
Title: ${o.title}
Sources: ${JSON.stringify(o.sources)}
Published: ${new Date(o.date).toLocaleDateString()}

Full Article Content:
${o.deep_research_article}

---

Creator Lens Document (Full Markdown):
${g}

---

Output Format Specification:
Format: ${p.spec_name}
Category: ${p.format}
Spec Details: ${JSON.stringify(p.spec_details,null,2)}

---

Generate 3-5 distinct story angles for this article based on the creator lens and output format.
`.trim();console.log("[Angles API] Calling OpenRouter API...");let _=await (0,c.hn)(u.G.GENERATE_ANGLES,f,{temperature:.8,maxTokens:4096});console.log("[Angles API] OpenRouter API response received");let m=(0,c.RG)(_);console.log("[Angles API] Response parsed successfully");let{data:A,error:v}=await s.from("artifacts").select("version_number").eq("run_id",e).eq("artifact_type","angles").order("version_number",{ascending:!1});v&&console.error("[Angles API] Failed to fetch existing versions:",v);let x=A?.[0]?.version_number||0,P=x+1;if(P>5)return i.NextResponse.json({error:"Maximum 5 angle versions reached. Delete an old version to generate more."},{status:400});if(console.log("[Angles API] Creating version",P),x>0){let{error:r}=await s.from("artifacts").update({is_active:!1,superseded_at:new Date().toISOString()}).eq("run_id",e).eq("artifact_type","angles");if(r)return console.error("[Angles API] Failed to deactivate old versions:",r),i.NextResponse.json({error:"Failed to update existing versions. Please try again."},{status:500})}let{error:y}=await s.from("artifacts").insert({run_id:e,artifact_type:"angles",content:m,version_number:P,is_active:!0});if(y)return console.error("[Angles API] Failed to insert artifact:",y),i.NextResponse.json({error:"Failed to save angles. Please try again."},{status:500});return console.log("[Angles API] Artifact saved successfully as version",P),i.NextResponse.json({success:!0,data:m,version:P})}catch(e){return console.error("Angles generation error:",e),i.NextResponse.json({error:"Platform is facing technical issues. Please try again later."},{status:500})}}let g=new n.AppRouteRouteModule({definition:{kind:o.x.APP_ROUTE,page:"/api/runs/[id]/angles/route",pathname:"/api/runs/[id]/angles",filename:"route",bundlePath:"app/api/runs/[id]/angles/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/runs/[id]/angles/route.ts",nextConfigOutput:"",userland:t}),{requestAsyncStorage:f,staticGenerationAsyncStorage:_,serverHooks:m}=g,A="/api/runs/[id]/angles/route";function v(){return(0,a.patchFetch)({serverHooks:m,staticGenerationAsyncStorage:_})}}};var r=require("../../../../../webpack-runtime.js");r.C(e);var s=e=>r(r.s=e),t=r.X(0,[276,111,972,616],()=>s(382));module.exports=t})();