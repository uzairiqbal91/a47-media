"use strict";(()=>{var e={};e.id=607,e.ids=[607],e.modules={2934:e=>{e.exports=require("next/dist/client/components/action-async-storage.external.js")},4580:e=>{e.exports=require("next/dist/client/components/request-async-storage.external.js")},5869:e=>{e.exports=require("next/dist/client/components/static-generation-async-storage.external.js")},399:e=>{e.exports=require("next/dist/compiled/next-server/app-page.runtime.prod.js")},517:e=>{e.exports=require("next/dist/compiled/next-server/app-route.runtime.prod.js")},7537:(e,t,r)=>{r.r(t),r.d(t,{originalPathname:()=>x,patchFetch:()=>y,requestAsyncStorage:()=>f,routeModule:()=>m,serverHooks:()=>g,staticGenerationAsyncStorage:()=>_});var n={};r.r(n),r.d(n,{POST:()=>l});var s=r(9303),o=r(8716),a=r(670),i=r(7070),u=r(5655),c=r(7277),d=r(9170),p=r(2953);async function l(e,{params:t}){try{let{id:e}=await t,r=await (0,u.e)(),{data:n,error:s}=await r.from("runs").select(`
        *,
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
      `).eq("id",e).single();if(s||!n)return i.NextResponse.json({error:"Run not found"},{status:404});let{data:o,error:a}=await r.from("artifacts").select("content").eq("run_id",e).eq("artifact_type","storyboard").order("created_at",{ascending:!1}).limit(1).single();if(a||!o)return i.NextResponse.json({error:"Storyboard not found. Please generate storyboard first."},{status:404});let{count:l}=await r.from("content_outputs").select("*",{count:"exact",head:!0}).eq("run_id",e);if(!((l||0)>0)&&"complete"!==n.status)return i.NextResponse.json({error:"Storyboard must be approved before generating content."},{status:400});let m=o.content,f=n.lens_versions,_=n.format_specs,g=f.json_payload?(0,p.Sg)(f.json_payload):"(No creator lens defined)",x=`
Approved Storyboard:
${JSON.stringify(m,null,2)}

---

Creator Lens Document (Full Markdown):
${g}

---

Output Format Specification:
Format: ${_.spec_name}
Category: ${_.format}
Spec Details: ${JSON.stringify(_.spec_details,null,2)}

---

Transform this storyboard into publish-ready content that matches the creator's voice and the specified format.
`.trim(),y=await (0,c.hn)(d.G.GENERATE_CONTENT,x,{temperature:.7,maxTokens:8192}),v=(0,c.RG)(y),{error:h}=await r.from("content_outputs").insert({run_id:e,content:v,version_number:1,is_current:!0,status:"final"});if(h)return console.error("Failed to save content:",h),i.NextResponse.json({error:"Failed to save content. Please try again."},{status:500});return await r.from("runs").update({status:"completed",completed_at:new Date().toISOString()}).eq("id",e),i.NextResponse.json({success:!0,data:v})}catch(e){return console.error("Content generation error:",e),i.NextResponse.json({error:"Platform is facing technical issues. Please try again later."},{status:500})}}let m=new s.AppRouteRouteModule({definition:{kind:o.x.APP_ROUTE,page:"/api/runs/[id]/content/route",pathname:"/api/runs/[id]/content",filename:"route",bundlePath:"app/api/runs/[id]/content/route"},resolvedPagePath:"/Users/andreteow/windsurf-projects/a47-newsroom-platform-andre/src/app/api/runs/[id]/content/route.ts",nextConfigOutput:"",userland:n}),{requestAsyncStorage:f,staticGenerationAsyncStorage:_,serverHooks:g}=m,x="/api/runs/[id]/content/route";function y(){return(0,a.patchFetch)({serverHooks:g,staticGenerationAsyncStorage:_})}}};var t=require("../../../../../webpack-runtime.js");t.C(e);var r=e=>t(t.s=e),n=t.X(0,[276,111,972,616],()=>r(7537));module.exports=n})();