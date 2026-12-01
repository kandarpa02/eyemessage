-- 0002: conversations, participants, messages, attachment foundation, RLS and
-- the direct-conversation RPC.
--
-- Design notes
--  * conversations.direct_key is a canonical, order-independent key for a pair of
--    users ("<uuid>:<uuid>"). A unique constraint on it is what prevents duplicate
--    direct conversations. It is NULL for group conversations, and Postgres allows
--    any number of NULLs in a unique constraint.
--  * Users never insert into conversations or conversation_participants directly.
--    Both tables have no INSERT policy, so the only way in is the
--    create_direct_conversation() RPC (security definer, auth-checked). That is how
--    "a user cannot add themselves to an existing conversation" is enforced.
--  * Messages are soft-deleted (deleted_at + content nulled). There is no DELETE
--    grant or policy, so history stays referentially intact.
--  * Exactly two triggers exist in this migration, both documented here.

create type public.conversation_type as enum ('direct', 'group');
create type public.message_type as enum ('text', 'image', 'file', 'system');

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  type public.conversation_type not null default 'direct',
  title text,
  direct_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint conversations_direct_key_key unique (direct_key),
  constraint conversations_title_length check (title is null or char_length(btrim(title)) between 1 and 100),
  constraint conversations_direct_key_matches_type check ((type = 'direct') = (direct_key is not null))
);

create index conversations_updated_at_idx
  on public.conversations (updated_at desc, id desc);

comment on column public.conversations.direct_key is
  'Canonical "<least(uuid)>:<greatest(uuid)>" key for direct conversations; NULL for groups. Unique = no duplicate DMs.';

create table public.conversation_participants (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_read_at timestamptz not null default now(),

  constraint conversation_participants_unique unique (conversation_id, user_id)
);

create index conversation_participants_user_idx
  on public.conversation_participants (user_id, conversation_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  content text,
  message_type public.message_type not null default 'text',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz,

  constraint messages_content_state check (
    (deleted_at is null
      and content is not null
      and char_length(btrim(content)) between 1 and 4000)
    or
    (deleted_at is not null and content is null)
  )
);

create index messages_conversation_created_idx
  on public.messages (conversation_id, created_at desc, id desc);

create index messages_sender_idx on public.messages (sender_id);

-- Foundation only: no upload/write path is implemented in Phase 1.
create table public.message_attachments (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages (id) on delete cascade,
  storage_path text not null,
  mime_type text not null,
  size_bytes bigint not null,
  width integer,
  height integer,
  created_at timestamptz not null default now(),

  constraint message_attachments_storage_path_key unique (storage_path),
  constraint message_attachments_size_valid check (size_bytes > 0 and size_bytes <= 26214400)
);

create index message_attachments_message_idx on public.message_attachments (message_id);

-- ---------------------------------------------------------------------------
-- Membership helper
-- ---------------------------------------------------------------------------
-- A policy on conversation_participants that queried conversation_participants
-- would recurse. This function is security definer so it can check membership
-- without triggering RLS, and it always evaluates the *caller* (auth.uid()).
create or replace function public.is_conversation_participant(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversation_participants cp
    where cp.conversation_id = p_conversation_id
      and cp.user_id = (select auth.uid())
  );
$$;

comment on function public.is_conversation_participant(uuid) is
  'Returns true when the caller (auth.uid()) is a participant of the given conversation. Security definer to avoid RLS recursion.';

revoke execute on function public.is_conversation_participant(uuid) from public;
revoke execute on function public.is_conversation_participant(uuid) from anon;
grant execute on function public.is_conversation_participant(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Direct conversation creation (idempotent)
-- ---------------------------------------------------------------------------
create or replace function public.create_direct_conversation(p_other_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_direct_key text;
  v_conversation_id uuid;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_other_user_id is null or p_other_user_id = v_me then
    raise exception 'Invalid conversation recipient' using errcode = '22023';
  end if;

  if not exists (select 1 from public.profiles p where p.id = p_other_user_id) then
    raise exception 'Recipient does not exist' using errcode = '22023';
  end if;

  v_direct_key := least(v_me::text, p_other_user_id::text)
               || ':' || greatest(v_me::text, p_other_user_id::text);

  -- DO UPDATE (no-op) rather than DO NOTHING: it always returns the row, including
  -- when another transaction inserted the same pair concurrently.
  insert into public.conversations (type, direct_key)
  values ('direct', v_direct_key)
  on conflict (direct_key) do update
    set direct_key = public.conversations.direct_key
  returning id into v_conversation_id;

  insert into public.conversation_participants (conversation_id, user_id)
  values (v_conversation_id, v_me), (v_conversation_id, p_other_user_id)
  on conflict (conversation_id, user_id) do nothing;

  return v_conversation_id;
end;
$$;

comment on function public.create_direct_conversation(uuid) is
  'Returns the existing direct conversation with p_other_user_id, or creates one. The only write path into conversations/conversation_participants.';

revoke execute on function public.create_direct_conversation(uuid) from public;
revoke execute on function public.create_direct_conversation(uuid) from anon;
grant execute on function public.create_direct_conversation(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Conversation activity trigger
-- ---------------------------------------------------------------------------
-- Needed because clients have no UPDATE privilege on conversations (they must not
-- be able to forge activity/ordering), yet every new message must move the
-- conversation to the top of the list.
create or replace function public.touch_conversation_on_new_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations
     set updated_at = new.created_at
   where id = new.conversation_id;

  return null;
end;
$$;

comment on function public.touch_conversation_on_new_message() is
  'Trigger on messages insert: bumps conversations.updated_at so conversation lists sort by latest activity.';

revoke execute on function public.touch_conversation_on_new_message() from public;
revoke execute on function public.touch_conversation_on_new_message() from anon;
revoke execute on function public.touch_conversation_on_new_message() from authenticated;

create trigger messages_touch_conversation
  after insert on public.messages
  for each row
  execute function public.touch_conversation_on_new_message();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.conversations enable row level security;
alter table public.conversation_participants enable row level security;
alter table public.messages enable row level security;
alter table public.message_attachments enable row level security;

revoke all on public.conversations from anon;
revoke all on public.conversations from authenticated;
revoke all on public.conversation_participants from anon;
revoke all on public.conversation_participants from authenticated;
revoke all on public.messages from anon;
revoke all on public.messages from authenticated;
revoke all on public.message_attachments from anon;
revoke all on public.message_attachments from authenticated;

grant select on public.conversations to authenticated;
grant select on public.conversation_participants to authenticated;
grant update (last_read_at) on public.conversation_participants to authenticated;
grant select on public.messages to authenticated;
grant insert (conversation_id, sender_id, content, message_type) on public.messages to authenticated;
grant update (content, edited_at, deleted_at, updated_at) on public.messages to authenticated;
grant select on public.message_attachments to authenticated;

create policy "Participants can read their conversations"
  on public.conversations
  for select
  to authenticated
  using (public.is_conversation_participant(id));

create policy "Participants can read participants of their conversations"
  on public.conversation_participants
  for select
  to authenticated
  using (public.is_conversation_participant(conversation_id));

create policy "Participants can update their own read state"
  on public.conversation_participants
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "Participants can read messages"
  on public.messages
  for select
  to authenticated
  using (public.is_conversation_participant(conversation_id));

create policy "Participants can send messages as themselves"
  on public.messages
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and message_type = 'text'
    and public.is_conversation_participant(conversation_id)
  );

create policy "Senders can edit their own live messages"
  on public.messages
  for update
  to authenticated
  using (sender_id = (select auth.uid()) and deleted_at is null)
  with check (sender_id = (select auth.uid()));

create policy "Participants can read attachments of messages they can read"
  on public.message_attachments
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.messages m
      where m.id = message_id
        and public.is_conversation_participant(m.conversation_id)
    )
  );

-- ---------------------------------------------------------------------------
-- Conversation list view (RLS still applies: security_invoker)
-- ---------------------------------------------------------------------------
create view public.conversation_summaries
with (security_invoker = true)
as
select
  c.id as conversation_id,
  c.type,
  c.title,
  c.updated_at as conversation_updated_at,
  cp.last_read_at,
  lm.id as last_message_id,
  lm.content as last_message_content,
  lm.message_type as last_message_type,
  lm.sender_id as last_message_sender_id,
  lm.created_at as last_message_at,
  (
    select count(*)::integer
    from public.messages m
    where m.conversation_id = c.id
      and m.deleted_at is null
      and m.sender_id <> (select auth.uid())
      and m.created_at > cp.last_read_at
  ) as unread_count
from public.conversations c
join public.conversation_participants cp
  on cp.conversation_id = c.id
 and cp.user_id = (select auth.uid())
left join lateral (
  select m.id, m.content, m.message_type, m.sender_id, m.created_at
  from public.messages m
  where m.conversation_id = c.id
  order by m.created_at desc, m.id desc
  limit 1
) lm on true;

comment on view public.conversation_summaries is
  'One row per conversation the caller participates in, with last message and unread count. security_invoker keeps RLS in force.';

revoke all on public.conversation_summaries from anon;
grant select on public.conversation_summaries to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime: publish messages (insert/edit/soft-delete arrive as INSERT/UPDATE)
-- and participants (new conversations appear for the other user).
-- ---------------------------------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table public.messages;
exception
  when duplicate_object then null;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.conversation_participants;
exception
  when duplicate_object then null;
end;
$$;
