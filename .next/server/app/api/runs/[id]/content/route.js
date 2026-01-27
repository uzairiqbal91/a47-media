"use strict";(()=>{var e={};e.id=607,e.ids=[607],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},7537:(e,t,r)=>{r.r(t),r.d(t,{originalPathname:()=>g,patchFetch:()=>x,requestAsyncStorage:()=>m,routeModule:()=>l,serverHooks:()=>_,staticGenerationAsyncStorage:()=>f});var n={};r.r(n),r.d(n,{POST:()=>p});var s=r(9303),o=r(8716),a=r(670),i=r(7070),u=r(5655),c=r(7277),d=r(9170);async function p(e,{params:t}){try{let{id:e}=await t,r=await (0,u.e)(),{data:n,error:s}=await r.from("runs").select(`
        *,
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
      `).eq("id",e).single();if(s||!n)return i.NextResponse.json({error:"Run not found"},{status:404});let{data:o,error:a}=await r.from("artifacts").select("content").eq("run_id",e).eq("artifact_type","storyboard").order("created_at",{ascending:!1}).limit(1).single();if(a||!o)return i.NextResponse.json({error:"Storyboard not found. Please generate storyboard first."},{status:404});if("complete"!==n.status)return i.NextResponse.json({error:"Storyboard must be approved before generating content."},{status:400});let p=o.content,l=n.lens_versions,m=n.format_specs,f=`
Approved Storyboard:
${JSON.stringify(p,null,2)}

---

Creator Lens Document (Full Markdown):
${l.markdown_content}

---

Output Format Specification:
Format: ${m.spec_name}
Category: ${m.format}
Spec Details: ${JSON.stringify(m.spec_details,null,2)}

---

Transform this storyboard into publish-ready content that matches the creator's voice and the specified format.
`.trim(),_=await (0,c.hn)(d.G.GENERATE_CONTENT,f,{temperature:.7,maxTokens:8192}),g=(0,c.RG)(_),{error:x}=await r.from("content_outputs").insert({run_id:e,content:g,version_number:1,is_current:!0,status:"final"});if(x)return console.error("Failed to save content:",x),i.NextResponse.json({error:"Failed to save content. Please try again."},{status:500});return await r.from("runs").update({status:"completed",completed_at:new Date().toISOString()}).eq("id",e),i.NextResponse.json({success:!0,data:g})}catch(e){return console.error("Content generation error:",e),i.NextResponse.json({error:"Platform is facing technical issues. Please try again later."},{status:500})}}let l=new s.AppRouteRouteModule({definition:{kind:o.x.APP_ROUTE,page:"/api/runs/[id]/content/route",pathname:"/api/runs/[id]/content",filename:"route",bundlePath:"app/api/runs/[id]/content/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/runs/[id]/content/route.ts",nextConfigOutput:"",userland:n}),{requestAsyncStorage:m,staticGenerationAsyncStorage:f,serverHooks:_}=l,g="/api/runs/[id]/content/route";function x(){return(0,a.patchFetch)({serverHooks:_,staticGenerationAsyncStorage:f})}}};var t=require("../../../../../webpack-runtime.js");t.C(e);var r=e=>t(t.s=e),n=t.X(0,[276,111,972,811],()=>r(7537));module.exports=n})();