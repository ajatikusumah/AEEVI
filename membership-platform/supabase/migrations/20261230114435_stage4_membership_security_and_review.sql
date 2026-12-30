-- AEEVI Stage 4: all membership writes go through authenticated Edge Function.
-- Keep SELECT grants used by RLS and the storage evidence ownership policy.
revoke insert, update, delete, truncate, references, trigger
on table public.registration_windows, public.members, public.member_name_aliases,
 public.retired_nras, public.applications, public.payment_submissions,
 public.annual_membership_dues, public.admin_users, public.audit_log
from anon, authenticated;

-- An uploaded proof is an immutable audit record. A corrected proof uses a new object.
drop policy if exists applicant_updates_own_payment_evidence on storage.objects;
drop policy if exists admins_delete_payment_evidence on storage.objects;
drop policy if exists applicant_uploads_own_payment_evidence on storage.objects;
create policy applicant_uploads_own_payment_evidence on storage.objects
for insert to authenticated with check (
 bucket_id='payment-evidence' AND
 exists (select 1 from public.applications a
  where a.id::text=(storage.foldername(name))[1]
  and a.applicant_auth_user_id=(select auth.uid())
  and a.status in ('submitted','under_review','needs_correction'))
);
create unique index if not exists one_current_application_per_user_window
 on public.applications(applicant_auth_user_id,window_id)
 where status in ('submitted','under_review','needs_correction','approved');
create unique index if not exists one_current_payment_per_application_year
 on public.payment_submissions(application_id,calendar_year)
 where status in ('pending','verified');
CREATE OR REPLACE FUNCTION public.approve_membership_application(p_application_id uuid, p_actor_id uuid, p_duplicate_checked boolean DEFAULT false)
 RETURNS TABLE(approved_member_id uuid, assigned_nra text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_application public.applications%rowtype;
  v_payment public.payment_submissions%rowtype;
  v_member_id uuid;
  v_nra text;
  v_year integer;
  v_sequence integer;
begin
  if not exists (select 1 from public.admin_users where auth_user_id=p_actor_id and enabled and role in ('membership_admin','superadmin')) then
    raise exception 'Approval requires an enabled membership administrator';
  end if;
  select * into v_application
  from public.applications
  where id = p_application_id
  for update;

  if not found then
    raise exception 'Application not found';
  end if;
  if v_application.status not in ('submitted', 'under_review') then
    raise exception 'Application is not awaiting a decision';
  end if;

  select * into v_payment
  from public.payment_submissions
  where application_id = p_application_id
    and status = 'verified'
  order by verified_at desc
  limit 1
  for update;

  if not found then
    raise exception 'A verified payment is required before approval';
  end if;

  select calendar_year into v_year
  from public.registration_windows
  where id = v_application.window_id;
  if v_year is null or v_payment.calendar_year <> v_year then
    raise exception 'Application and payment registration year do not match';
  end if;

  if v_application.possible_duplicate and not p_duplicate_checked then
    raise exception 'Possible duplicate requires explicit review';
  end if;

  if v_application.kind = 'renewal' then
    v_member_id := v_application.member_id;
    if v_member_id is null and v_application.requested_nra is not null then
      select id into v_member_id
      from public.members
      where lower(nra) = lower(v_application.requested_nra)
      for update;
    end if;
    if v_member_id is null then
      raise exception 'Renewal must be linked to a verified existing member';
    end if;

    if exists (
      select 1 from public.members
      where id = v_member_id
        and auth_user_id is not null
        and auth_user_id <> v_application.applicant_auth_user_id
    ) then
      raise exception 'This member is already linked to a different verified account';
    end if;

    -- Preserve the canonical name and NRA. Identity and corrected contact details
    -- are accepted only after this final admin decision and verified payment.
    if exists(select 1 from public.annual_membership_dues d where d.member_id=v_member_id and d.calendar_year=v_year and d.payment_submission_id<>v_payment.id) then
      raise exception 'Annual dues already verified for this member';
    end if;
    update public.members
    set status = 'active',
        auth_user_id = coalesce(auth_user_id, v_application.applicant_auth_user_id),
        category = coalesce(v_application.category, category),
        discipline = coalesce(v_application.discipline, discipline),
        institution = coalesce(v_application.institution, institution),
        province = coalesce(v_application.province, province),
        city_or_regency = coalesce(v_application.city_or_regency, city_or_regency),
        email = v_application.email,
        whatsapp = v_application.whatsapp,
        updated_at = now()
    where id = v_member_id
    returning nra into v_nra;
  else
    insert into public.members (
      auth_user_id, full_name, normalized_name, category, discipline,
      institution, province, city_or_regency, email, whatsapp,
      status, joined_at
    )
    values (
      v_application.applicant_auth_user_id, v_application.full_name,
      lower(regexp_replace(trim(v_application.full_name), '[^[:alnum:]]+', ' ', 'g')),
      v_application.category, v_application.discipline, v_application.institution,
      v_application.province, v_application.city_or_regency, v_application.email,
      v_application.whatsapp, 'active',
      (timezone('Asia/Jakarta', v_application.submitted_at))::date
    )
    returning id, nra into v_member_id, v_nra;

    perform pg_advisory_xact_lock(hashtext('aeevi-nra-' || v_year::text));

    select coalesce(max(right(nra, 4)::integer), 0) + 1
    into v_sequence
    from (
      select m.nra from public.members m
      where m.nra ~ ('^B' || v_year::text || '[0-9]{4}$')
      union all
      select r.nra from public.retired_nras r
      where r.nra ~ ('^B' || v_year::text || '[0-9]{4}$')
    ) issued;

    if v_sequence > 9999 then
      raise exception 'NRA sequence exhausted for year %', v_year;
    end if;
    v_nra := 'B' || v_year::text || lpad(v_sequence::text, 4, '0');

    update public.members
    set nra = v_nra, updated_at = now()
    where id = v_member_id;
  end if;

  update public.applications
  set member_id = v_member_id,
      status = 'approved',
      reviewed_by = p_actor_id,
      reviewed_at = now()
  where id = p_application_id;

  insert into public.annual_membership_dues (
    member_id, calendar_year, payment_submission_id, verified_at, verified_by
  )
  values (
    v_member_id, v_payment.calendar_year, v_payment.id, v_payment.verified_at,
    v_payment.verified_by
  )
  on conflict (member_id, calendar_year) do nothing;

  insert into public.audit_log (
    actor_auth_user_id, action, entity_type, entity_id, details
  )
  values (
    p_actor_id, 'approve_application', 'application', p_application_id::text,
    jsonb_build_object('member_id', v_member_id, 'nra', v_nra, 'kind', v_application.kind, 'possible_duplicate', v_application.possible_duplicate, 'duplicate_checked', p_duplicate_checked)
  );

  return query select v_member_id, v_nra;
end;
$function$
;
revoke all on function public.approve_membership_application(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.approve_membership_application(uuid,uuid,boolean) to service_role;
create or replace function public.verify_membership_payment(
 p_payment_id uuid,p_actor_id uuid,p_decision text,p_note text default null
) returns table(payment_status text)
language plpgsql security definer set search_path=''
as $payment$
declare v_payment public.payment_submissions%rowtype; v_app public.applications%rowtype; v_year integer; v_now timestamptz:=now();
begin
 if not exists (select 1 from public.admin_users where auth_user_id=p_actor_id and enabled and role in ('treasurer','membership_admin','superadmin')) then
   raise exception 'Payment verification requires an enabled treasurer or membership administrator';
 end if;
 if p_decision is null or p_decision not in ('verified','rejected') or (p_decision='rejected' and nullif(trim(p_note),'') is null) then
   raise exception 'Invalid payment decision';
 end if;
 select * into v_payment from public.payment_submissions where id=p_payment_id;
 if not found then raise exception 'Payment is not pending'; end if;
 select * into v_app from public.applications where id=v_payment.application_id for update;
 if not found or v_app.status not in ('submitted','under_review','needs_correction') then raise exception 'Application is not awaiting review'; end if;
 select * into v_payment from public.payment_submissions where id=p_payment_id for update;
 if not found or v_payment.status<>'pending' or v_payment.application_id<>v_app.id then raise exception 'Payment is not pending'; end if;
 select calendar_year into v_year from public.registration_windows where id=v_app.window_id;
 if v_year is null or v_year<>v_payment.calendar_year then raise exception 'Payment registration year does not match'; end if;
 if p_decision='verified' and v_app.member_id is not null and exists(select 1 from public.annual_membership_dues d where d.member_id=v_app.member_id and d.calendar_year=v_payment.calendar_year and d.payment_submission_id<>v_payment.id) then raise exception 'Annual dues already verified'; end if;
 update public.payment_submissions set status=p_decision::public.payment_status,treasurer_note=nullif(trim(p_note),''),verified_by=p_actor_id,verified_at=v_now where id=p_payment_id;
 if p_decision='verified' and v_app.member_id is not null then
   insert into public.annual_membership_dues(member_id,calendar_year,payment_submission_id,verified_at,verified_by)
   values(v_app.member_id,v_payment.calendar_year,v_payment.id,v_now,p_actor_id)
   on conflict(member_id,calendar_year) do nothing;
 end if;
 insert into public.audit_log(actor_auth_user_id,action,entity_type,entity_id,details)
 values(p_actor_id,'verify_payment','payment_submission',p_payment_id::text,jsonb_build_object('decision',p_decision));
 return query select p_decision;
end;
$payment$;
revoke all on function public.verify_membership_payment(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.verify_membership_payment(uuid,uuid,text,text) to service_role;
