-- Run this once in Supabase Dashboard -> SQL Editor to enable learner codes,
-- clinician sharing, and non-video session summaries with Row Level Security.

create table if not exists public.learner_profiles (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  learner_code text not null check (char_length(learner_code) between 2 and 32),
  share_code text unique not null,
  created_at timestamptz not null default now()
);

create table if not exists public.clinician_access (
  learner_id uuid not null references public.learner_profiles(id) on delete cascade,
  clinician_user_id uuid not null references auth.users(id) on delete cascade,
  clinician_name text not null default '',
  clinician_email text not null default '',
  granted_at timestamptz not null default now(),
  primary key (learner_id, clinician_user_id)
);

create table if not exists public.session_summaries (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references public.learner_profiles(id) on delete cascade,
  recorded_by_user_id uuid not null references auth.users(id) on delete cascade,
  duration_seconds integer not null check (duration_seconds >= 0 and duration_seconds <= 28800),
  steady_forward_seconds integer not null check (steady_forward_seconds >= 0),
  approximate_blink_count integer check (approximate_blink_count is null or approximate_blink_count >= 0),
  signal_quality text not null check (signal_quality in ('idle', 'warming', 'limited', 'steady')),
  notes text not null default '' check (char_length(notes) <= 4000),
  created_at timestamptz not null default now()
);

alter table public.learner_profiles enable row level security;
alter table public.clinician_access enable row level security;
alter table public.session_summaries enable row level security;

create policy "Owners manage own learners"
  on public.learner_profiles for all
  using (owner_user_id = auth.uid())
  with check (owner_user_id = auth.uid());

create policy "Clinicians read shared learners"
  on public.learner_profiles for select
  using (
    exists (
      select 1 from public.clinician_access ca
      where ca.learner_id = learner_profiles.id
        and ca.clinician_user_id = auth.uid()
    )
  );

create policy "Owners manage clinician access"
  on public.clinician_access for all
  using (
    exists (
      select 1 from public.learner_profiles l
      where l.id = clinician_access.learner_id and l.owner_user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.learner_profiles l
      where l.id = clinician_access.learner_id and l.owner_user_id = auth.uid()
    )
  );

create policy "Clinicians view own access grants"
  on public.clinician_access for select
  using (clinician_user_id = auth.uid());

create policy "Owners manage own session summaries"
  on public.session_summaries for all
  using (
    exists (
      select 1 from public.learner_profiles l
      where l.id = session_summaries.learner_id and l.owner_user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.learner_profiles l
      where l.id = session_summaries.learner_id and l.owner_user_id = auth.uid()
    )
  );

create policy "Clinicians read shared session summaries"
  on public.session_summaries for select
  using (
    exists (
      select 1 from public.clinician_access ca
      where ca.learner_id = session_summaries.learner_id
        and ca.clinician_user_id = auth.uid()
    )
  );

create or replace function public.claim_learner_by_share_code(p_share_code text)
returns setof public.learner_profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_role text := coalesce(auth.jwt() -> 'user_metadata' ->> 'role', '');
  v_name text := coalesce(auth.jwt() -> 'user_metadata' ->> 'name', '');
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_learner public.learner_profiles%rowtype;
begin
  if v_user_id is null or v_role <> 'clinician' then
    raise exception 'Only clinician accounts can link a learner via share code.';
  end if;

  select * into v_learner
  from public.learner_profiles
  where share_code = upper(trim(p_share_code));

  if not found then
    return;
  end if;

  if v_learner.owner_user_id <> v_user_id then
    insert into public.clinician_access (learner_id, clinician_user_id, clinician_name, clinician_email)
    values (v_learner.id, v_user_id, v_name, v_email)
    on conflict (learner_id, clinician_user_id) do nothing;
  end if;

  return next v_learner;
end;
$$;
