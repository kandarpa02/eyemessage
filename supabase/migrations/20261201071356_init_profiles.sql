-- 0001: public profiles + per-user settings, and the signup trigger that creates them.
--
-- Design notes
--  * Email is deliberately NOT stored here. It is authoritative in auth.users and
--    readable by its owner through auth.getUser(). Profiles are readable by every
--    signed-in user (search, participants, sender names), and RLS cannot hide a
--    single column, so storing email here would leak it to everyone.
--  * The trigger is the only automatic writer. It generates a collision-safe
--    username from the Google profile (name/email) because username is NOT NULL
--    and OAuth metadata does not always include a handle.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  username text not null,
  avatar_url text,
  bio text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint profiles_username_key unique (username),
  constraint profiles_username_format check (username ~ '^[a-z0-9_]{3,30}$'),
  constraint profiles_display_name_length check (char_length(display_name) between 1 and 50),
  constraint profiles_bio_length check (bio is null or char_length(bio) <= 280),
  constraint profiles_avatar_url_length check (avatar_url is null or char_length(avatar_url) <= 2048)
);

comment on table public.profiles is
  'Public profile data for each auth user. Email is intentionally not stored here.';

create table public.user_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  theme text not null default 'system',
  notifications_enabled boolean not null default true,
  notification_sound boolean not null default true,
  show_online_presence boolean not null default true,
  read_receipts_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint user_settings_theme_valid check (theme in ('light', 'dark', 'system'))
);

-- Default ACLs in this project grant anon/authenticated full CRUD on new public
-- tables, so every privilege is revoked and re-granted explicitly.
alter table public.profiles enable row level security;
alter table public.user_settings enable row level security;

revoke all on public.profiles from anon;
revoke all on public.profiles from authenticated;
revoke all on public.user_settings from anon;
revoke all on public.user_settings from authenticated;

-- Column-level grants: a user can never rewrite their own id or created_at, and
-- cannot touch anyone else's row because of the RLS predicate below.
grant select on public.profiles to authenticated;
grant update (display_name, username, bio, avatar_url, updated_at)
  on public.profiles to authenticated;

grant select on public.user_settings to authenticated;
grant insert (user_id) on public.user_settings to authenticated;
grant update (
  theme,
  notifications_enabled,
  notification_sound,
  show_online_presence,
  read_receipts_enabled,
  updated_at
) on public.user_settings to authenticated;

create policy "Signed-in users can read profiles"
  on public.profiles
  for select
  to authenticated
  using (true);

create policy "Users can update their own profile"
  on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy "Users can read their own settings"
  on public.user_settings
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- Lets the app self-heal if the signup trigger ever failed, without allowing a
-- user to create settings for somebody else.
create policy "Users can create their own settings"
  on public.user_settings
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their own settings"
  on public.user_settings
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Runs as the function owner (postgres), which is required to write profiles and
-- settings for a brand-new auth user before any JWT exists.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  base_username text;
  candidate text;
  suffix int := 0;
  resolved_display_name text;
begin
  base_username := lower(coalesce(
    new.raw_user_meta_data ->> 'user_name',
    new.raw_user_meta_data ->> 'preferred_username',
    split_part(coalesce(new.email, ''), '@', 1)
  ));
  base_username := regexp_replace(base_username, '[^a-z0-9_]', '', 'g');

  if char_length(base_username) < 3 then
    base_username := 'user';
  end if;

  base_username := left(base_username, 20);
  candidate := base_username;

  while exists (select 1 from public.profiles p where p.username = candidate) loop
    suffix := suffix + 1;
    candidate := base_username || suffix::text;

    if suffix > 100 then
      candidate := left(base_username, 20) || substr(replace(new.id::text, '-', ''), 1, 8);
      exit;
    end if;
  end loop;

  resolved_display_name := left(coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
    base_username
  ), 50);

  begin
    insert into public.profiles (id, display_name, username)
    values (new.id, resolved_display_name, candidate);
  exception when unique_violation then
    -- Another signup grabbed the same username between the loop and the insert.
    insert into public.profiles (id, display_name, username)
    values (
      new.id,
      resolved_display_name,
      left(base_username, 20) || '_' || substr(replace(new.id::text, '-', ''), 1, 6)
    );
  end;

  insert into public.user_settings (user_id) values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

comment on function public.handle_new_user() is
  'Trigger on auth.users insert: creates the matching profile (with a generated username) and default settings.';

revoke execute on function public.handle_new_user() from public;
revoke execute on function public.handle_new_user() from anon;
revoke execute on function public.handle_new_user() from authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();
