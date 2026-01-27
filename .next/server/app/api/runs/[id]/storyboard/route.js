"use strict";(()=>{var e={};e.id=539,e.ids=[539],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},3082:(e,t,r)=>{r.r(t),r.d(t,{originalPathname:()=>m,patchFetch:()=>g,requestAsyncStorage:()=>f,routeModule:()=>p,serverHooks:()=>y,staticGenerationAsyncStorage:()=>_});var s={};r.r(s),r.d(s,{POST:()=>u});var n=r(9303),a=r(8716),o=r(670),i=r(7070),l=r(5655),d=r(7277),c=r(9170);async function u(e,{params:t}){try{let{id:e}=await t,r=await (0,l.e)(),{data:s,error:n}=await r.from("runs").select(`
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
      `).eq("id",e).single();if(n||!s)return i.NextResponse.json({error:"Run not found"},{status:404});let{data:a,error:o}=await r.from("artifacts").select("content").eq("run_id",e).eq("artifact_type","angles").order("created_at",{ascending:!1}).limit(1).single();if(o||!a)return i.NextResponse.json({error:"Angles not found. Please generate angles first."},{status:404});let{data:u,error:p}=await r.from("artifacts").select("content").eq("run_id",e).eq("artifact_type","styles").order("created_at",{ascending:!1}).limit(1).single();if(p||!u)return i.NextResponse.json({error:"Styles not found. Please generate styles first."},{status:404});let f=a.content,_=u.content,y=s.selected_angle_index,m=s.selected_style_index;if(null==y)return i.NextResponse.json({error:"No angle selected. Please select an angle first."},{status:400});if(null==m)return i.NextResponse.json({error:"No style selected. Please select a style first."},{status:400});let g=f.angle_menu?.[y]||f[y],x=_.story_style_options?.[m]||_[m],w=s.news,S=s.lens_versions,h=s.format_specs,P=`
Base Article:
Title: ${w.title}
Sources: ${JSON.stringify(w.sources)}
Published: ${new Date(w.date).toLocaleDateString()}

Full Article Content:
${w.deep_research_article}

---

Creator Lens Document (Full Markdown):
${S.markdown_content}

---

Output Format Specification:
Format: ${h.spec_name}
Category: ${h.format}
Spec Details: ${JSON.stringify(h.spec_details,null,2)}

---

Selected Angle:
${JSON.stringify(g,null,2)}

---

Selected Story Style:
${JSON.stringify(x,null,2)}

---

Please generate a storyboard outline (at least 500 words) that combines this angle and style.
`.trim(),R=await (0,d.hn)(c.G.GENERATE_STORYBOARD,P,{temperature:.7,maxTokens:8192}),j=(0,d.RG)(R),{error:v}=await r.from("artifacts").insert({run_id:e,artifact_type:"storyboard",content:j});if(v)return console.error("Failed to save storyboard artifact:",v),i.NextResponse.json({error:"Failed to save storyboard. Please try again."},{status:500});return i.NextResponse.json({success:!0,data:j})}catch(e){return console.error("Storyboard generation error:",e),i.NextResponse.json({error:"Platform is facing technical issues. Please try again later."},{status:500})}}let p=new n.AppRouteRouteModule({definition:{kind:a.x.APP_ROUTE,page:"/api/runs/[id]/storyboard/route",pathname:"/api/runs/[id]/storyboard",filename:"route",bundlePath:"app/api/runs/[id]/storyboard/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/runs/[id]/storyboard/route.ts",nextConfigOutput:"",userland:s}),{requestAsyncStorage:f,staticGenerationAsyncStorage:_,serverHooks:y}=p,m="/api/runs/[id]/storyboard/route";function g(){return(0,o.patchFetch)({serverHooks:y,staticGenerationAsyncStorage:_})}}};var t=require("../../../../../webpack-runtime.js");t.C(e);var r=e=>t(t.s=e),s=t.X(0,[276,111,972,811],()=>r(3082));module.exports=s})();