import {setup} from './setup.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as XLSX from 'xlsx';
const pg=await setup();
await pg.exec(fs.readFileSync(new URL('../../supabase/migrations/20261230114435_stage4_membership_security_and_review.sql',import.meta.url),'utf8'));
const results=[];
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [legacyUser,newUser,other,registrar,treasurer,admin,disabled,unconfirmed]=[1,2,3,4,5,6,7,8].map(id);
const w=id(30),old=id(31),linked=id(32);
const users=new Map();
for(const [i,u] of [legacyUser,newUser,other,registrar,treasurer,admin,disabled,unconfirmed].entries()){
 const email='dummy'+i+'@example.invalid';users.set(u,{id:u,email,email_confirmed_at:u===unconfirmed?null:'2026-01-01'});
 await pg.query('insert into auth.users(id,email) values($1,$2)',[u,email]);
}
for(const [u,r,e] of [[registrar,'registrar',true],[treasurer,'treasurer',true],[admin,'superadmin',true],[disabled,'registrar',false]])await pg.query('insert into public.admin_users(auth_user_id,role,enabled) values($1,$2,$3)',[u,r,e]);
await pg.query("insert into public.registration_windows(id,calendar_year,period,opens_at,closes_at,is_enabled) values($1,2027,'january',now()-interval '1 day',now()+interval '1 day',false)",[w]);
await pg.query("insert into public.members(id,nra,full_name,normalized_name,status,source_notes) values($1,'B20230001','Dummy Legacy','dummy legacy','inactive','VERIFIKASI_IDENTITAS_PENDING')",[old]);
await pg.query("insert into public.members(id,nra,full_name,normalized_name,status,auth_user_id) values($1,'B20270003','Dummy Other','dummy other','inactive',$2)",[linked,other]);
await pg.query("insert into public.retired_nras(nra,retained_nra,reason) values('B20270005','B20230001','dummy')");
const idf=x=>{if(!/^[a-z_][a-z_0-9]*$/.test(x))throw Error('identifier '+x);return '"'+x+'"'};
function splitFields(s){let a=[],d=0,b='';for(const c of s){if(c===','&&d===0){a.push(b);b='';continue}if(c==='(')d++;if(c===')')d--;b+=c}if(b)a.push(b);return a}
function projection(fields,table){
 if(!fields||fields==='*')return 't.*';
 return splitFields(fields).map(f=>{const match=f.match(/^([a-z_0-9]+)\((.*)\)$/);if(!match)return 't.'+idf(f);
 const [,rel,cols]=match;
 const colsSql=splitFields(cols).map(c=>'r.'+idf(c)).join(',');
 if(rel==='payment_submissions'&&table==='applications')return "(select coalesce(jsonb_agg(row_to_json(s)), '[]'::jsonb) from (select "+colsSql+" from public.payment_submissions r where r.application_id=t.id) s) as payment_submissions";
 if(rel==='registration_windows'&&table==='applications')return "(select row_to_json(s) from (select "+colsSql+" from public.registration_windows r where r.id=t.window_id) s) as registration_windows";
 throw Error('unsupported relation '+rel);
 }).join(',');
}
class Query{
 constructor(table){this.table=table;this.filters=[];this.mode='select';this.fields='*';}
 select(f){this.fields=f;this.returning=true;return this}
 eq(k,v){this.filters.push([k,'=',v]);return this}
 ilike(k,v){this.filters.push([k,'ILIKE',v]);return this}
 lte(k,v){this.filters.push([k,'<=',v]);return this}
 gt(k,v){this.filters.push([k,'>',v]);return this}
 in(k,v){this.filters.push([k,'IN',v]);return this}
 order(k,o){this.orderBy=[k,o.ascending];return this}
 limit(n){this.limitBy=n;return this}
 range(a,b){this.offset=a;this.limitBy=b-a+1;return this}
 insert(v){this.mode='insert';this.values=v;return this}
 update(v){this.mode='update';this.values=v;return this}
 upsert(v,o){this.mode='upsert';this.values=v;this.upsertOptions=o;return this}
 single(){this.one='single';return this}
 maybeSingle(){this.one='maybe';return this}
 then(resolve,reject){this.run().then(resolve,reject);}
 async run(){try{
 let args=[],p=v=>{args.push(v);return '$'+args.length;};
 let q='';const table=idf(this.table);
 const where=()=>this.filters.length?' WHERE '+this.filters.map(([k,op,v])=>op==='IN'?v.length?'t.'+idf(k)+' IN ('+v.map(p).join(',')+')':'false':'t.'+idf(k)+' '+op+' '+p(v)).join(' AND '):'';
 if(this.mode==='select'){
 q='SELECT '+projection(this.fields,this.table)+' FROM public.'+table+' t'+where();
 if(this.orderBy)q+=' ORDER BY t.'+idf(this.orderBy[0])+(this.orderBy[1]?' ASC':' DESC');
 if(this.limitBy!==undefined)q+=' LIMIT '+Number(this.limitBy);
 if(this.offset!==undefined)q+=' OFFSET '+Number(this.offset);
 }else if(this.mode==='insert'||this.mode==='upsert'){
 const keys=Object.keys(this.values);q='INSERT INTO public.'+table+' AS t ('+keys.map(idf).join(',')+') VALUES ('+keys.map(k=>p(this.values[k])).join(',')+')';
 if(this.mode==='upsert')q+=' ON CONFLICT ('+this.upsertOptions.onConflict.split(',').map(idf).join(',')+') DO NOTHING';
 if(this.returning)q+=' RETURNING '+projection(this.fields,this.table);
 }else if(this.mode==='update'){
 const keys=Object.keys(this.values);q='UPDATE public.'+table+' t SET '+keys.map(k=>idf(k)+'='+p(this.values[k])).join(',')+where();
 if(this.returning)q+=' RETURNING '+projection(this.fields,this.table);
 }
 const response=await pg.query(q,args); const rows=response.rows??[];
 if(this.one&&rows.length>1)return {data:null,error:{code:'PGRST116',message:'Multiple rows'}};
 if(this.one==='single'&&rows.length!==1)return {data:null,error:{code:'PGRST116',message:'Single row expected'}};
 return {data:this.one?(rows[0]??null):rows,error:null}
 }catch(e){return {data:null,error:{code:e.code,message:e.message}}}}
}
const db={
 from:t=>new Query(t),
 auth:{getUser:async token=>users.has(token)?{data:{user:users.get(token)},error:null}:{data:{},error:{message:'invalid'}}},
 storage:{from:bucket=>({list:async prefix=>({data:(await pg.query("select split_part(name,'/',2) as name from storage.objects where bucket_id=$1 and split_part(name,'/',1)=$2",[bucket,prefix])).rows,error:null})})},
 rpc:(func,args)=>({single:async()=>{try{let vals=Object.values(args);let data=(await pg.query('select * from public.'+idf(func)+'('+vals.map((_,i)=>'$'+(i+1)).join(',')+')',vals)).rows[0];return {data,error:null}}catch(e){return {data:null,error:{code:e.code,message:e.message}}}}})
};
let handle;
const source=fs.readFileSync(new URL('../../supabase/functions/membership-api/index.ts',import.meta.url),'utf8').replace(/^import .*;\s*$/gm,'');
vm.runInNewContext(source,{createClient:()=>db,XLSX,Deno:{env:{get:()=>undefined},serve:f=>{handle=f}},Response,Request,Headers,URL,Intl,Date,Map,Set,console:{error:()=>{}}});
async function invoke(action,user,body={}){const req=new Request('https://dummy.example.invalid',{method:'POST',headers:user?{Authorization:'Bearer '+user,'Content-Type':'application/json'}:{'Content-Type':'application/json'},body:JSON.stringify({action,...body})});const res=await handle(req);if(res.headers.get('Content-Type')?.includes('spreadsheetml'))return {status:res.status,bytes:new Uint8Array(await res.arrayBuffer())};return {status:res.status,data:await res.json()};}
async function check(label,fn){try{await fn();results.push({label,status:'PASS'})}catch(e){results.push({label,status:'FAIL',message:e.message})}}
const must=(res,status)=>{assert.equal(res.status,status,JSON.stringify(res.data));return res.data};
const sample={kind:'renewal',nra:'b20270005',fullName:'Dummy Legacy',whatsapp:'080000000000',province:'Dummy Provinsi',category:'Anggota biasa',consent:true,institution:'Dummy Institute'};
let app1,app2,pay1,pay2;
await check('Public closed window, anonymous and unconfirmed sessions',async()=>{assert.equal(must(await invoke('registration-window',null),200).open,false);must(await invoke('member-dashboard',null),401);must(await invoke('member-dashboard',unconfirmed),401);must(await invoke('submit-application',legacyUser,sample),409)});
await pg.query('update public.registration_windows set is_enabled=true where id=$1',[w]);
await check('Dummy renewal using retired number is flagged, not auto-linked',async()=>{let out=must(await invoke('submit-application',legacyUser,sample),201);app1=out.application.id;assert.equal(out.memberLinked,false);let a=(await pg.query('select requested_nra,possible_duplicate from public.applications where id=$1',[app1])).rows[0];assert.equal(a.requested_nra,'B20270005');assert.equal(a.possible_duplicate,true)});
await check('Duplicate submission blocked',async()=>must(await invoke('submit-application',legacyUser,sample),409));
await check('Registrar sees retired-to-canonical mapping; treasury does not',async()=>{let a=must(await invoke('admin-dashboard',registrar),200).applications[0];assert.equal(a.legacy_reference.state,'retired');assert.equal(a.legacy_reference.canonicalNra,'B20230001');assert.equal(a.legacy_reference.identityReview,true);let b=must(await invoke('admin-dashboard',treasurer),200).applications[0];assert.equal(b.legacy_reference,undefined);assert.equal(b.email,undefined);assert.equal(b.whatsapp,undefined)});
await check('Ordinary member and disabled role denied admin dashboard',async()=>{must(await invoke('admin-dashboard',legacyUser),403);must(await invoke('admin-dashboard',disabled),403)});
await check('Registrar requests correction; wrong account cannot revise',async()=>{must(await invoke('review-application',registrar,{applicationId:app1,decision:'needs_correction',note:'Verify canonical number'}),200);must(await invoke('revise-application',other,{...sample,applicationId:app1,nra:'B20230001'}),409)});
await check('Member corrects same application to canonical NRA; still requires review',async()=>{let a=must(await invoke('revise-application',legacyUser,{...sample,applicationId:app1,nra:'b20230001'}),200);assert.equal(a.application.id,app1);let b=must(await invoke('admin-dashboard',registrar),200).applications[0];assert.equal(b.legacy_reference.state,'canonical');assert.equal(b.possible_duplicate,true)});
await check('New member application and no NRA before approval',async()=>{let a=must(await invoke('submit-application',newUser,{...sample,kind:'new',nra:'',fullName:'Dummy New'}),201);app2=a.application.id;assert.equal((await pg.query('select requested_nra from public.applications where id=$1',[app2])).rows[0].requested_nra,null)});
const payload=(a)=>({applicationId:a,evidencePath:a+'/dummy.pdf',amountIdr:200000,paidOn:'2026-12-29'});
await check('Missing proof, wrong amount, invalid date and foreign application rejected',async()=>{must(await invoke('attach-payment',legacyUser,payload(app1)),400);must(await invoke('attach-payment',legacyUser,{...payload(app1),amountIdr:100}),400);must(await invoke('attach-payment',legacyUser,{...payload(app1),paidOn:'2027-02-30'}),400);must(await invoke('attach-payment',other,payload(app1)),404)});
for(const [a,u] of [[app1,legacyUser],[app2,newUser]]){await pg.exec('SET ROLE authenticated');await pg.query("select set_config('request.jwt.claim.sub',$1,false)",[u]);await pg.query("insert into storage.objects(bucket_id,name) values('payment-evidence',$1)",[a+'/dummy.pdf']);await pg.exec('RESET ROLE');}
await check('Both evidence records attach under application period, second proof blocked',async()=>{for(const [a,u] of [[app1,legacyUser],[app2,newUser]]){let p=must(await invoke('attach-payment',u,payload(a)),201).payment;assert.equal(p.calendar_year,2027);if(a===app1)pay1=p.id;else pay2=p.id;}must(await invoke('attach-payment',legacyUser,payload(app1)),409)});
await check('Registrar cannot verify payment; treasurer requires reason for rejection',async()=>{must(await invoke('verify-payment',registrar,{paymentId:pay1,decision:'verified'}),403);must(await invoke('verify-payment',treasurer,{paymentId:pay1,decision:'rejected'}),400)});
await check('Treasurer verifies both payments; repeat decision blocked',async()=>{for(const p of [pay1,pay2])must(await invoke('verify-payment',treasurer,{paymentId:p,decision:'verified'}),200);must(await invoke('verify-payment',treasurer,{paymentId:pay1,decision:'verified'}),409)});
await check('Treasurer cannot approve and admin must verify identity for legacy',async()=>{must(await invoke('review-application',treasurer,{applicationId:app1,decision:'approve',duplicateChecked:true}),403);must(await invoke('review-application',admin,{applicationId:app1,decision:'approve',duplicateChecked:false}),409)});
await check('Legacy keeps canonical NRA, contact update only after approval, card-ready member and dues',async()=>{let out=must(await invoke('review-application',admin,{applicationId:app1,decision:'approve',duplicateChecked:true}),200);assert.equal(out.member.assigned_nra,'B20230001');let dash=must(await invoke('member-dashboard',legacyUser),200);assert.equal(dash.member.nra,'B20230001');assert.equal(dash.member.full_name,'Dummy Legacy');assert.equal(dash.member.whatsapp,'080000000000');assert.equal(dash.member.status,'active');assert.equal(dash.dues[0].calendar_year,2027);assert.equal(dash.applications.length,1)});
await check('New member gets next NRA after retained and retired numbers',async()=>{let a=must(await invoke('review-application',admin,{applicationId:app2,decision:'approve'}),200);assert.equal(a.member.assigned_nra,'B20270006');let dash=must(await invoke('member-dashboard',newUser),200);assert.equal(dash.member.nra,'B20270006');assert.equal(dash.applications.length,1)});
await check('Other account cannot see private member or application data',async()=>{let d=must(await invoke('member-dashboard',other),200);assert.equal(d.member.nra,'B20270003');assert.equal(d.applications.length,0);assert.equal(d.dues.length,0)});
await check('Export only admin; XLSX has master and dues from dummy data',async()=>{must(await invoke('export-members',registrar),403);must(await invoke('export-members',treasurer),403);let r=await invoke('export-members',admin);assert.equal(r.status,200);const book=XLSX.read(r.bytes,{type:'array'});assert.deepEqual(book.SheetNames,['Master Anggota','Iuran Tahunan']);assert.equal(XLSX.utils.sheet_to_json(book.Sheets['Master Anggota']).length,3);assert.equal(XLSX.utils.sheet_to_json(book.Sheets['Iuran Tahunan']).length,2)});
await check('Approved applications prevent repeat approval and re-submission',async()=>{must(await invoke('review-application',admin,{applicationId:app1,decision:'approve',duplicateChecked:true}),409);must(await invoke('submit-application',legacyUser,{...sample,nra:'B20230001'}),409)});
await check('Same-year second registration window cannot collect annual dues again',async()=>{await pg.query('update public.registration_windows set is_enabled=false where id=$1',[w]);await pg.query("insert into public.registration_windows(id,calendar_year,period,opens_at,closes_at,is_enabled) values($1,2027,'june',now()-interval '1 day',now()+interval '1 day',true)",[id(50)]);must(await invoke('submit-application',legacyUser,{...sample,nra:'B20230001'}),409)});
console.log(JSON.stringify(results,null,2));await pg.close();
if(results.some(x=>x.status==='FAIL'))process.exitCode=1;
