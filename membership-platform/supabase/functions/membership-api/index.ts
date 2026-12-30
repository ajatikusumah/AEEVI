import { createClient } from "npm:@supabase/supabase-js@2";
import * as XLSX from "npm:xlsx@0.18.5";

const ANNUAL_DUES_IDR = 200_000;
const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const serviceKey = secretKeys.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const db = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const allowedOrigins = new Set([
  "https://aeevi.org",
  "https://www.aeevi.org",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
]);

function cors(req) {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": allowedOrigins.has(origin) ? origin : "https://aeevi.org",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}
function json(req, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json; charset=utf-8" },
  });
}
function text(value, max = 180) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}
async function currentUser(req) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user?.email_confirmed_at) return null;
  return data.user;
}
async function requireRole(userId, roles) {
  const { data, error } = await db.from("admin_users")
    .select("role")
    .eq("auth_user_id", userId)
    .eq("enabled", true)
    .maybeSingle();
  if (error || !data || !roles.includes(data.role)) return null;
  return data.role;
}
async function writeAudit(actor, action, kind, id, details = {}) {
  const { error } = await db.from("audit_log").insert({
    actor_auth_user_id: actor,
    action,
    entity_type: kind,
    entity_id: id,
    details,
  });
  if (error) throw error;
}


const APPLICATION_STATES = ["submitted", "under_review", "needs_correction", "approved", "rejected", "withdrawn"];
const PAYMENT_STATES = ["none", "pending", "verified", "rejected"];
const OPEN_APPLICATION_STATES = ["submitted", "under_review", "needs_correction"];
const ADMIN_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function dashboardPaymentState(payments) {
  const states = (payments ?? []).map(p => p.status);
  return states.includes("verified") ? "verified" : states.includes("pending") ? "pending" : states.includes("rejected") ? "rejected" : "none";
}
function dashboardSummary(rows) {
  const out = { total: rows.length, new: 0, renewal: 0, submitted: 0, under_review: 0, needs_correction: 0,
    approved: 0, rejected: 0, withdrawn: 0, duplicate_review: 0, pending_payment: 0, verified_payment: 0,
    rejected_payment: 0, no_payment: 0, final_review: 0 };
  for (const row of rows) {
    if (row.kind === "new" || row.kind === "renewal") out[row.kind]++;
    if (APPLICATION_STATES.includes(row.status)) out[row.status]++;
    const isOpen = OPEN_APPLICATION_STATES.includes(row.status);
    if (!isOpen) continue;
    if (row.possible_duplicate) out.duplicate_review++;
    if (row.payment_state === "pending") out.pending_payment++;
    if (row.payment_state === "verified") {
      out.verified_payment++;
      if (row.status === "submitted" || row.status === "under_review") out.final_review++;
    }
    if (row.payment_state === "rejected") out.rejected_payment++;
    if (row.payment_state === "none") out.no_payment++;
  }
  return out;
}
// Gather only IDs and non-identifying status fields in bounded pages. Detailed personal data
// and payment object paths are loaded only for the requested page, after the per-request role check.
async function readDashboardPages(makeQuery) {
  const rows = [];
  const batch = 250;
  for (let offset = 0; ; offset += batch) {
    const { data, error } = await makeQuery().order("id", { ascending: true }).range(offset, offset + batch - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < batch) break;
  }
  return rows;
}
async function adminDashboard(req, body, role, user) {
  const windowId = text(body.windowId, 36);
  const status = text(body.status, 24);
  const kind = text(body.kind, 10);
  const paymentState = text(body.paymentState, 20);
  const duplicateOnly = body.duplicateOnly === true;
  if (duplicateOnly && role === "treasurer") return json(req, { error:"Filter duplikasi tersedia untuk sekretariat dan admin." }, 403);
  const search = text(body.search, 120);
  const allowedSearch = role === "treasurer" ? ["full_name", "requested_nra"] : ["full_name", "requested_nra", "email", "province"];
  const searchBy = allowedSearch.includes(body.searchBy) ? body.searchBy : "full_name";
  const requestedPage = Number(body.page);
  const requestedSize = Number(body.pageSize);
  const pageSize = Number.isSafeInteger(requestedSize) ? Math.max(5, Math.min(50, requestedSize)) : 15;
  const page = Number.isSafeInteger(requestedPage) ? Math.max(1, requestedPage) : 1;
  if (windowId && !ADMIN_UUID.test(windowId)) return json(req, { error: "Periode pendaftaran tidak valid." }, 400);
  if (status && !APPLICATION_STATES.includes(status)) return json(req, { error: "Status pengajuan tidak valid." }, 400);
  if (kind && !["new","renewal"].includes(kind)) return json(req, { error: "Jenis pengajuan tidak valid." }, 400);
  if (paymentState && !PAYMENT_STATES.includes(paymentState)) return json(req, { error: "Status pembayaran tidak valid." }, 400);
  // No access to member or payment information until role has already been verified by requireRole.
  const { data: windows, error: windowsError } = await db.from("registration_windows")
    .select("id,calendar_year,period,opens_at,closes_at,is_enabled")
    .order("opens_at", { ascending: false });
  if (windowsError) throw windowsError;
  if (windowId && !(windows ?? []).some(w => w.id === windowId)) return json(req, { error: "Periode tidak ditemukan." }, 400);
  const scope = (query) => windowId ? query.eq("window_id", windowId) : query;
  const minimal = await readDashboardPages(() => scope(db.from("applications")
    .select(role === "treasurer" ? "id,window_id,kind,status,submitted_at,payment_submissions(status)" : "id,window_id,kind,status,submitted_at,possible_duplicate,payment_submissions(status)")));
  const rows = minimal.map(({payment_submissions,...row}) => ({...row, payment_state: dashboardPaymentState(payment_submissions)}));
  const summary = dashboardSummary(rows);
  let matched = rows.filter(row =>
    (!status || row.status === status) && (!kind || row.kind === kind) &&
    (!paymentState || row.payment_state === paymentState) &&
    (!duplicateOnly || (row.possible_duplicate && OPEN_APPLICATION_STATES.includes(row.status))));
  if (search) {
    // Field names are allowlisted above. Escape pattern metacharacters for literal substring search.
    const literal = search.replace(/[\\%_*]/g, ch => "\\" + ch);
    const hits = await readDashboardPages(() => scope(db.from("applications").select("id")).ilike(searchBy, "%" + literal + "%"));
    const ids = new Set(hits.map(row => row.id));
    matched = matched.filter(row => ids.has(row.id));
  }
  const newest = body.sort === "newest";
  matched.sort((a,b) => {
    const cmp = String(a.submitted_at).localeCompare(String(b.submitted_at)) || a.id.localeCompare(b.id);
    return newest ? -cmp : cmp;
  });
  const total = matched.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pages);
  const pageRows = matched.slice((safePage - 1) * pageSize, safePage * pageSize);
  const ids = pageRows.map(x => x.id);
  let queue = [];
  if (ids.length) {
    // Treasury sees only identifiers needed for payment matching, not applicant contact data.
    const fields = role === "treasurer"
      ? "id,kind,requested_nra,full_name,status,submitted_at,window_id"
      : "id,kind,requested_nra,full_name,institution,province,city_or_regency,email,whatsapp,discipline,category,status,reviewer_note,reviewed_at,submitted_at,window_id,possible_duplicate";
    const { data, error } = await db.from("applications").select(fields).in("id", ids);
    if (error) throw error;
    const canReviewPayment = ["treasurer", "membership_admin", "superadmin"].includes(role);
    const paymentMap = new Map();
    if (canReviewPayment) {
      const {data: payments,error: paymentError} = await db.from("payment_submissions")
        .select("id,application_id,calendar_year,amount_idr,paid_on,status,evidence_object_path,treasurer_note,verified_at")
        .in("application_id", ids).order("created_at", {ascending:false});
      if (paymentError) throw paymentError;
      for (const p of payments ?? []) {
        const list = paymentMap.get(p.application_id) ?? [];
        list.push(p); paymentMap.set(p.application_id,list);
      }
    }
    // Secretariat may compare a requested legacy number to the private canonical
    // master. Treasury receives no identity-review information.
    const refs = new Map();
    if (role !== "treasurer") {
      const requested = [...new Set((data ?? []).filter(a=>a.kind==="renewal"&&a.requested_nra).map(a=>a.requested_nra.toUpperCase()))];
      if (requested.length) {
        const {data:retired,error:retiredError}=await db.from("retired_nras").select("nra,retained_nra").in("nra",requested);
        if(retiredError)throw retiredError;
        const retiredMap=new Map((retired??[]).map(r=>[r.nra,r.retained_nra]));
        const canonical=[...new Set([...requested,...(retired??[]).map(r=>r.retained_nra).filter(Boolean)])];
        const {data:members,error:membersError}=await db.from("members").select("nra,full_name,status,source_notes").in("nra",canonical);
        if(membersError)throw membersError;
        const byNra=new Map((members??[]).map(m=>[m.nra,m]));
        for(const nra of requested){
          const retained=retiredMap.get(nra),m=byNra.get(retained??nra);
          refs.set(nra,{state:retiredMap.has(nra)?"retired":m?"canonical":"unknown",canonicalNra:m?.nra??null,canonicalName:m?.full_name??null,identityReview:Boolean(m?.status!=="active"&&m?.source_notes?.includes("VERIFIKASI_IDENTITAS_PENDING"))});
        }
      }
    }
    const byId = new Map((data ?? []).map(row => [row.id,row]));
    queue = pageRows.flatMap(row => {
      const detail = byId.get(row.id);
      if (!detail) return [];
      return [{...detail, ...(role!=="treasurer"&&detail.kind==="renewal"?{legacy_reference:refs.get(detail.requested_nra?.toUpperCase())??null}:{}),payment_state:row.payment_state, payment_submissions:paymentMap.get(row.id) ?? []}];
    });
  }
  const now = Date.now();
  return json(req, {
    role, email: user.email,
    windows:(windows ?? []).map(w=>({...w,open:w.is_enabled && Date.parse(w.opens_at)<=now && now<Date.parse(w.closes_at)})),
    summary, applications:queue, pagination:{page:safePage,pageSize,pages,total},
  });
}


// General application route is for ordinary and extraordinary members.
// Honorary membership (dues-exempt) and international membership require the ART-specific decision process.
function standardCategory(value) {
  const x = text(value, 80).toLowerCase().replace(/[_-]+/g, " ").trim();
  if (["biasa","anggota biasa"].includes(x)) return "Anggota biasa";
  if (["luar biasa","anggota luar biasa"].includes(x)) return "Anggota luar biasa";
  return null;
}
function isSpecialCategory(value) {
  return /kehormatan|internasional|honorary|international/i.test(text(value,80));
}
function literalPattern(value) { return value.replace(/[\\%_*]/g, ch=>"\\"+ch); }
async function renewalMatch(nra,user) {
  const marked = text(nra,24);
  if (!marked) return null;
  const {data:match,error} = await db.from("members").select("id,email,auth_user_id,nra,category")
    .ilike("nra",literalPattern(marked)).maybeSingle();
  if (error) throw error;
  if (!match || (match.auth_user_id && match.auth_user_id !== user.id)) return null;
  if (match.auth_user_id === user.id || (!match.auth_user_id && match.email && match.email.toLowerCase()===(user.email??"").toLowerCase())) return match;
  return null;
}
function validPaymentDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed=new Date(date+"T00:00:00Z");
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10)!==date) return false;
  const d=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jakarta",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const parts=Object.fromEntries(d.map(x=>[x.type,x.value]));
  return date<=parts.year+"-"+parts.month+"-"+parts.day;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);

  let body;
  try {
    body = await req.json();
  } catch {
    return json(req, { error: "Permintaan tidak valid." }, 400);
  }

  const action = text(body.action, 40);
  const user = await currentUser(req);

  try {
    if (action === "registration-window") {
      const now = new Date().toISOString();
      const { data, error } = await db.from("registration_windows")
        .select("id,calendar_year,period,opens_at,closes_at")
        .eq("is_enabled", true)
        .lte("opens_at", now)
        .gt("closes_at", now)
        .order("opens_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return json(req, { open: Boolean(data), window: data ?? null });
    }

    if (!user) return json(req, { error: "Masuk dengan email terverifikasi terlebih dahulu." }, 401);

    if (action === "submit-application") {
      const kind = text(body.kind, 20);
      const fullName = text(body.fullName, 180);
      const whatsapp = text(body.whatsapp, 40);
      const requestedNra = text(body.nra, 24).toUpperCase();
      const category = standardCategory(body.category);
      const consent = body.consent === true;
      if (!["new", "renewal"].includes(kind) || fullName.length < 3 || whatsapp.length < 8 || !text(body.province,100) || !category || !consent) {
        return json(req, { error: "Lengkapi nama, WhatsApp, provinsi, kategori anggota biasa/luar biasa, jenis pengajuan dan persetujuan." }, 400);
      }
      if (kind === "renewal" && !/^B\d{8}$/.test(requestedNra)) {
        return json(req, { error: "NRA diperlukan untuk registrasi ulang." }, 400);
      }

      const now = new Date().toISOString();
      const { data: windowRow, error: windowError } = await db.from("registration_windows")
        .select("id,calendar_year")
        .eq("is_enabled", true)
        .lte("opens_at", now)
        .gt("closes_at", now)
        .order("opens_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (windowError) throw windowError;
      if (!windowRow) return json(req, { error: "Pendaftaran sedang ditutup." }, 409);

      const { data: prior, error: priorError } = await db.from("applications")
        .select("id,status")
        .eq("applicant_auth_user_id", user.id)
        .eq("window_id", windowRow.id)
        .in("status", ["submitted", "under_review", "needs_correction", "approved"])
        .limit(1)
        .maybeSingle();
      if (priorError) throw priorError;
      if (prior) return json(req, { error: "Sudah ada pengajuan aktif atau disetujui untuk periode ini. Pantau status melalui akun Anda.", applicationId: prior.id }, 409);

      const { data: ownedMember, error: ownError } = await db.from("members")
        .select("id,nra,category").eq("auth_user_id",user.id).maybeSingle();
      if (ownError) throw ownError;
      if (ownedMember && kind==="new") return json(req,{error:"Akun ini sudah terhubung dengan anggota. Gunakan registrasi ulang; NRA lama tetap digunakan."},409);
      if (ownedMember && isSpecialCategory(ownedMember.category)) return json(req,{error:"Keanggotaan kategori khusus ditangani sekretariat sesuai ART."},409);
      let linkedMemberId = null;
      let canonicalNra = requestedNra;
      if (kind==="renewal") {
        if (ownedMember) {
          if (!ownedMember.nra || ownedMember.nra.toLowerCase()!==requestedNra.toLowerCase()) return json(req,{error:"Gunakan NRA yang terhubung dengan akun Anda."},409);
          linkedMemberId=ownedMember.id;canonicalNra=ownedMember.nra;
        } else {
          const match=await renewalMatch(requestedNra,user);
          if (match) {
            if (isSpecialCategory(match.category)) return json(req,{error:"Keanggotaan kategori khusus ditangani melalui sekretariat."},409);
            linkedMemberId=match.id;canonicalNra=match.nra;
          }
        }
      }

      if(linkedMemberId){
        const {data:paidYear,error:duesError}=await db.from("annual_membership_dues").select("id").eq("member_id",linkedMemberId).eq("calendar_year",windowRow.calendar_year).limit(1).maybeSingle();
        if(duesError)throw duesError;
        if(paidYear)return json(req,{error:"Iuran anggota untuk tahun ini sudah terverifikasi. Hubungi sekretariat jika perlu koreksi profil."},409);
      }
      const email = (user.email ?? "").toLowerCase();
      let possibleDuplicate = kind === "renewal" && !linkedMemberId;
      if (kind === "new") {
        const [{ data: emailMatch, error: emailError }, { data: nameMatch, error: nameError }] = await Promise.all([
          db.from("members").select("id").ilike("email", literalPattern(email)).limit(1).maybeSingle(),
          db.from("members").select("id").ilike("full_name", literalPattern(fullName)).limit(1).maybeSingle(),
        ]);
        if (emailError) throw emailError;
        if (nameError) throw nameError;
        possibleDuplicate = Boolean(emailMatch || nameMatch);
      }
      const { data: application, error } = await db.from("applications").insert({
        applicant_auth_user_id: user.id,
        window_id: windowRow.id,
        member_id: linkedMemberId,
        kind,
        requested_nra: kind === "renewal" ? canonicalNra : null,
        full_name: fullName,
        institution: text(body.institution, 180) || null,
        province: text(body.province, 100) || null,
        city_or_regency: text(body.cityOrRegency, 100) || null,
        discipline: text(body.discipline, 120) || null,
        category,
        email,
        whatsapp,
        consent_card_and_contact: consent,
        possible_duplicate: possibleDuplicate,
        status: "submitted",
      }).select("id,status,submitted_at").single();
      if (error?.code==="23505")return json(req,{error:"Sudah ada pengajuan pada periode ini."},409);
      if (error) throw error;
      return json(req, { application, memberLinked: Boolean(linkedMemberId) }, 201);
    }

    if (action === "revise-application") {
      const applicationId = text(body.applicationId, 60);
      const fullName = text(body.fullName, 180);
      const whatsapp = text(body.whatsapp, 40);
      const category = standardCategory(body.category);
      if (!applicationId || fullName.length < 3 || whatsapp.length < 8 || !text(body.province,100) || (body.category !== undefined && !category)) {
        return json(req, { error: "Lengkapi nama, nomor WhatsApp, provinsi dan kategori anggota biasa/luar biasa." }, 400);
      }
      const { data: current, error: currentError } = await db.from("applications")
        .select("id,kind,status,requested_nra,member_id,possible_duplicate,category")
        .eq("id", applicationId)
        .eq("applicant_auth_user_id", user.id)
        .maybeSingle();
      if (currentError) throw currentError;
      if (!current || current.status !== "needs_correction") {
        return json(req, { error: "Pengajuan ini tidak menunggu perbaikan." }, 409);
      }
      let revisedNra=null, linkedId=current.member_id, duplicateFlag=Boolean(current.possible_duplicate);
      if (current.kind==="renewal") {
        revisedNra=(text(body.nra,24)||current.requested_nra||"").toUpperCase();
        if (!/^B\d{8}$/.test(revisedNra)) return json(req,{error:"NRA harus berformat B diikuti delapan angka."},400);
        if (current.member_id) {
          if (!current.requested_nra || revisedNra.toLowerCase()!==current.requested_nra.toLowerCase()) return json(req,{error:"NRA yang sudah tertaut tidak dapat diganti melalui formulir. Hubungi sekretariat."},409);
          revisedNra=current.requested_nra;
        } else {
          const match=await renewalMatch(revisedNra,user);
          if (match) { if(isSpecialCategory(match.category)) return json(req,{error:"Kategori keanggotaan khusus ditangani sekretariat."},409); linkedId=match.id; revisedNra=match.nra; }
          else { linkedId=null; duplicateFlag=true; }
        }
      } else {
        const [{data:emailMatch,error:emailError},{data:nameMatch,error:nameError}]=await Promise.all([
          db.from("members").select("id").ilike("email",literalPattern((user.email??"").toLowerCase())).limit(1).maybeSingle(),
          db.from("members").select("id").ilike("full_name",literalPattern(fullName)).limit(1).maybeSingle(),
        ]);
        if (emailError) throw emailError;if(nameError) throw nameError;
        duplicateFlag=duplicateFlag||Boolean(emailMatch||nameMatch);
      }
      const { data, error } = await db.from("applications").update({
        full_name: fullName,
        institution: text(body.institution, 180) || null,
        province: text(body.province, 100) || null,
        city_or_regency: text(body.cityOrRegency, 100) || null,
        discipline: text(body.discipline, 120) || null,
        category: category || current.category || null,
        whatsapp,
        requested_nra: revisedNra,
        member_id: linkedId,
        possible_duplicate: duplicateFlag,
        status: "submitted",
        reviewer_note: null,
        reviewed_by: null,
        reviewed_at: null,
      }).eq("id", applicationId).eq("applicant_auth_user_id", user.id).eq("status", "needs_correction")
        .select("id,status").maybeSingle();
      if (error) throw error;
      if (!data) return json(req, { error: "Status pengajuan berubah. Muat ulang halaman." }, 409);
      await writeAudit(user.id, "revise_application", "application", applicationId);
      return json(req, { application: data });
    }

    if (action === "attach-payment") {
      const applicationId = text(body.applicationId, 60);
      const evidencePath = text(body.evidencePath, 240);
      const amount = Number(body.amountIdr);
      const paidOn = text(body.paidOn, 10);
      if (!applicationId || !evidencePath.startsWith(applicationId + "/") ||
          !Number.isSafeInteger(amount) || amount !== ANNUAL_DUES_IDR || !validPaymentDate(paidOn)) {
        return json(req, { error: "Data pembayaran tidak lengkap atau tidak valid. Tanggal pembayaran wajib valid dan tidak boleh di masa depan; iuran Rp 200.000." }, 400);
      }
      const { data: application, error: appError } = await db.from("applications")
        .select("id,applicant_auth_user_id,window_id,status")
        .eq("id", applicationId)
        .eq("applicant_auth_user_id", user.id)
        .maybeSingle();
      if (appError) throw appError;
      if (!application) return json(req, { error: "Pengajuan tidak ditemukan." }, 404);
      if (!["submitted", "under_review", "needs_correction"].includes(application.status)) {
        return json(req, { error: "Bukti hanya dapat ditambahkan pada pengajuan yang masih diproses." }, 409);
      }

      const {data: period, error: periodError}=await db.from("registration_windows").select("calendar_year").eq("id",application.window_id).single();
      if (periodError) throw periodError;
      const {data:existing,error:existingError}=await db.from("payment_submissions").select("id,status")
        .eq("application_id",application.id).eq("calendar_year",period.calendar_year)
        .in("status",["pending","verified"]).limit(1).maybeSingle();
      if (existingError) throw existingError;
      if (existing) return json(req,{error:"Sudah ada bukti pembayaran yang sedang diperiksa atau terverifikasi. Muat ulang status pengajuan."},409);
      const pathParts = evidencePath.split("/");
      if (pathParts.length !== 2) return json(req, { error: "Lokasi bukti pembayaran tidak valid." }, 400);
      const { data: objects, error: objectError } = await db.storage
        .from("payment-evidence")
        .list(applicationId, { search: pathParts[1] });
      if (objectError) throw objectError;
      if (!objects?.some((object) => object.name === pathParts[1])) {
        return json(req, { error: "Bukti pembayaran belum berhasil diunggah." }, 400);
      }

      const { data, error } = await db.from("payment_submissions").insert({
        application_id: applicationId,
        calendar_year: period.calendar_year,
        amount_idr: amount,
        paid_on: paidOn,
        evidence_object_path: evidencePath,
        status: "pending",
      }).select("id,status,calendar_year").single();
      if (error?.code==="23505")return json(req,{error:"Bukti pembayaran sudah tercatat untuk periode ini."},409);
      if (error) throw error;
      return json(req, { payment: data }, 201);
    }

    if (action === "member-dashboard") {
      const [{ data: member, error: memberError }, { data: applications, error: appError }] = await Promise.all([
        db.from("members").select("id,nra,full_name,institution,province,city_or_regency,discipline,category,whatsapp,status")
          .eq("auth_user_id", user.id).maybeSingle(),
        db.from("applications")
          .select("id,kind,requested_nra,status,submitted_at,reviewer_note,window_id,member_id,full_name,institution,province,city_or_regency,discipline,category,whatsapp,registration_windows(calendar_year,period),payment_submissions(id,calendar_year,status,created_at,paid_on,treasurer_note)")
          .eq("applicant_auth_user_id", user.id)
          .order("submitted_at", { ascending: false }).limit(20),
      ]);
      if (memberError) throw memberError;
      if (appError) throw appError;
      let dues = [];
      if (member) {
        const { data, error } = await db.from("annual_membership_dues")
          .select("calendar_year,verified_at")
          .eq("member_id", member.id)
          .order("calendar_year", { ascending: false });
        if (error) throw error;
        dues = data ?? [];
      }
      return json(req, { member: member ?? null, dues, applications: applications ?? [] });
    }

    const role = await requireRole(user.id, ["registrar", "treasurer", "membership_admin", "superadmin"]);
    if (!role) return json(req, { error: "Akun ini tidak memiliki akses pengurus." }, 403);

    if (action === "admin-dashboard") return await adminDashboard(req, body, role, user);

    if (action === "admin-queue") {
      const applicationFields = role === "treasurer"
        ? "id,kind,requested_nra,full_name,status,submitted_at,member_id"
        : "id,kind,requested_nra,full_name,institution,province,city_or_regency,email,whatsapp,status,submitted_at,member_id,possible_duplicate";
      const { data: applications, error } = await db.from("applications")
        .select(applicationFields)
        .order("submitted_at", { ascending: true })
        .limit(100);
      if (error) throw error;
      const canReviewPayments = ["treasurer", "membership_admin", "superadmin"].includes(role);
      let paymentMap = new Map();
      if (canReviewPayments && applications?.length) {
        const ids = applications.map((app) => app.id);
        const { data: payments, error: paymentsError } = await db.from("payment_submissions")
          .select("id,application_id,calendar_year,amount_idr,paid_on,status,evidence_object_path")
          .in("application_id", ids);
        if (paymentsError) throw paymentsError;
        for (const payment of payments ?? []) {
          const rows = paymentMap.get(payment.application_id) ?? [];
          rows.push(payment);
          paymentMap.set(payment.application_id, rows);
        }
      }
      const queue = (applications ?? []).map((app) => ({
        ...app,
        payment_submissions: paymentMap.get(app.id) ?? [],
      }));
      return json(req, { role, applications: queue });
    }

    if (action === "verify-payment") {
      if (!["treasurer", "membership_admin", "superadmin"].includes(role)) {
        return json(req, { error: "Hanya bendahara atau admin keanggotaan yang dapat memvalidasi pembayaran." }, 403);
      }
      const paymentId = text(body.paymentId, 60);
      const decision = text(body.decision, 20);
      const treasurerNote = text(body.note, 500);
      if (decision === "rejected" && !treasurerNote) return json(req, { error: "Isi alasan penolakan pembayaran." }, 400);
      if (!paymentId || !["verified", "rejected"].includes(decision)) {
        return json(req, { error: "Keputusan pembayaran tidak valid." }, 400);
      }
      const {data:outcome,error}=await db.rpc("verify_membership_payment",{
        p_payment_id:paymentId,p_actor_id:user.id,p_decision:decision,p_note:treasurerNote||null,
      }).single();
      if(error){
        if(error.code==="P0001")return json(req,{error:"Bukti belum tersedia, sudah diproses, atau pengajuan tidak dapat diverifikasi."},409);
        throw error;
      }
      if(!outcome)return json(req,{error:"Keputusan pembayaran belum dapat dikonfirmasi."},409);
      return json(req, { ok: true, status: decision });
    }

    if (action === "review-application") {
      const applicationId = text(body.applicationId, 60);
      const decision = text(body.decision, 30);
      if (!applicationId) return json(req, { error: "ID pengajuan tidak valid." }, 400);

      if (decision === "approve") {
        if (!["membership_admin", "superadmin"].includes(role)) {
          return json(req, { error: "Persetujuan akhir hanya dapat dilakukan admin keanggotaan." }, 403);
        }
        const { data, error } = await db.rpc("approve_membership_application", {
          p_application_id: applicationId,
          p_actor_id: user.id,
          p_duplicate_checked: body.duplicateChecked === true,
        }).single();
        if (error) {
          if(error.code==="P0001")return json(req,{error:"Pengajuan belum memenuhi syarat persetujuan. Periksa identitas/NRA canonical, duplikasi, status pengajuan dan pembayaran."},409);
          throw error;
        }
        return json(req, { ok: true, member: data });
      }

      if (!["under_review", "needs_correction", "rejected"].includes(decision) ||
          !["registrar", "membership_admin", "superadmin"].includes(role)) {
        return json(req, { error: "Keputusan verifikasi tidak valid." }, 403);
      }
      if (["needs_correction","rejected"].includes(decision) && !text(body.note, 500)) return json(req, { error: "Isi catatan keputusan." }, 400);
      const { data: changed, error } = await db.from("applications").update({
        status: decision,
        reviewer_note: text(body.note, 500) || null,
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
      }).eq("id", applicationId)
        .in("status", ["submitted", "under_review"]).select("id").maybeSingle();
      if (error) throw error;
      if (!changed) return json(req, { error: "Pengajuan tidak lagi dapat diproses." }, 409);
      await writeAudit(user.id, decision, "application", applicationId);
      return json(req, { ok: true, status: decision });
    }

    if (action === "export-members") {
      if (!["membership_admin", "superadmin"].includes(role)) {
        return json(req, { error: "Hanya admin keanggotaan yang dapat mengunduh master anggota." }, 403);
      }
      const { data: members, error } = await db.from("members")
        .select("id,nra,full_name,category,discipline,institution,province,city_or_regency,email,whatsapp,status,joined_at")
        .order("nra", { ascending: true });
      if (error) throw error;
      const { data: dues, error: duesError } = await db.from("annual_membership_dues")
        .select("member_id,calendar_year,verified_at");
      if (duesError) throw duesError;

      const duesByMember = new Map();
      for (const item of dues ?? []) {
        const years = duesByMember.get(item.member_id) ?? [];
        years.push(item.calendar_year);
        duesByMember.set(item.member_id, years);
      }
      const workbook = XLSX.utils.book_new();
      const membersSheet = XLSX.utils.json_to_sheet((members ?? []).map((m) => ({
        NRA: m.nra,
        Nama: m.full_name,
        Kategori: m.category,
        Disiplin: m.discipline,
        Institusi: m.institution,
        Provinsi: m.province,
        Kabupaten_Kota: m.city_or_regency,
        Email: m.email,
        WhatsApp: m.whatsapp,
        Status: m.status,
        Tahun_Bergabung: m.joined_at,
        Iuran_Terverifikasi: (duesByMember.get(m.id) ?? []).sort((a, b) => b - a).join(", "),
      })));
      XLSX.utils.book_append_sheet(workbook, membersSheet, "Master Anggota");
      const duesSheet = XLSX.utils.json_to_sheet((dues ?? []).map((d) => ({
        NRA: (members ?? []).find((m) => m.id === d.member_id)?.nra ?? "",
        Tahun_Iuran: d.calendar_year,
        Tanggal_Verifikasi: d.verified_at,
      })));
      XLSX.utils.book_append_sheet(workbook, duesSheet, "Iuran Tahunan");
      const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
      await writeAudit(user.id, "export_members", "member_master", "all");
      return new Response(bytes, {
        headers: {
          ...cors(req),
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": 'attachment; filename="AEEVI_Master_Anggota.xlsx"',
          "Cache-Control": "no-store",
        },
      });
    }

    return json(req, { error: "Aksi tidak dikenali." }, 404);
  } catch (error) {
    console.error("membership-api error", error);
    return json(req, { error: "Layanan gagal memproses permintaan. Coba lagi atau hubungi sekretariat." }, 500);
  }
});
