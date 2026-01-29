"use strict";(()=>{var e={};e.id=539,e.ids=[539],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},3082:(e,t,r)=>{r.r(t),r.d(t,{originalPathname:()=>m,patchFetch:()=>v,requestAsyncStorage:()=>_,routeModule:()=>f,serverHooks:()=>g,staticGenerationAsyncStorage:()=>y});var s={};r.r(s),r.d(s,{POST:()=>p});var a=r(9303),o=r(8716),n=r(670),i=r(7070),l=r(5655),c=r(7277),d=r(9170),u=r(2953);async function p(e,{params:t}){try{let{id:e}=await t,r=await (0,l.e)(),{data:s,error:a}=await r.from("runs").select(`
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
      `).eq("id",e).single();if(a||!s)return i.NextResponse.json({error:"Run not found"},{status:404});let{data:o,error:n}=await r.from("artifacts").select("content").eq("run_id",e).eq("artifact_type","angles").order("created_at",{ascending:!1}).limit(1).single();if(n||!o)return i.NextResponse.json({error:"Angles not found. Please generate angles first."},{status:404});let{data:p,error:f}=await r.from("artifacts").select("content").eq("run_id",e).eq("artifact_type","styles").order("created_at",{ascending:!1}).limit(1).single();if(f||!p)return i.NextResponse.json({error:"Styles not found. Please generate styles first."},{status:404});let _=o.content,y=p.content,g=s.selected_angle_index,m=s.selected_style_index;if(null==g)return i.NextResponse.json({error:"No angle selected. Please select an angle first."},{status:400});if(null==m)return i.NextResponse.json({error:"No style selected. Please select a style first."},{status:400});let v=_.angle_menu?.[g]||_[g],x=y.story_style_options?.[m]||y[m],h=s.news,b=s.lens_versions,w=s.format_specs,S=b.json_payload?(0,u.Sg)(b.json_payload):"(No creator lens defined)",P=w.format.toLowerCase(),R=w.spec_details||{},A=R.duration||R.length||R.word_count||w.spec_name,j=`
Base Article:
Title: ${h.title}
Sources: ${JSON.stringify(h.sources)}
Published: ${new Date(h.date).toLocaleDateString()}

Full Article Content:
${h.deep_research_article}

---

Creator Lens Document (Full Markdown):
${S}

---

Output Format Specification:
**FORMAT TYPE: ${P.toUpperCase()}** (Generate ${P}_structure in your response)
Format Name: ${w.spec_name}
Category: ${w.format}
Target Length: ${A}
Detailed Specs: ${JSON.stringify(R,null,2)}

IMPORTANT: Based on the FORMAT TYPE above, generate the appropriate format-specific structure:
- If VIDEO: Generate "video_structure" with acts/beats, timing, shot descriptions
- If AUDIO: Generate "audio_structure" with segments, scripts/points, timing
- If TEXT: Generate "text_structure" with heading hierarchy, word counts
- If GRAPHIC: Generate "graphic_structure" with slides/sections, visual specs

---

Selected Angle:
${JSON.stringify(v,null,2)}

---

Selected Story Style:
${JSON.stringify(x,null,2)}

---

Generate a production-ready storyboard blueprint for this ${P} format.
Follow the ${P.toUpperCase()} storyboard structure defined in the system prompt.
Include all universal elements (narrative strategy, audience starting point, key facts, pacing notes, quality checks).
Make it actionable for content creators to execute from.
`.trim(),N=await (0,c.hn)(d.G.GENERATE_STORYBOARD,j,{temperature:.7,maxTokens:6144}),q=(0,c.RG)(N),{data:O,error:I}=await r.from("artifacts").select("version_number").eq("run_id",e).eq("artifact_type","storyboard").order("version_number",{ascending:!1});I&&console.error("[Storyboard API] Failed to fetch existing versions:",I);let T=O?.[0]?.version_number||0,$=T+1;if($>5)return i.NextResponse.json({error:"Maximum 5 storyboard versions reached. Delete an old version to generate more."},{status:400});if(console.log("[Storyboard API] Creating version",$),T>0){let{error:t}=await r.from("artifacts").update({is_active:!1,superseded_at:new Date().toISOString()}).eq("run_id",e).eq("artifact_type","storyboard");if(t)return console.error("[Storyboard API] Failed to deactivate old versions:",t),i.NextResponse.json({error:"Failed to update existing versions. Please try again."},{status:500})}let{error:F}=await r.from("artifacts").insert({run_id:e,artifact_type:"storyboard",content:q,version_number:$,is_active:!0});if(F)return console.error("[Storyboard API] Failed to save storyboard artifact:",F),i.NextResponse.json({error:"Failed to save storyboard. Please try again."},{status:500});return console.log("[Storyboard API] Artifact saved successfully as version",$),i.NextResponse.json({success:!0,data:q,version:$})}catch(e){return console.error("Storyboard generation error:",e),i.NextResponse.json({error:"Platform is facing technical issues. Please try again later."},{status:500})}}let f=new a.AppRouteRouteModule({definition:{kind:o.x.APP_ROUTE,page:"/api/runs/[id]/storyboard/route",pathname:"/api/runs/[id]/storyboard",filename:"route",bundlePath:"app/api/runs/[id]/storyboard/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/runs/[id]/storyboard/route.ts",nextConfigOutput:"",userland:s}),{requestAsyncStorage:_,staticGenerationAsyncStorage:y,serverHooks:g}=f,m="/api/runs/[id]/storyboard/route";function v(){return(0,n.patchFetch)({serverHooks:g,staticGenerationAsyncStorage:y})}}};var t=require("../../../../../webpack-runtime.js");t.C(e);var r=e=>t(t.s=e),s=t.X(0,[276,111,972,616],()=>r(3082));module.exports=s})();