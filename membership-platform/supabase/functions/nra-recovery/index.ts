import { createClient } from "npm:@supabase/supabase-js@2";
const url=Deno.env.get("SUPABASE_URL")??"";
const keys=JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")??"{}");
const db=createClient(url,keys.default??Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")??"",{auth:{persistSession:false,autoRefreshToken:false}});
const allowed=new Set(["https://aeevi.org","https://www.aeevi.org","http://127.0.0.1:5500","http://localhost:5500"]);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nraPattern=/^B\d{8}$/;
const trim=(v,max)=>typeof v==="string"?v.trim().slice(0,max):"";
const columns="id,requester_id,email,status,resolved_member_id,created_at";
function cors(req){const origin=req.headers.get("origin")??"";return {"Access-Control-Allow-Origin":allowed.has(origin)?origin:"https://aeevi.org","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info","Access-Control-Allow-Methods":"POST,OPTIONS","Vary":"Origin","Cache-Control":"no-store"};}
function out(req,data,status=200){return new Response(JSON.stringify(data),{status,headers:{...cors(req),"Content-Type":"application/json; charset=utf-8"}});}
async function ownMember(userId){const {data,error}=await db.from("members").select("nra").eq("auth_user_id",userId).maybeSingle();if(error)throw error;return data;}
async function ownRequest(userId){const {data,error}=await db.from("nra_recovery_requests").select(columns).eq("requester_id",userId).maybeSingle();if(error)throw error;return data;}
async function status(req,user,email){
 const member=await ownMember(user.id);if(member?.nra)return out(req,{state:"linked",nra:member.nra});
 const request=await ownRequest(user.id);if(!request)return out(req,{state:"none"});
 if(request.email.toLowerCase()!==email)return out(req,{state:"contact"});
 if(request.status==="resolved"){
  const {data:match,error}=await db.from("members").select("nra,auth_user_id").eq("id",request.resolved_member_id).maybeSingle();if(error)throw error;
  if(match?.nra && (!match.auth_user_id||match.auth_user_id===user.id))return out(req,{state:"resolved",nra:match.nra});
  return out(req,{state:"contact"});
 }
 return out(req,{state:request.status,submitted_at:request.created_at});
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors(req)});if(req.method!=="POST")return out(req,{error:"Metode tidak valid."},405);
 let body;try{body=await req.json()}catch{return out(req,{error:"Permintaan tidak valid."},400)}
 if(!body||typeof body!=="object")return out(req,{error:"Permintaan tidak valid."},400);
 try{
  const token=req.headers.get("authorization")?.replace(/^Bearer\s+/i,"");
  if(!token)return out(req,{error:"Masuk dengan email terverifikasi."},401);
  const {data:auth,error:authError}=await db.auth.getUser(token);
  const user=auth?.user,email=(user?.email??"").toLowerCase();
  if(authError||!user?.email_confirmed_at||!email)return out(req,{error:"Masuk dengan email terverifikasi."},401);
  if(body.action==="status")return await status(req,user,email);
  if(body.action==="request"){
   if(body.consent!==true)return out(req,{error:"Persetujuan penggunaan data diperlukan."},400);
   const full_name=trim(body.fullName,180),whatsapp=trim(body.whatsapp,40),province=trim(body.province,100),context=trim(body.context,300);
   if(full_name.length<3||whatsapp.replace(/\D/g,"").length<8||province.length<2)return out(req,{error:"Lengkapi nama, nomor WhatsApp dan provinsi."},400);
   if((await ownMember(user.id))?.nra||await ownRequest(user.id))return await status(req,user,email);
   const {error}=await db.from("nra_recovery_requests").insert({requester_id:user.id,email,full_name,whatsapp,province,context});
   if(error&&error.code!=="23505")throw error;
   return await status(req,user,email);
  }
  const {data:admin,error:roleError}=await db.from("admin_users").select("role").eq("auth_user_id",user.id).eq("enabled",true).maybeSingle();
  if(roleError||!admin||!["registrar","membership_admin","superadmin"].includes(admin.role))return out(req,{error:"Akses sekretariat/admin diperlukan."},403);
  if(body.action==="admin-list"){
   const page=Math.min(10000,Math.max(1,Math.floor(Number(body.page)||1))),size=25;
   const {data, count,error}=await db.from("nra_recovery_requests").select("id,full_name,email,whatsapp,province,context,created_at",{count:"exact"}).eq("status","pending").order("created_at").order("id").range((page-1)*size,page*size-1);
   if(error)throw error;return out(req,{requests:data??[],total:count??0,page});
  }
  if(body.action==="admin-resolve"){
   const id=trim(body.id,36),decision=trim(body.decision,12);
   if(!uuid.test(id)||!["resolved","rejected"].includes(decision)||body.identityVerified!==true)return out(req,{error:"Konfirmasi pemeriksaan identitas diperlukan."},400);
   const {data:request,error:reqError}=await db.from("nra_recovery_requests").select(columns).eq("id",id).eq("status","pending").maybeSingle();
   if(reqError)throw reqError;if(!request)return out(req,{error:"Permintaan tidak lagi menunggu pemeriksaan."},409);
   let resolved_member_id=null;
   if(decision==="resolved"){
    const nra=trim(body.nra,24).toUpperCase();if(!nraPattern.test(nra))return out(req,{error:"Gunakan NRA canonical dari master."},400);
    const {data:member,error:memberError}=await db.from("members").select("id,auth_user_id").eq("nra",nra).maybeSingle();
    if(memberError)throw memberError;if(!member||(member.auth_user_id&&member.auth_user_id!==request.requester_id))return out(req,{error:"NRA tidak tersedia untuk pemulihan ini. Periksa master dan akun terkait."},409);
    const {data:retired,error:retiredError}=await db.from("retired_nras").select("nra").eq("nra",nra).maybeSingle();
    if(retiredError)throw retiredError;if(retired)return out(req,{error:"Gunakan NRA yang dipertahankan, bukan NRA lama yang dinonaktifkan."},409);
    resolved_member_id=member.id;
   }
   const {data:changed,error}=await db.from("nra_recovery_requests").update({status:decision,resolved_member_id,reviewed_by:user.id,reviewed_at:new Date().toISOString()}).eq("id",id).eq("status","pending").select("id").maybeSingle();
   if(error?.code==="23505")return out(req,{error:"NRA ini sudah dipulihkan pada permintaan lain. Lakukan verifikasi manual."},409);
   if(error)throw error;if(!changed)return out(req,{error:"Permintaan telah diproses pengurus lain."},409);
   return out(req,{ok:true,state:decision});
  }
  return out(req,{error:"Aksi tidak dikenali."},404);
 }catch(e){console.error("nra-recovery error",e?.code??"unexpected");return out(req,{error:"Layanan Cek NRA belum dapat memproses permintaan. Coba lagi atau hubungi sekretariat."},500);}
});