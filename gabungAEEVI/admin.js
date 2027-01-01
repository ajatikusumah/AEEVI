const config = window.AEEVI_SUPABASE_CONFIG || {};
const $ = id => document.getElementById(id);
const authBox=$("admin-auth"), gate=$("admin-gate"), panel=$("admin-panel"), queue=$("application-queue");
let supabase, currentRole=null, currentUserId=null, loading=false, busy=false, requestVersion=0, page=1, pageCount=1, lastResult=null;
const roles={
 registrar:{label:"Sekretariat",description:"Periksa profil dan NRA, tandai pengajuan sedang diperiksa, minta perbaikan atau tolak. Bukti pembayaran tetap privat.",review:true,payment:false,approve:false,export:false},
 treasurer:{label:"Bendahara",description:"Cocokkan bukti pembayaran dengan penerimaan bank. Akses profil dibatasi pada informasi yang diperlukan untuk pencocokan.",review:false,payment:true,approve:false,export:false},
 membership_admin:{label:"Admin keanggotaan",description:"Verifikasi dan putuskan pengajuan setelah pembayaran terverifikasi; akses ekspor master sesuai kewenangan.",review:true,payment:true,approve:true,export:true},
 superadmin:{label:"Superadmin",description:"Seluruh akses pengelolaan keanggotaan sesuai kebijakan AEEVI.",review:true,payment:true,approve:true,export:true}
};
const appLabels={submitted:"Baru masuk",under_review:"Dalam pemeriksaan",needs_correction:"Perlu perbaikan",approved:"Disetujui",rejected:"Ditolak",withdrawn:"Ditarik"};
const payLabels={none:"Belum ada bukti",pending:"Menunggu validasi",verified:"Bukti terverifikasi",rejected:"Bukti ditolak"};
const decisionStates=new Set(["submitted","under_review"]);
const openStates=new Set(["submitted","under_review","needs_correction"]);
const tag=(name,className,text)=>{const el=document.createElement(name);if(className)el.className=className;if(text!==undefined)el.textContent=String(text);return el};
const button=(label,className,handler,disabled=false)=>{const el=tag("button",className,label);el.type="button";el.disabled=disabled;el.addEventListener("click",handler);return el};
const formatDate=value=>value?new Date(value).toLocaleString("id-ID",{timeZone:"Asia/Jakarta",dateStyle:"medium",timeStyle:"short"})+" WIB":"—";
const rupiah=value=>"Rp"+Number(value??0).toLocaleString("id-ID");
function message(text,type=""){const el=$("queue-message");el.textContent=text;el.className=("form-message "+type).trim()}
function loginMessage(text,type=""){const el=$("admin-message");el.textContent=text;el.className=("form-message "+type).trim()}
async function call(action,payload={}){
 const {data,error}=await supabase.functions.invoke("membership-api",{body:{action,...payload}});
 if(error){let detail=error.message||"Permintaan gagal.";try{detail=(await error.context.json()).error||detail}catch{}const e=new Error(detail);e.status=Number(error.context?.status||error.status||0);throw e}
 if(data?.error)throw new Error(data.error);return data
}
function clearData(){clearNraAdmin();currentRole=null;lastResult=null;queue.replaceChildren();$("summary-grid").replaceChildren();$("admin-account").textContent="";$("role-description").textContent="";$("export-members").hidden=true;$("queue-count").textContent="";$("page-indicator").textContent="";$("registration-state").textContent="";$("window-filter").replaceChildren(new Option("Semua periode",""));$("queue-filters").reset();$("page-size").value="15";message("");}
function showGate(title,detail,retry=false){authBox.hidden=true;panel.hidden=true;gate.hidden=false;$("gate-title").textContent=title;$("gate-message").textContent=detail;$("retry-access").hidden=!retry}
function showLogin(){requestVersion++;loading=false;busy=false;currentUserId=null;page=1;pageCount=1;clearData();authBox.hidden=false;gate.hidden=true;panel.hidden=true}
let nraAdminPage=1,nraAdminVersion=0;
function clearNraAdmin(){nraAdminVersion++;nraAdminPage=1;$("nra-admin-panel").hidden=true;$("nra-admin-queue").replaceChildren();$("nra-admin-message").textContent="";$("nra-admin-count").textContent=""}
async function callNra(action,payload={}){const {data,error}=await supabase.functions.invoke("nra-recovery",{body:{action,...payload}});if(error){let msg=error.message;try{msg=(await error.context.json()).error||msg}catch{}throw new Error(msg||"Layanan Cek NRA belum tersedia.")}return data}
function nraAdminMessage(txt,tone=""){const node=$("nra-admin-message");node.textContent=txt;node.className=("form-message "+tone).trim()}
async function loadNraAdmin(){
 if(!["registrar","membership_admin","superadmin"].includes(currentRole)){clearNraAdmin();return}
 const v=++nraAdminVersion,id=currentUserId;$("nra-admin-panel").hidden=false;$("nra-admin-refresh").disabled=true;nraAdminMessage("Memuat permintaan…");
 try{
 const result=await callNra("admin-list",{page:nraAdminPage});if(v!==nraAdminVersion||id!==currentUserId)return;
 const root=$("nra-admin-queue");root.replaceChildren();const requests=result.requests||[],total=result.total||0;
 if(!requests.length&&nraAdminPage>1){nraAdminPage--;return void loadNraAdmin()}
 if(!requests.length)root.append(tag("p","admin-help","Belum ada permintaan Cek NRA yang menunggu."));
 for(const r of requests){
 const card=tag("article","admin-card");card.append(tag("h3","",r.full_name),tag("p","admin-help","Masuk "+formatDate(r.created_at)),tag("p","","Email terverifikasi: "+r.email),tag("p","","WhatsApp: "+r.whatsapp+" · Wilayah: "+r.province),tag("p","",r.context?"Info tambahan: "+r.context:"Tidak ada informasi tambahan."));
 const form=tag("form","join-form"),label=tag("label","","NRA canonical dari master"),input=tag("input");input.maxLength=9;input.placeholder="B20230001";input.autocomplete="off";label.append(input);
 const check=tag("label","admin-check"),cb=tag("input");cb.type="checkbox";check.append(cb,document.createTextNode(" Identitas telah diperiksa melalui master dan kanal resmi; NRA bukan milik orang lain."));
 const actions=tag("div","admin-buttons"),approve=button("Tampilkan NRA kepada pemohon","admin-primary",()=>decide("resolved")),reject=button("Perlu bantuan manual","admin-secondary",()=>decide("rejected"));actions.append(approve,reject);form.append(label,check,actions);card.append(form);root.append(card);
 form.addEventListener("submit",e=>e.preventDefault());
 async function decide(decision){if(!cb.checked){nraAdminMessage("Konfirmasi hasil pemeriksaan identitas terlebih dahulu.","error");return}if(decision==="resolved"&&!/^B\d{8}$/.test(input.value.trim().toUpperCase())){nraAdminMessage("Isi NRA canonical B diikuti delapan angka.","error");return}
 if(!window.confirm(decision==="resolved"?"Tampilkan NRA ini kepada akun pemohon yang sudah Anda verifikasi?":"Tandai permintaan ini untuk bantuan manual?"))return;
 approve.disabled=true;reject.disabled=true;try{await callNra("admin-resolve",{id:r.id,decision,nra:input.value.trim(),identityVerified:true});if(id!==currentUserId)return;nraAdminMessage("Keputusan tersimpan.","success");await loadNraAdmin()}catch(err){if(id===currentUserId)nraAdminMessage(err.message,"error")}finally{approve.disabled=false;reject.disabled=false}}
 }
 $("nra-admin-count").textContent=total+" permintaan menunggu · Halaman "+nraAdminPage;$("nra-admin-prev").disabled=nraAdminPage<=1;$("nra-admin-next").disabled=nraAdminPage*25>=total;nraAdminMessage("");
 }catch(err){if(v===nraAdminVersion){$("nra-admin-queue").replaceChildren();nraAdminMessage(err.message,"error")}}finally{if(v===nraAdminVersion)$("nra-admin-refresh").disabled=false}
}
$("nra-admin-refresh").addEventListener("click",()=>loadNraAdmin());
$("nra-admin-prev").addEventListener("click",()=>{if(nraAdminPage>1){nraAdminPage--;loadNraAdmin()}});
$("nra-admin-next").addEventListener("click",()=>{nraAdminPage++;loadNraAdmin()});
function markBusy(value){busy=value;queue.querySelectorAll("button").forEach(b=>b.disabled=value||b.dataset.blocked==="true");$("refresh-queue").disabled=value}
function filterPayload(){return {windowId:$("window-filter").value,status:$("status-filter").value,kind:$("kind-filter").value,paymentState:$("payment-filter").value,duplicateOnly:$("duplicate-filter").checked,searchBy:$("search-by").value,search:$("queue-search").value,sort:$("sort-filter").value,page,pageSize:Number($("page-size").value)}}
function setWindowOptions(windows,selected){const selector=$("window-filter");selector.replaceChildren(new Option("Semua periode",""));for(const w of windows){const month=w.period==="january"?"Januari":"Juni";const state=w.open?"Dibuka":w.is_enabled?"Terjadwal / selesai":"Nonaktif";selector.append(new Option(month+" "+w.calendar_year+" · "+state,w.id))}if([...selector.options].some(opt=>opt.value===selected))selector.value=selected}
function renderSummary(summary){
 const root=$("summary-grid");root.replaceChildren();
 const specs=[
 ["Total pengajuan",summary.total,summary.new+" baru · "+summary.renewal+" ulang","",{}],
 ["Baru masuk",summary.submitted,"Menunggu pemeriksaan","",{status:"submitted"}],
 ["Dalam pemeriksaan",summary.under_review,"Sedang ditangani","",{status:"under_review"}],
 ["Perlu perbaikan",summary.needs_correction,"Menunggu pemohon","warn",{status:"needs_correction"}],
 ["Bukti menunggu",summary.pending_payment,"Pengajuan belum selesai","warn",null],
 ["Bukti terverifikasi",summary.verified_payment,"Pengajuan belum selesai","good",null],
 ["Belum ada / ditolak",summary.no_payment+summary.rejected_payment,summary.no_payment+" belum ada · "+summary.rejected_payment+" ditolak","warn",null],
 ["Perlu cek duplikasi",summary.duplicate_review,"Pengajuan belum selesai","alert",{duplicate:true}],
 ["Disetujui",summary.approved,"Keputusan akhir","good",{status:"approved"}],
 ["Ditolak",summary.rejected,"Keputusan akhir","alert",{status:"rejected"}],
 ["Ditarik",summary.withdrawn,"Pengajuan ditarik","", {status:"withdrawn"}],
 ["Perlu keputusan akhir",summary.final_review,"Pembayaran terverifikasi; tetap perlu pemeriksaan data","good",null],
 ];
 for(const [label,value,detail,tone,filter] of specs){if(currentRole==="treasurer"&&label==="Perlu cek duplikasi")continue;const card=tag("article","admin-stat "+tone);const content=filter?button("", "",()=>{resetFilters(false);if(filter.status)$("status-filter").value=filter.status;if(filter.duplicate)$("duplicate-filter").checked=true;page=1;loadDashboard()}):tag("div");if(filter)content.setAttribute("aria-label","Filter: "+label);content.append(tag("span","stat-label",label),tag("strong","stat-value",value??0),tag("small","",detail));card.append(content);root.append(card)}
}
function pill(label,tone=""){return tag("span","admin-pill "+tone,label)}
function detail(dl,label,value){const row=tag("div","admin-detail");row.append(tag("dt","",label),tag("dd","",value||"—"));dl.append(row)}
function appStatusTone(status){return status==="approved"?"good":status==="rejected"?"bad":status==="needs_correction"?"warn":""}
function payTone(state){return state==="verified"?"good":state==="rejected"?"bad":state==="pending"?"warn":""}
async function performAction(action,payload,success){
 if(busy||!currentRole)return;
 markBusy(true);message("Memproses keputusan…");
 try{await call(action,payload);markBusy(false);await loadDashboard();message(success,"success")}
 catch(err){markBusy(false);message(err.message,"error")}
}
async function proofLink(p,container){
 if(!roles[currentRole]?.payment||!p.evidence_object_path)return;
 const {data,error}=await supabase.storage.from("payment-evidence").createSignedUrl(p.evidence_object_path,90);
 if(error||!data?.signedUrl){message(error?.message||"Bukti tidak tersedia.","error");return}
 const u=tag("a","admin-linkbtn","Buka bukti (tautan 90 detik) ↗");u.href=data.signedUrl;u.target="_blank";u.rel="noopener noreferrer";container.append(u);message("Tautan bukti tersedia selama 90 detik.");
}
function paymentBlock(app,p,role){
 const outer=tag("div","admin-proof");outer.append(pill(payLabels[p.status]||p.status,payTone(p.status)));
 outer.append(tag("p","",rupiah(p.amount_idr)+" · Tahun "+p.calendar_year+(p.paid_on?" · Tanggal bayar "+p.paid_on:"")));
 if(p.treasurer_note)outer.append(tag("p","admin-note-box","Catatan bendahara: "+p.treasurer_note));
 const actions=tag("div","admin-buttons");
 if(p.evidence_object_path){const btn=button("Siapkan tautan bukti","admin-secondary",async()=>{btn.disabled=true;try{await proofLink(p,actions)}catch(e){message(e.message,"error")}finally{btn.disabled=false}});actions.append(btn)}
 if(role.payment&&p.status==="pending"&&openStates.has(app.status)){
 actions.append(button("Validasi pembayaran","admin-primary",()=>{if(!window.confirm("Sudah cocokkan bukti pembayaran dengan penerimaan bank AEEVI? Validasi "+rupiah(p.amount_idr)+" untuk pengajuan ini."))return;performAction("verify-payment",{paymentId:p.id,decision:"verified"},"Pembayaran berhasil divalidasi.")}));
 actions.append(button("Tolak bukti","admin-danger",()=>{const note=window.prompt("Alasan penolakan bukti pembayaran (wajib):");if(!note?.trim())return;performAction("verify-payment",{paymentId:p.id,decision:"rejected",note:note.trim()},"Bukti ditolak; pemohon dapat mengunggah ulang.")}));}
 outer.append(actions);return outer
}
function renderQueue(result){
 const role=roles[currentRole], windows=new Map((result.windows??[]).map(w=>[w.id,w]));
 queue.replaceChildren();const apps=result.applications??[];
 $("queue-count").textContent=result.pagination.total+" pengajuan sesuai filter";
 if(!apps.length){queue.append(tag("p","admin-empty",result.pagination.total===0?"Tidak ada pengajuan yang cocok. Ubah filter atau pilih periode lain.":"Tidak ada pengajuan pada halaman ini."));return}
 for(const app of apps){
  const card=tag("article","admin-app"), top=tag("div","admin-app-top"), heading=tag("div");
  heading.append(tag("h3","",app.full_name||"Nama belum tersedia"));const win=windows.get(app.window_id);
  heading.append(tag("p","",(app.kind==="new"?"Anggota baru":"Registrasi ulang")+" · "+(win?(win.period==="january"?"Januari":"Juni")+" "+win.calendar_year:"Periode tidak ditemukan")+" · Dikirim "+formatDate(app.submitted_at)));
  const pills=tag("div","admin-pills");pills.append(pill(appLabels[app.status]||app.status,appStatusTone(app.status)),pill(payLabels[app.payment_state]||"Status belum diketahui",payTone(app.payment_state)));
  if(app.possible_duplicate&&openStates.has(app.status))pills.append(pill("Cek duplikasi","warn"));top.append(heading,pills);card.append(top);
  const dl=tag("dl","admin-details");detail(dl,"NRA pengajuan",app.requested_nra||"Belum ada (anggota baru)");
  if(currentRole!=="treasurer"){detail(dl,"Institusi",app.institution);detail(dl,"Disiplin / kategori",[app.discipline,app.category].filter(Boolean).join(" · "));detail(dl,"Wilayah",[app.city_or_regency,app.province].filter(Boolean).join(", "));detail(dl,"Email",app.email);detail(dl,"WhatsApp",app.whatsapp)}
  card.append(dl);
  if(role.review&&app.kind==="renewal"&&app.legacy_reference){
    const ref=app.legacy_reference;
    const msg=ref.state==="retired"?"NRA yang diajukan sudah dikeluarkan; setelah identitas diperiksa, minta pemohon perbaiki ke NRA canonical "+(ref.canonicalNra||"yang tercatat")+".":ref.state==="unknown"?"NRA belum ditemukan di master; minta pemohon perbaiki atau verifikasi dokumen sumber.":"Master NRA: "+ref.canonicalNra+" · "+ref.canonicalName+(ref.identityReview?" · Identitas dari master masih perlu verifikasi.":" · Cocokkan identitas sebelum menyetujui.");
    card.append(tag("p","admin-note-box",msg+(ref.state==="retired"&&ref.canonicalName?" Nama master: "+ref.canonicalName:"")));
  }
  if(app.reviewer_note)card.append(tag("p","admin-note-box","Catatan pengurus: "+app.reviewer_note));
  if(role.payment){const proofs=tag("div","admin-proof-list");proofs.append(tag("h3","","Bukti pembayaran"));if((app.payment_submissions??[]).length){for(const p of app.payment_submissions)proofs.append(paymentBlock(app,p,role))}else proofs.append(tag("p","admin-help","Belum ada bukti pembayaran pada pengajuan ini."));card.append(proofs)}
  const actions=tag("div","admin-actions");
  if(role.review&&decisionStates.has(app.status)){
   if(app.status==="submitted")actions.append(button("Mulai pemeriksaan","admin-secondary",()=>performAction("review-application",{applicationId:app.id,decision:"under_review"},"Pengajuan ditandai dalam pemeriksaan.")));
   actions.append(button("Minta perbaikan","admin-secondary",()=>{const note=window.prompt("Perbaikan yang perlu dilakukan pemohon (wajib):");if(!note?.trim())return;performAction("review-application",{applicationId:app.id,decision:"needs_correction",note:note.trim()},"Catatan perbaikan disimpan.")}));
   actions.append(button("Tolak pengajuan","admin-danger",()=>{const note=window.prompt("Alasan penolakan pengajuan (wajib):");if(!note?.trim())return;if(!window.confirm("Tolak pengajuan ini?"))return;performAction("review-application",{applicationId:app.id,decision:"rejected",note:note.trim()},"Pengajuan ditolak.")}));
  }
  if(role.approve&&decisionStates.has(app.status)){
   const paid=app.payment_state==="verified";
   const unresolvedNra=app.kind==="renewal"&&app.legacy_reference&&app.legacy_reference.state!=="canonical";
   const approve=button("Setujui keanggotaan","admin-primary",()=>{let duplicateChecked=false;if(app.possible_duplicate){duplicateChecked=window.confirm("Ada kemungkinan duplikasi atau NRA belum tertaut. Saya sudah mencocokkan identitas dan NRA dengan master anggota. Lanjut?");if(!duplicateChecked)return}if(!window.confirm("Setujui keanggotaan ini? Pembayaran telah terverifikasi dan data sudah diperiksa. NRA baru diterbitkan hanya untuk anggota baru."))return;performAction("review-application",{applicationId:app.id,decision:"approve",duplicateChecked},"Keanggotaan berhasil disetujui.")},!paid||unresolvedNra);
   if(!paid||unresolvedNra){approve.dataset.blocked="true";approve.title=unresolvedNra?"Perbaiki NRA agar cocok dengan master terlebih dahulu":"Pembayaran harus terverifikasi terlebih dahulu"}actions.append(approve)
  }
  if(actions.childElementCount)card.append(actions);
  queue.append(card);
 }
}
function renderPager(p){page=p.page;pageCount=p.pages;$("page-indicator").textContent="Halaman "+p.page+" dari "+p.pages;$("prev-page").disabled=p.page<=1;$("next-page").disabled=p.page>=p.pages}
async function loadDashboard(){
 if(!currentUserId)return;
 const thisRequest=++requestVersion;const payload=filterPayload();loading=true;
 $("refresh-queue").disabled=true;
 if(!currentRole)showGate("Memeriksa akses pengurus…","Sedang memverifikasi peran melalui server.");
 else message("Memuat pengajuan…");
 queue.replaceChildren();
 try{
  const result=await call("admin-dashboard",payload);
  if(thisRequest!==requestVersion||!currentUserId)return;
  if(!roles[result.role])throw new Error("Akun tidak memiliki peran pengurus yang valid.");
  currentRole=result.role;lastResult=result;const role=roles[currentRole];
  authBox.hidden=true;gate.hidden=true;panel.hidden=false;
  $("admin-account").textContent=(result.email||"Akun pengurus")+" · "+role.label;
  $("role-description").textContent=role.description;$("export-members").hidden=!role.export;
  for(const opt of $("search-by").options){opt.disabled=currentRole==="treasurer"&&!["full_name","requested_nra"].includes(opt.value);opt.hidden=opt.disabled}if($("search-by").selectedOptions[0]?.disabled)$("search-by").value="full_name";
  $("duplicate-filter").disabled=currentRole==="treasurer";$("duplicate-filter").closest("label").hidden=currentRole==="treasurer";if(currentRole==="treasurer")$("duplicate-filter").checked=false;
  setWindowOptions(result.windows??[],payload.windowId);const open=(result.windows??[]).find(w=>w.open),state=$("registration-state");state.className="admin-notice "+(open?"open":"closed");state.textContent=open?"Pendaftaran dibuka · "+(open.period==="january"?"Januari":"Juni")+" "+open.calendar_year:"Pendaftaran sedang ditutup. Dashboard tetap dapat digunakan untuk memantau dan memeriksa pengajuan yang telah ada.";
  renderSummary(result.summary??{});renderQueue(result);renderPager(result.pagination);void loadNraAdmin();message("Data dimuat · "+new Date().toLocaleString("id-ID",{timeZone:"Asia/Jakarta"})+" WIB");
 }catch(err){
  if(thisRequest!==requestVersion)return;
  clearData();showGate(err.status===403?"Akses pengurus tidak tersedia":"Dashboard belum dapat dimuat",err.status===403?"Akun ini belum diaktifkan sebagai pengurus. Hubungi admin AEEVI.":err.message,err.status!==403);
 }finally{if(thisRequest===requestVersion){loading=false;$("refresh-queue").disabled=busy}}
}
function resetFilters(reload=true){$("queue-filters").reset();if(currentRole==="treasurer")$("search-by").value="full_name";page=1;if(reload)loadDashboard()}
function observeSession(session){
 const id=session?.user?.id??null;
 if(!id){showLogin();return}
 if(id===currentUserId&&(currentRole||loading))return;
 if(id!==currentUserId){clearData();page=1}currentUserId=id;
 loadDashboard();
}
async function signOut(){requestVersion++;await supabase.auth.signOut();showLogin()}
$("queue-filters").addEventListener("submit",event=>{event.preventDefault();page=1;loadDashboard()});
$("reset-filters").addEventListener("click",()=>resetFilters());
$("window-filter").addEventListener("change",()=>{page=1;loadDashboard()});
$("page-size").addEventListener("change",()=>{page=1;loadDashboard()});
$("prev-page").addEventListener("click",()=>{if(page>1){page--;loadDashboard()}});
$("next-page").addEventListener("click",()=>{if(page<pageCount){page++;loadDashboard()}});
$("refresh-queue").addEventListener("click",loadDashboard);
$("retry-access").addEventListener("click",loadDashboard);
$("gate-signout").addEventListener("click",signOut);
$("admin-signout").addEventListener("click",signOut);
$("export-members").addEventListener("click",async()=>{
 if(!roles[currentRole]?.export)return;
 if(!window.confirm("Unduh master anggota dan iuran terverifikasi? File memuat data pribadi. Simpan hanya di lokasi berakses terbatas."))return;
 const btn=$("export-members");btn.disabled=true;message("Menyiapkan file Excel…");
 try{const {data:{session}}=await supabase.auth.getSession();if(!session)throw new Error("Masuk kembali untuk mengunduh.");
 const response=await fetch(config.url+"/functions/v1/membership-api",{method:"POST",headers:{"Content-Type":"application/json",apikey:config.publishableKey,Authorization:"Bearer "+session.access_token},body:JSON.stringify({action:"export-members"})});
 if(!response.ok){const err=await response.json().catch(()=>({}));throw new Error(err.error||"Ekspor gagal.")}
 const blob=await response.blob();const url=URL.createObjectURL(blob);const link=tag("a");link.href=url;link.download="AEEVI_Master_Anggota.xlsx";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);message("File Excel selesai diunduh.","success");
 }catch(err){message(err.message,"error")}finally{btn.disabled=false}
});
if(!config.url||!config.publishableKey){$("setup-notice").hidden=false;$("setup-notice").textContent="Portal belum terhubung ke backend Supabase AEEVI.";$("admin-login").querySelector("button").disabled=true}
else {
 try {
 const {createClient}=await import("https://esm.sh/@supabase/supabase-js@2");supabase=createClient(config.url,config.publishableKey,{auth:{flowType:"pkce",persistSession:true}});
 const login=$("admin-login"),btn=login.querySelector("button");let timer=null;
 function cooldown(seconds,txt,type){clearInterval(timer);const end=Date.now()+seconds*1000;btn.disabled=true;loginMessage(txt,type);function tick(){const left=Math.ceil((end-Date.now())/1000);if(left<=0){clearInterval(timer);btn.disabled=false;btn.textContent="Kirim tautan masuk ↗";return}btn.textContent="Tunggu "+left+" dtk"}tick();timer=setInterval(tick,1000)}
 login.addEventListener("submit",async(event)=>{event.preventDefault();if(btn.disabled)return;btn.disabled=true;btn.textContent="Mengirim…";loginMessage("Sedang meminta tautan masuk…");try{
 const {error}=await supabase.auth.signInWithOtp({email:$("admin-email").value.trim(),options:{emailRedirectTo:location.href.split("#")[0],shouldCreateUser:false}});
 if(!error)cooldown(60,"Permintaan diterima. Periksa Inbox dan Spam.","success");
 else if(Number(error.status||0)===429)cooldown(300,"Batas pengiriman email tercapai. Tunggu sebelum mencoba lagi.","error");
 else if(Number(error.status||0)===504||error.code==="request_timeout")cooldown(60,"Koneksi lambat. Periksa email sebelum meminta tautan lagi.","error");
 else {btn.disabled=false;btn.textContent="Kirim tautan masuk ↗";loginMessage("Tautan belum dapat dikirim. Pastikan email sudah diaktifkan sebagai pengurus, atau hubungi admin.","error")}
 }catch(err){cooldown(60,"Koneksi lambat. Periksa email sebelum mencoba ulang.","error")}});
 const {data:{session}}=await supabase.auth.getSession();observeSession(session);supabase.auth.onAuthStateChange((_event,next)=>setTimeout(()=>observeSession(next),0));
 } catch (err) {$("setup-notice").hidden=false;$("setup-notice").textContent="Portal tidak dapat terhubung. Coba muat ulang atau hubungi sekretariat.";$("admin-login").querySelector("button").disabled=true}
}
