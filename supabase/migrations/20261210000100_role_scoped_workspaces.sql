create function public.current_user_has_profile_role(allowed_roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles as profile
    where profile.id = (select auth.uid())
      and profile.role = any(allowed_roles)
  );
$$;

create function public.current_user_has_learner_role(
  target_learner_id uuid,
  allowed_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.learner_access as access
    where access.learner_id = target_learner_id
      and access.user_id = (select auth.uid())
      and access.access_role = any(allowed_roles)
  );
$$;

drop policy if exists "Authenticated users can create learner profiles" on public.learners;
create policy "Guardians and educators can create learner profiles"
  on public.learners for insert
  to authenticated
  with check (
    created_by = (select auth.uid())
    and public.current_user_has_profile_role(array['guardian', 'educator'])
  );

drop policy if exists "Owners can update learner aliases" on public.learners;
create policy "Guardian and educator owners can update learner aliases"
  on public.learners for update
  to authenticated
  using (
    public.current_user_owns_learner(id)
    and public.current_user_has_learner_role(id, array['guardian', 'educator'])
  )
  with check (
    public.current_user_owns_learner(id)
    and public.current_user_has_learner_role(id, array['guardian', 'educator'])
  );

drop policy if exists "Owners can delete learner profiles" on public.learners;
create policy "Guardian and educator owners can delete learner profiles"
  on public.learners for delete
  to authenticated
  using (
    public.current_user_owns_learner(id)
    and public.current_user_has_learner_role(id, array['guardian', 'educator'])
  );

create or replace function public.invite_learner_collaborator(
  p_learner_id uuid,
  p_email text,
  p_role text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  invited_user_id uuid;
begin
  if p_role not in ('guardian', 'educator', 'therapist', 'caregiver') then
    raise exception 'Choose a supported collaborator role.';
  end if;

  if not public.current_user_owns_learner(p_learner_id)
    or not public.current_user_has_learner_role(p_learner_id, array['guardian', 'educator']) then
    raise exception 'Only guardian or educator owners can share access.';
  end if;

  select users.id
  into invited_user_id
  from auth.users as users
  where lower(users.email) = lower(trim(p_email))
    and users.email_confirmed_at is not null;

  if invited_user_id is null then
    raise exception 'A confirmed FocusFlow account with that email was not found.';
  end if;

  insert into public.learner_access (learner_id, user_id, access_role)
  values (p_learner_id, invited_user_id, p_role)
  on conflict (learner_id, user_id)
  do update set access_role = excluded.access_role;
end;
$$;

drop policy if exists "Collaborators can assign learning tasks" on public.task_assignments;
create policy "Guardians educators and therapists can assign learning tasks"
  on public.task_assignments for insert
  to authenticated
  with check (
    created_by = (select auth.uid())
    and public.current_user_has_learner_role(
      learner_id,
      array['guardian', 'educator', 'therapist']
    )
  );

drop policy if exists "Collaborators can update task progress" on public.task_assignments;
revoke update on table public.task_assignments from authenticated;

create function public.complete_learner_task(target_task_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  completed_task_id uuid;
begin
  update public.task_assignments as task
  set status = 'completed',
      completed_at = now(),
      celebration_stars = 1
  where task.id = target_task_id
    and task.status = 'assigned'
    and public.current_user_has_learner_access(task.learner_id)
  returning task.id into completed_task_id;

  if completed_task_id is null then
    raise exception 'This task was already completed or is no longer available.';
  end if;
end;
$$;

drop policy if exists "Collaborators can read session records" on public.session_records;
create policy "Guardian educator and therapist roles can read session records"
  on public.session_records for select
  to authenticated
  using (
    public.current_user_has_learner_role(
      learner_id,
      array['guardian', 'educator', 'therapist']
    )
  );

drop policy if exists "Collaborators can add session records" on public.session_records;
create policy "Collaborators can add role-appropriate session records"
  on public.session_records for insert
  to authenticated
  with check (
    created_by = (select auth.uid())
    and public.current_user_has_learner_access(learner_id)
    and (
      public.current_user_has_learner_role(
        learner_id,
        array['guardian', 'educator', 'therapist']
      )
      or (
        camera_used = false
        and blink_count is null
        and forward_facing_seconds is null
        and tracking_quality is null
      )
    )
  );

revoke all on function public.current_user_has_profile_role(text[]) from public;
revoke all on function public.current_user_has_learner_role(uuid, text[]) from public;
revoke all on function public.complete_learner_task(uuid) from public;
grant execute on function public.current_user_has_profile_role(text[]) to authenticated;
grant execute on function public.current_user_has_learner_role(uuid, text[]) to authenticated;
grant execute on function public.complete_learner_task(uuid) to authenticated;
grant execute on function public.invite_learner_collaborator(uuid, text, text) to authenticated;
