-- Calls and texts Murry logs in DealerRock as touches. Written by the phone, read by the portal.
create table public.crm_touches (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  external_key text not null,
  lead_name text not null,
  kind text not null,
  attempted boolean not null default false,
  contacted boolean not null default false,
  note text not null default '',
  occurred_at timestamptz not null,
  status text not null,
  error text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, external_key)
);
create index crm_touches_when on public.crm_touches (user_id, occurred_at desc);
alter table public.crm_touches enable row level security;
revoke all on public.crm_touches from anon, authenticated;
grant select, insert, update, delete on public.crm_touches to authenticated;
create policy "owner only crm_touches" on public.crm_touches for all to authenticated
  using ((select public.is_owner()) and user_id = (select auth.uid()))
  with check ((select public.is_owner()) and user_id = (select auth.uid()));
