-- Run in Supabase Dashboard -> SQL Editor to enable learner codes,
-- clinician sharing, and non-video session summaries with Row Level Security.

begin;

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

-- Rotate older short share codes when upgrading to the pilot.
update public.learner_profiles
set share_code = upper(replace(gen_random_uuid()::text, '-', ''))
where char_length(share_code) < 32;

alter table public.learner_profiles enable row level security;
alter table public.clinician_access enable row level security;
alter table public.session_summaries enable row level security;

-- Evaluate ownership without going back through the learner sharing policy.
-- The function owner must also own learner_profiles so it can bypass its RLS.
create schema if not exists focusflow_private;

create or replace function focusflow_private.owns_learner(p_learner_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.learner_profiles
    where id = p_learner_id and owner_user_id = auth.uid()
  );
$$;

revoke all on schema focusflow_private from public, anon, authenticated;
revoke all on function focusflow_private.owns_learner(uuid) from public, anon, authenticated;
grant execute on function focusflow_private.owns_learner(uuid) to authenticated;

revoke all on public.learner_profiles, public.clinician_access, public.session_summaries
  from public, anon, authenticated;
grant select, insert, update, delete on public.learner_profiles, public.session_summaries to authenticated;
grant select, delete on public.clinician_access to authenticated;

drop policy if exists "Owners manage own learners" on public.learner_profiles;
create policy "Owners manage own learners"
  on public.learner_profiles for all to authenticated
  using (owner_user_id = auth.uid())
  with check (owner_user_id = auth.uid());

drop policy if exists "Clinicians read shared learners" on public.learner_profiles;
create policy "Clinicians read shared learners"
  on public.learner_profiles for select to authenticated
  using (
    exists (
      select 1 from public.clinician_access ca
      where ca.learner_id = learner_profiles.id
        and ca.clinician_user_id = auth.uid()
    )
  );

drop policy if exists "Owners manage clinician access" on public.clinician_access;
create policy "Owners manage clinician access"
  on public.clinician_access for all to authenticated
  using (focusflow_private.owns_learner(learner_id))
  with check (focusflow_private.owns_learner(learner_id));

drop policy if exists "Clinicians view own access grants" on public.clinician_access;
create policy "Clinicians view own access grants"
  on public.clinician_access for select to authenticated
  using (
    clinician_user_id = auth.uid()
    and auth.jwt() -> 'app_metadata' -> 'focusflow_clinician_verified' = 'true'::jsonb
  );

drop policy if exists "Owners manage own session summaries" on public.session_summaries;
create policy "Owners manage own session summaries"
  on public.session_summaries for all to authenticated
  using (focusflow_private.owns_learner(learner_id))
  with check (focusflow_private.owns_learner(learner_id) and recorded_by_user_id = auth.uid());

drop policy if exists "Clinicians read shared session summaries" on public.session_summaries;
create policy "Clinicians read shared session summaries"
  on public.session_summaries for select to authenticated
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
  v_verified boolean := coalesce(auth.jwt() -> 'app_metadata' -> 'focusflow_clinician_verified' = 'true'::jsonb, false);
  v_name text := coalesce(auth.jwt() -> 'user_metadata' ->> 'name', '');
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_learner public.learner_profiles%rowtype;
begin
  if v_user_id is null or not v_verified then
    raise exception 'Only verified clinicians can link a learner via share code.';
  end if;

  select * into v_learner
  from public.learner_profiles
  where share_code = upper(trim(p_share_code))
  for update;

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

revoke all on function public.claim_learner_by_share_code(text) from public, anon, authenticated;
grant execute on function public.claim_learner_by_share_code(text) to authenticated;

create or replace function public.revoke_learner_clinician(p_learner_id uuid, p_clinician_user_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- Updating first serializes revocation and link attempts for the same learner.
  update public.learner_profiles
  set share_code = upper(replace(gen_random_uuid()::text, '-', ''))
  where id = p_learner_id and owner_user_id = auth.uid()
    and exists (
      select 1 from public.clinician_access
      where learner_id = p_learner_id and clinician_user_id = p_clinician_user_id
    );
  if not found then return false; end if;
  delete from public.clinician_access
  where learner_id = p_learner_id and clinician_user_id = p_clinician_user_id;
  return found;
end;
$$;
revoke all on function public.revoke_learner_clinician(uuid, uuid) from public, anon, authenticated;
grant execute on function public.revoke_learner_clinician(uuid, uuid) to authenticated;

commit;
