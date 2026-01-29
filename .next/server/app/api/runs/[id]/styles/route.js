"use strict";(()=>{var e={};e.id=411,e.ids=[411],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},6010:(e,t,s)=>{s.r(t),s.d(t,{originalPathname:()=>g,patchFetch:()=>v,requestAsyncStorage:()=>_,routeModule:()=>f,serverHooks:()=>m,staticGenerationAsyncStorage:()=>y});var r={};s.r(r),s.d(r,{POST:()=>p});var n=s(9303),a=s(8716),o=s(670),i=s(7070),l=s(5655),c=s(7277),u=s(9170),d=s(2953);async function p(e,{params:t}){try{let{id:e}=await t,s=await (0,l.e)(),{data:r,error:n}=await s.from("runs").select(`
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
      `).eq("id",e).single();if(n||!r)return i.NextResponse.json({error:"Run not found"},{status:404});let{data:a,error:o}=await s.from("artifacts").select("content, version_number").eq("run_id",e).eq("artifact_type","angles").eq("is_active",!0).single();if(o||!a)return i.NextResponse.json({error:"Angles not found. Please generate angles first."},{status:404});let p=a.content,f=r.selected_angle_index;if(null==f)return i.NextResponse.json({error:"No angle selected. Please select an angle first."},{status:400});let _=p.angle_menu?.[f]||p[f],y=r.news,m=r.lens_versions,g=r.format_specs,v=m.json_payload?(0,d.Sg)(m.json_payload):"(No creator lens defined)",x=`
Base Article:
Title: ${y.title}
Sources: ${JSON.stringify(y.sources)}
Published: ${new Date(y.date).toLocaleDateString()}

Full Article Content:
${y.deep_research_article}

---

Creator Lens Document (Full Markdown):
${v}

---

Output Format Specification:
Format: ${g.spec_name}
Category: ${g.format}
Spec Details: ${JSON.stringify(g.spec_details,null,2)}

---

Selected Angle:
${JSON.stringify(_,null,2)}

---

Generate exactly 3 story style options (1 recommended, 2 alternatives) for this selected angle.
`.trim(),S=await (0,c.hn)(u.G.GENERATE_STYLES,x,{temperature:.7,maxTokens:8192}),w=(0,c.RG)(S);console.log("[Styles API] Response parsed successfully");let{data:P,error:j}=await s.from("artifacts").select("version_number").eq("run_id",e).eq("artifact_type","styles").order("version_number",{ascending:!1});j&&console.error("[Styles API] Failed to fetch existing versions:",j);let h=P?.[0]?.version_number||0,q=h+1;if(q>5)return i.NextResponse.json({error:"Maximum 5 style versions reached. Delete an old version to generate more."},{status:400});if(console.log("[Styles API] Creating version",q),h>0){let{error:t}=await s.from("artifacts").update({is_active:!1,superseded_at:new Date().toISOString()}).eq("run_id",e).eq("artifact_type","styles");if(t)return console.error("[Styles API] Failed to deactivate old versions:",t),i.NextResponse.json({error:"Failed to update existing versions. Please try again."},{status:500})}let{error:A}=await s.from("artifacts").insert({run_id:e,artifact_type:"styles",content:w,version_number:q,is_active:!0});if(A)return console.error("[Styles API] Failed to insert artifact:",A),i.NextResponse.json({error:"Failed to save styles. Please try again."},{status:500});return console.log("[Styles API] Artifact saved successfully as version",q),i.NextResponse.json({success:!0,data:w,version:q})}catch(e){return console.error("Styles generation error:",e),i.NextResponse.json({error:"Platform is facing technical issues. Please try again later."},{status:500})}}let f=new n.AppRouteRouteModule({definition:{kind:a.x.APP_ROUTE,page:"/api/runs/[id]/styles/route",pathname:"/api/runs/[id]/styles",filename:"route",bundlePath:"app/api/runs/[id]/styles/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/runs/[id]/styles/route.ts",nextConfigOutput:"",userland:r}),{requestAsyncStorage:_,staticGenerationAsyncStorage:y,serverHooks:m}=f,g="/api/runs/[id]/styles/route";function v(){return(0,o.patchFetch)({serverHooks:m,staticGenerationAsyncStorage:y})}}};var t=require("../../../../../webpack-runtime.js");t.C(e);var s=e=>t(t.s=e),r=t.X(0,[276,111,972,616],()=>s(6010));module.exports=r})();