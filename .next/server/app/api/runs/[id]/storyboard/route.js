"use strict";(()=>{var e={};e.id=7539,e.ids=[7539],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},3082:(e,t,r)=>{r.r(t),r.d(t,{originalPathname:()=>y,patchFetch:()=>v,requestAsyncStorage:()=>m,routeModule:()=>f,serverHooks:()=>g,staticGenerationAsyncStorage:()=>_});var s={};r.r(s),r.d(s,{POST:()=>p});var a=r(9303),o=r(8716),n=r(670),i=r(7070),d=r(5655),c=r(7277),l=r(3269),u=r(2953);async function p(e,{params:t}){try{let{id:e}=await t,r=await (0,d.e)(),{data:s,error:a}=await r.from("runs").select(`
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
      `).eq("id",e).single();if(a||!s)return i.NextResponse.json({error:"Run not found"},{status:404});let{data:o,error:n}=await r.from("artifacts").select("content").eq("run_id",e).eq("artifact_type","angles").order("created_at",{ascending:!1}).limit(1).single();if(n||!o)return i.NextResponse.json({error:"Angles not found. Please generate angles first."},{status:404});let p=o.content,f=s.selected_angle_index;if(null==f)return i.NextResponse.json({error:"No angle selected. Please select an angle first."},{status:400});let m=p.angle_menu?.[f]||p[f],_=s.news,g=s.lens_versions,y=s.format_specs,v=g.json_payload?(0,u.Sg)(g.json_payload):"(No creator lens defined)",h=y.format.toLowerCase(),b=y.spec_details||{},x=b.duration||b.length||b.word_count||y.spec_name,w=`
Base Article:
Title: ${_.title}
Sources: ${JSON.stringify(_.sources)}
Published: ${new Date(_.date).toLocaleDateString()}

Full Article Content:
${_.deep_research_article}

---

Creator Lens Document (Full Markdown):
${v}

---

Output Format Specification:
**FORMAT TYPE: ${h.toUpperCase()}** (Generate ${h}_structure in your response)
Format Name: ${y.spec_name}
Category: ${y.format}
Target Length: ${x}
Detailed Specs: ${JSON.stringify(b,null,2)}

IMPORTANT: Based on the FORMAT TYPE above, generate the appropriate format-specific structure:
- If VIDEO: Generate "video_structure" with acts/beats, timing, shot descriptions
- If AUDIO: Generate "audio_structure" with segments, scripts/points, timing
- If TEXT: Generate "text_structure" with heading hierarchy, word counts
- If GRAPHIC: Generate "graphic_structure" with slides/sections, visual specs

---

Selected Angle:
${JSON.stringify(m,null,2)}

---

Generate a production-ready storyboard blueprint for this ${h} format.
First, design the best narrative framework for this story based on the article content, creator lens, selected angle, and format constraints.
Then follow the ${h.toUpperCase()} storyboard structure defined in the system prompt.
Include all universal elements (narrative_framework, narrative strategy, audience starting point, key facts, pacing notes, quality checks).
Make it actionable for content creators to execute from.
`.trim(),P=await (0,c.hn)(l.KQ,w,{temperature:.7,maxTokens:6144}),S=(0,c.RG)(P),{data:A,error:j}=await r.from("artifacts").select("version_number").eq("run_id",e).eq("artifact_type","storyboard").order("version_number",{ascending:!1});j&&console.error("[Storyboard API] Failed to fetch existing versions:",j);let R=A?.[0]?.version_number||0,q=R+1;if(q>5)return i.NextResponse.json({error:"Maximum 5 storyboard versions reached. Delete an old version to generate more."},{status:400});if(console.log("[Storyboard API] Creating version",q),R>0){let{error:t}=await r.from("artifacts").update({is_active:!1,superseded_at:new Date().toISOString()}).eq("run_id",e).eq("artifact_type","storyboard");if(t)return console.error("[Storyboard API] Failed to deactivate old versions:",t),i.NextResponse.json({error:"Failed to update existing versions. Please try again."},{status:500})}let{error:k}=await r.from("artifacts").insert({run_id:e,artifact_type:"storyboard",content:S,version_number:q,is_active:!0});if(k)return console.error("[Storyboard API] Failed to save storyboard artifact:",k),i.NextResponse.json({error:"Failed to save storyboard. Please try again."},{status:500});return console.log("[Storyboard API] Artifact saved successfully as version",q),i.NextResponse.json({success:!0,data:S,version:q})}catch(t){console.error("Storyboard generation error:",t);let e=t instanceof Error?t.message:"Unknown error";return i.NextResponse.json({error:`Storyboard generation failed: ${e}`},{status:500})}}let f=new a.AppRouteRouteModule({definition:{kind:o.x.APP_ROUTE,page:"/api/runs/[id]/storyboard/route",pathname:"/api/runs/[id]/storyboard",filename:"route",bundlePath:"app/api/runs/[id]/storyboard/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/runs/[id]/storyboard/route.ts",nextConfigOutput:"",userland:s}),{requestAsyncStorage:m,staticGenerationAsyncStorage:_,serverHooks:g}=f,y="/api/runs/[id]/storyboard/route";function v(){return(0,n.patchFetch)({serverHooks:g,staticGenerationAsyncStorage:_})}}};var t=require("../../../../../webpack-runtime.js");t.C(e);var r=e=>t(t.s=e),s=t.X(0,[9276,4111,5972,936],()=>r(3082));module.exports=s})();