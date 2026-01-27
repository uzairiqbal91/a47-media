"use strict";(()=>{var e={};e.id=411,e.ids=[411],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},6010:(e,t,r)=>{r.r(t),r.d(t,{originalPathname:()=>g,patchFetch:()=>y,requestAsyncStorage:()=>_,routeModule:()=>p,serverHooks:()=>m,staticGenerationAsyncStorage:()=>f});var s={};r.r(s),r.d(s,{POST:()=>d});var n=r(9303),a=r(8716),o=r(670),i=r(7070),l=r(5655),c=r(7277),u=r(9170);async function d(e,{params:t}){try{let{id:e}=await t,r=await (0,l.e)(),{data:s,error:n}=await r.from("runs").select(`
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
      `).eq("id",e).single();if(n||!s)return i.NextResponse.json({error:"Run not found"},{status:404});let{data:a,error:o}=await r.from("artifacts").select("content").eq("run_id",e).eq("artifact_type","angles").order("created_at",{ascending:!1}).limit(1).single();if(o||!a)return i.NextResponse.json({error:"Angles not found. Please generate angles first."},{status:404});let d=a.content,p=s.selected_angle_index;if(null==p)return i.NextResponse.json({error:"No angle selected. Please select an angle first."},{status:400});let _=d.angle_menu?.[p]||d[p],f=s.news,m=s.lens_versions,g=s.format_specs,y=`
Base Article:
Title: ${f.title}
Sources: ${JSON.stringify(f.sources)}
Published: ${new Date(f.date).toLocaleDateString()}

Full Article Content:
${f.deep_research_article}

---

Creator Lens Document (Full Markdown):
${m.markdown_content}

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
`.trim(),x=await (0,c.hn)(u.G.GENERATE_STYLES,y,{temperature:.7,maxTokens:8192}),w=(0,c.RG)(x),{error:v}=await r.from("artifacts").insert({run_id:e,artifact_type:"styles",content:w});if(v)return console.error("Failed to save styles artifact:",v),i.NextResponse.json({error:"Failed to save styles. Please try again."},{status:500});return i.NextResponse.json({success:!0,data:w})}catch(e){return console.error("Styles generation error:",e),i.NextResponse.json({error:"Platform is facing technical issues. Please try again later."},{status:500})}}let p=new n.AppRouteRouteModule({definition:{kind:a.x.APP_ROUTE,page:"/api/runs/[id]/styles/route",pathname:"/api/runs/[id]/styles",filename:"route",bundlePath:"app/api/runs/[id]/styles/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/runs/[id]/styles/route.ts",nextConfigOutput:"",userland:s}),{requestAsyncStorage:_,staticGenerationAsyncStorage:f,serverHooks:m}=p,g="/api/runs/[id]/styles/route";function y(){return(0,o.patchFetch)({serverHooks:m,staticGenerationAsyncStorage:f})}}};var t=require("../../../../../webpack-runtime.js");t.C(e);var r=e=>t(t.s=e),s=t.X(0,[276,111,972,811],()=>r(6010));module.exports=s})();