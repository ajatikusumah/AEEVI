begin;
create table public.nra_recovery_requests (
 id uuid primary key default gen_random_uuid(),
 requester_id uuid not null unique references auth.users(id) on delete cascade,
 email text not null check(char_length(email) between 3 and 320),
 full_name text not null check(char_length(full_name) between 3 and 180),
 whatsapp text not null check(char_length(whatsapp) between 8 and 40),
 province text not null check(char_length(province) between 2 and 100),
 context text not null default '' check(char_length(context)<=300),
 status text not null default 'pending' check(status in ('pending','resolved','rejected')),
 resolved_member_id uuid references public.members(id) on delete restrict,
 reviewed_by uuid references auth.users(id) on delete restrict,
 reviewed_at timestamptz,
 created_at timestamptz not null default now(),
 check ((status='pending' and resolved_member_id is null and reviewed_by is null and reviewed_at is null) or
 (status='resolved' and resolved_member_id is not null and reviewed_by is not null and reviewed_at is not null) or
 (status='rejected' and resolved_member_id is null and reviewed_by is not null and reviewed_at is not null))
);
create index nra_recovery_pending_idx on public.nra_recovery_requests (created_at,id) where status='pending';
create unique index nra_recovery_resolved_member_idx on public.nra_recovery_requests (resolved_member_id) where status='resolved';
alter table public.nra_recovery_requests enable row level security;
revoke all on public.nra_recovery_requests from public,anon,authenticated;
grant select,insert,update on public.nra_recovery_requests to service_role;
-- The Edge Function authenticates the user and checks the admin role. No public
-- policy, public grants, or anonymous lookup. Recovery does not modify members.
commit;