create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 80),
  role text not null check (role in ('guardian', 'educator', 'therapist', 'caregiver')),
  created_at timestamptz not null default now()
);

create function public.create_focusflow_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_role text := new.raw_user_meta_data ->> 'role';
  selected_name text := new.raw_user_meta_data ->> 'display_name';
begin
  if selected_role is null or selected_role not in ('guardian', 'educator', 'therapist', 'caregiver') then
    selected_role := 'educator';
  end if;

  insert into public.profiles (id, display_name, role)
  values (
    new.id,
    coalesce(nullif(left(trim(selected_name), 80), ''), 'FocusFlow user'),
    selected_role
  );
  return new;
end;
$$;

create trigger on_focusflow_user_created
  after insert on auth.users
  for each row execute procedure public.create_focusflow_profile();

create table public.learners (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (char_length(display_name) between 1 and 80),
  created_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.learner_access (
  learner_id uuid not null references public.learners (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  access_role text not null check (access_role in ('guardian', 'educator', 'therapist', 'caregiver')),
  is_owner boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (learner_id, user_id)
);

create function public.add_focusflow_learner_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_role text;
begin
  select role into owner_role from public.profiles where id = new.created_by;
  insert into public.learner_access (learner_id, user_id, access_role, is_owner)
  values (new.id, new.created_by, coalesce(owner_role, 'educator'), true);
  return new;
end;
$$;

create trigger on_focusflow_learner_created
  after insert on public.learners
  for each row execute procedure public.add_focusflow_learner_owner();

create function public.current_user_has_learner_access(target_learner_id uuid)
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
  );
$$;

create function public.current_user_owns_learner(target_learner_id uuid)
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
      and access.is_owner
  );
$$;

create function public.invite_learner_collaborator(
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

  if not public.current_user_owns_learner(p_learner_id) then
    raise exception 'Only the learner profile owner can share access.';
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

create table public.task_assignments (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references public.learners (id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users (id) on delete restrict,
  title text not null check (char_length(title) between 1 and 100),
  instructions text not null check (char_length(instructions) between 1 and 500),
  status text not null default 'assigned' check (status in ('assigned', 'completed')),
  celebration_stars smallint not null default 0 check (celebration_stars between 0 and 3),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (id, learner_id),
  check ((status = 'assigned' and completed_at is null) or (status = 'completed' and completed_at is not null))
);

create table public.session_records (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references public.learners (id) on delete cascade,
  task_id uuid,
  created_by uuid not null default auth.uid() references auth.users (id) on delete restrict,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  duration_seconds integer not null check (duration_seconds >= 0),
  camera_used boolean not null default false,
  blink_count integer check (blink_count is null or blink_count >= 0),
  forward_facing_seconds integer check (forward_facing_seconds is null or forward_facing_seconds >= 0),
  tracking_quality text check (tracking_quality is null or tracking_quality in ('idle', 'warming', 'limited', 'steady')),
  created_at timestamptz not null default now(),
  foreign key (task_id, learner_id) references public.task_assignments (id, learner_id) on delete set null (task_id),
  check (ended_at >= started_at)
);

alter table public.profiles enable row level security;
alter table public.learners enable row level security;
alter table public.learner_access enable row level security;
alter table public.task_assignments enable row level security;
alter table public.session_records enable row level security;

create policy "Users can read their own profile"
  on public.profiles for select
  to authenticated
  using (id = (select auth.uid()));

create policy "Collaborators can read shared learner profiles"
  on public.learners for select
  to authenticated
  using (public.current_user_has_learner_access(id));

create policy "Authenticated users can create learner profiles"
  on public.learners for insert
  to authenticated
  with check (created_by = (select auth.uid()));

create policy "Owners can update learner aliases"
  on public.learners for update
  to authenticated
  using (public.current_user_owns_learner(id))
  with check (public.current_user_owns_learner(id));

create policy "Owners can delete learner profiles"
  on public.learners for delete
  to authenticated
  using (public.current_user_owns_learner(id));

create policy "Collaborators can see their own learner access"
  on public.learner_access for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "Collaborators can read assigned tasks"
  on public.task_assignments for select
  to authenticated
  using (public.current_user_has_learner_access(learner_id));

create policy "Collaborators can assign learning tasks"
  on public.task_assignments for insert
  to authenticated
  with check (
    created_by = (select auth.uid())
    and public.current_user_has_learner_access(learner_id)
  );

create policy "Collaborators can update task progress"
  on public.task_assignments for update
  to authenticated
  using (public.current_user_has_learner_access(learner_id))
  with check (public.current_user_has_learner_access(learner_id));

create policy "Collaborators can read session records"
  on public.session_records for select
  to authenticated
  using (public.current_user_has_learner_access(learner_id));

create policy "Collaborators can add session records"
  on public.session_records for insert
  to authenticated
  with check (
    created_by = (select auth.uid())
    and public.current_user_has_learner_access(learner_id)
  );

revoke all on table public.profiles, public.learners, public.learner_access,
  public.task_assignments, public.session_records from anon, authenticated;
grant select on table public.profiles to authenticated;
grant select, insert, update, delete on table public.learners to authenticated;
grant select on table public.learner_access to authenticated;
grant select, insert, update on table public.task_assignments to authenticated;
grant select, insert on table public.session_records to authenticated;

revoke all on function public.current_user_has_learner_access(uuid) from public;
revoke all on function public.current_user_owns_learner(uuid) from public;
revoke all on function public.invite_learner_collaborator(uuid, text, text) from public;
grant execute on function public.current_user_has_learner_access(uuid) to authenticated;
grant execute on function public.current_user_owns_learner(uuid) to authenticated;
grant execute on function public.invite_learner_collaborator(uuid, text, text) to authenticated;
