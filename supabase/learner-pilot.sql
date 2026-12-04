-- Apply after supabase/schema.sql in a pilot environment.
begin;

create table if not exists public.clinician_guidance (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references public.learner_profiles(id) on delete cascade,
  clinician_user_id uuid not null references auth.users(id) on delete cascade,
  guidance text not null check (char_length(btrim(guidance)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists clinician_guidance_learner_created
  on public.clinician_guidance (learner_id, created_at desc);

create table if not exists public.activity_completions (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references public.learner_profiles(id) on delete cascade,
  activity text not null check (activity = 'symbol-match'),
  created_at timestamptz not null default now()
);
create index if not exists activity_completions_learner_created
  on public.activity_completions (learner_id, created_at desc);

alter table public.clinician_guidance enable row level security;
alter table public.activity_completions enable row level security;

revoke all on public.clinician_guidance, public.activity_completions from public, anon, authenticated;
grant select on public.clinician_guidance, public.activity_completions to authenticated;
grant insert (learner_id, clinician_user_id, guidance) on public.clinician_guidance to authenticated;
grant insert (id, learner_id, activity) on public.activity_completions to authenticated;

drop policy if exists "Read own or shared activity completions" on public.activity_completions;
create policy "Read own or shared activity completions" on public.activity_completions for select to authenticated
  using (
    focusflow_private.owns_learner(learner_id) or exists (
      select 1 from public.clinician_access
      where clinician_access.learner_id = activity_completions.learner_id
        and clinician_user_id = auth.uid()
    )
  );

drop policy if exists "Owners record activity completions" on public.activity_completions;
create policy "Owners record activity completions" on public.activity_completions for insert to authenticated
  with check (focusflow_private.owns_learner(learner_id));

drop policy if exists "Owners and authors read guidance" on public.clinician_guidance;
create policy "Owners and authors read guidance" on public.clinician_guidance for select to authenticated
  using (
    focusflow_private.owns_learner(learner_id) or (
      clinician_user_id = auth.uid() and exists (
        select 1 from public.clinician_access
        where clinician_access.learner_id = clinician_guidance.learner_id
          and clinician_access.clinician_user_id = auth.uid()
      )
    )
  );

drop policy if exists "Verified linked clinicians write guidance" on public.clinician_guidance;
create policy "Verified linked clinicians write guidance" on public.clinician_guidance for insert to authenticated
  with check (
    clinician_user_id = auth.uid()
    and auth.jwt() -> 'app_metadata' -> 'focusflow_clinician_verified' = 'true'::jsonb
    and exists (
      select 1 from public.clinician_access
      where clinician_access.learner_id = clinician_guidance.learner_id
        and clinician_access.clinician_user_id = auth.uid()
    )
  );

commit;
