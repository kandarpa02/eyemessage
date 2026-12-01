-- Row Level Security and constraint test suite (Phase 1).
--
-- Run as a single transaction with a privileged connection (Supabase SQL editor
-- or the MCP `execute_sql` tool). Everything is rolled back at the end, including
-- the temporary auth users. Any failed assertion raises an exception and aborts
-- the transaction with a "FAIL:" message.
--
-- It creates real auth.users rows so the signup trigger runs for real, then
-- switches to the `authenticated` role with simulated JWT claims for each user.

begin;

-- ---------------------------------------------------------------------------
-- Fixtures: three real auth users (trigger creates profile + settings)
-- ---------------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
  (
    '00000000-0000-0000-0000-000000000000',
    '11111111-1111-1111-1111-111111111111',
    'authenticated', 'authenticated', 'rls-alice@example.test', '',
    now(),
    '{"provider":"google","providers":["google"]}',
    '{"full_name":"Alice Tester","user_name":"rls_alice"}',
    now(), now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '22222222-2222-2222-2222-222222222222',
    'authenticated', 'authenticated', 'rls-bob@example.test', '',
    now(),
    '{"provider":"google","providers":["google"]}',
    '{"full_name":"Bob Tester","user_name":"rls_bob"}',
    now(), now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '33333333-3333-3333-3333-333333333333',
    'authenticated', 'authenticated', 'rls-carol@example.test', '',
    now(),
    '{"provider":"google","providers":["google"]}',
    '{"full_name":"Carol Tester","user_name":"rls_carol"}',
    now(), now()
  );

-- Signup trigger assertions
do $$
begin
  -- Count only the fixture ids: a real project may already have signed-up users.
  if (
    select count(*) from public.profiles
     where id in (
       '11111111-1111-1111-1111-111111111111',
       '22222222-2222-2222-2222-222222222222',
       '33333333-3333-3333-3333-333333333333'
     )
  ) <> 3 then
    raise exception 'FAIL: expected 3 profiles from signup trigger, got %',
      (
        select count(*) from public.profiles
         where id in (
           '11111111-1111-1111-1111-111111111111',
           '22222222-2222-2222-2222-222222222222',
           '33333333-3333-3333-3333-333333333333'
         )
      );
  end if;

  if (
    select count(*) from public.user_settings
     where user_id in (
       '11111111-1111-1111-1111-111111111111',
       '22222222-2222-2222-2222-222222222222',
       '33333333-3333-3333-3333-333333333333'
     )
  ) <> 3 then
    raise exception 'FAIL: expected 3 settings rows from signup trigger, got %',
      (
        select count(*) from public.user_settings
         where user_id in (
           '11111111-1111-1111-1111-111111111111',
           '22222222-2222-2222-2222-222222222222',
           '33333333-3333-3333-3333-333333333333'
         )
      );
  end if;

  if not exists (
    select 1 from public.profiles
    where id = '11111111-1111-1111-1111-111111111111'
      and username = 'rls_alice'
      and display_name = 'Alice Tester'
  ) then
    raise exception 'FAIL: signup trigger did not build the expected profile';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Anonymous access
-- ---------------------------------------------------------------------------
set local role anon;

do $$
begin
  begin
    perform 1 from public.profiles;
    raise exception 'FAIL: anon could select profiles';
  exception when insufficient_privilege then null;
  end;

  begin
    perform 1 from public.messages;
    raise exception 'FAIL: anon could select messages';
  exception when insufficient_privilege then null;
  end;

  begin
    perform public.is_conversation_participant('00000000-0000-0000-0000-000000000000');
    raise exception 'FAIL: anon could execute is_conversation_participant';
  exception when insufficient_privilege then null;
  end;

  begin
    perform public.mark_conversation_read('00000000-0000-0000-0000-000000000000');
    raise exception 'FAIL: anon could execute mark_conversation_read';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;

-- ---------------------------------------------------------------------------
-- Alice: profile rules
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated","email":"rls-alice@example.test"}';

do $$
declare
  affected integer;
begin
  -- Can read other users' public profiles (needed for search/participants).
  if not exists (select 1 from public.profiles where id = '22222222-2222-2222-2222-222222222222') then
    raise exception 'FAIL: alice could not read bob''s public profile';
  end if;

  -- Cannot update someone else's profile.
  update public.profiles set display_name = 'Hacked' where id = '22222222-2222-2222-2222-222222222222';
  get diagnostics affected = row_count;
  if affected <> 0 then
    raise exception 'FAIL: alice updated bob''s profile (% rows)', affected;
  end if;

  -- Can update her own profile.
  update public.profiles
     set display_name = 'Alice Updated', bio = 'hello', updated_at = now()
   where id = '11111111-1111-1111-1111-111111111111';
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'FAIL: alice could not update her own profile';
  end if;

  -- Cannot rename herself to another user's username.
  begin
    update public.profiles set username = 'rls_bob'
     where id = '11111111-1111-1111-1111-111111111111';
    raise exception 'FAIL: duplicate username was accepted';
  exception when unique_violation then null;
  end;

  -- Cannot store an invalid username.
  begin
    update public.profiles set username = 'Not Valid!'
     where id = '11111111-1111-1111-1111-111111111111';
    raise exception 'FAIL: invalid username was accepted';
  exception when check_violation then null;
  end;

  -- Cannot move her profile row to another user id (column grant).
  begin
    update public.profiles set id = '22222222-2222-2222-2222-222222222222'
     where id = '11111111-1111-1111-1111-111111111111';
    raise exception 'FAIL: profile id was updatable';
  exception when insufficient_privilege then null;
  end;

  -- Cannot create a profile for somebody else.
  begin
    insert into public.profiles (id, display_name, username)
    values ('44444444-4444-4444-4444-444444444444', 'Forged', 'forged_user');
    raise exception 'FAIL: alice could insert a profile directly';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Alice: settings rules
-- ---------------------------------------------------------------------------
do $$
declare
  affected integer;
begin
  if not exists (
    select 1 from public.user_settings
    where user_id = '11111111-1111-1111-1111-111111111111'
  ) then
    raise exception 'FAIL: alice cannot read her own settings';
  end if;

  if exists (
    select 1 from public.user_settings
    where user_id = '22222222-2222-2222-2222-222222222222'
  ) then
    raise exception 'FAIL: alice can read bob''s settings';
  end if;

  update public.user_settings set theme = 'dark', updated_at = now()
   where user_id = '11111111-1111-1111-1111-111111111111';
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'FAIL: alice could not update her own settings';
  end if;

  begin
    update public.user_settings set theme = 'neon'
     where user_id = '11111111-1111-1111-1111-111111111111';
    raise exception 'FAIL: invalid theme was accepted';
  exception when check_violation then null;
  end;

  update public.user_settings set theme = 'light'
   where user_id = '22222222-2222-2222-2222-222222222222';
  get diagnostics affected = row_count;
  if affected <> 0 then
    raise exception 'FAIL: alice updated bob''s settings';
  end if;

  begin
    insert into public.user_settings (user_id) values ('33333333-3333-3333-3333-333333333333');
    raise exception 'FAIL: alice created settings for carol';
  exception when insufficient_privilege then null;
  end;

  -- The settings form sends every preference column in one UPDATE.
  update public.user_settings
     set theme = 'dark',
         notifications_enabled = false,
         notification_sound = false,
         show_online_presence = true,
         read_receipts_enabled = false,
         updated_at = now()
   where user_id = '11111111-1111-1111-1111-111111111111';
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'FAIL: full-row settings update did not apply';
  end if;

  if not exists (
    select 1 from public.user_settings
     where user_id = '11111111-1111-1111-1111-111111111111'
       and theme = 'dark'
       and notifications_enabled = false
       and notification_sound = false
       and read_receipts_enabled = false
  ) then
    raise exception 'FAIL: full-row settings update did not persist';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Conversations: creation is RPC-only and idempotent
-- ---------------------------------------------------------------------------
do $$
declare
  first_id uuid;
  second_id uuid;
  direct_count integer;
begin
  begin
    insert into public.conversations (type, direct_key)
    values ('direct', '11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222');
    raise exception 'FAIL: alice could insert a conversation directly';
  exception when insufficient_privilege then null;
  end;

  first_id := public.create_direct_conversation('22222222-2222-2222-2222-222222222222');
  second_id := public.create_direct_conversation('22222222-2222-2222-2222-222222222222');

  if first_id is null or first_id <> second_id then
    raise exception 'FAIL: direct conversation creation is not idempotent';
  end if;

  select count(*) into direct_count
    from public.conversations
   where type = 'direct';
  if direct_count <> 1 then
    raise exception 'FAIL: expected 1 direct conversation, got %', direct_count;
  end if;

  begin
    insert into public.conversation_participants (conversation_id, user_id)
    values (first_id, '33333333-3333-3333-3333-333333333333');
    raise exception 'FAIL: alice could add a participant directly';
  exception when insufficient_privilege then null;
  end;

  begin
    perform public.create_direct_conversation('11111111-1111-1111-1111-111111111111');
    raise exception 'FAIL: self conversation was allowed';
  exception when others then null;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Alice: messages
-- ---------------------------------------------------------------------------
do $$
declare
  conversation uuid;
  message uuid;
  affected integer;
begin
  select id into conversation from public.conversations
   where direct_key = '11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222';

  -- Cannot send as somebody else.
  begin
    insert into public.messages (conversation_id, sender_id, content, created_at)
    values (conversation, '22222222-2222-2222-2222-222222222222', 'forged', now());
    raise exception 'FAIL: alice sent a message as bob';
  exception when insufficient_privilege then null;
  end;

  insert into public.messages (conversation_id, sender_id, content)
  values (conversation, '11111111-1111-1111-1111-111111111111', 'hello bob')
  returning id into message;

  if not exists (
    select 1 from public.messages where id = message and content = 'hello bob'
  ) then
    raise exception 'FAIL: alice could not send a message';
  end if;

  -- Trigger bumped the conversation activity timestamp.
  if not exists (
    select 1 from public.conversations
     where id = conversation and updated_at = now()
  ) then
    raise exception 'FAIL: conversation.updated_at was not bumped by the message trigger';
  end if;

  -- Cannot reassign a message to another conversation.
  begin
    update public.messages set conversation_id = gen_random_uuid() where id = message;
    raise exception 'FAIL: message conversation_id was updatable';
  exception when insufficient_privilege then null;
  end;

  -- Hard delete is not granted.
  begin
    delete from public.messages where id = message;
    raise exception 'FAIL: messages were hard-deletable';
  exception when insufficient_privilege then null;
  end;

  -- Empty content is rejected.
  begin
    insert into public.messages (conversation_id, sender_id, content)
    values (conversation, '11111111-1111-1111-1111-111111111111', '   ');
    raise exception 'FAIL: empty message content was accepted';
  exception when check_violation then null;
  end;

  -- Message type is text-only for now.
  begin
    insert into public.messages (conversation_id, sender_id, content, message_type)
    values (conversation, '11111111-1111-1111-1111-111111111111', 'img', 'image');
    raise exception 'FAIL: non-text message type was accepted';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Bob: read access, receipts, edit/delete restrictions
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated","email":"rls-bob@example.test"}';

do $$
declare
  conversation uuid;
  alice_message uuid;
  bob_message uuid;
  affected integer;
  unread integer;
begin
  select id into conversation from public.conversations
   where direct_key = '11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222';

  if conversation is null then
    raise exception 'FAIL: bob cannot see the direct conversation';
  end if;

  select id into alice_message from public.messages where content = 'hello bob';
  if alice_message is null then
    raise exception 'FAIL: bob cannot read alice''s message';
  end if;

  -- Move bob's read mark into the past so alice's message counts as unread.
  update public.conversation_participants
     set last_read_at = now() - interval '5 minutes'
   where conversation_id = conversation
     and user_id = '22222222-2222-2222-2222-222222222222';

  -- Unread count for bob should be 1 (alice's message is newer than his read mark).
  select unread_count into unread from public.conversation_summaries
   where conversation_id = conversation;
  if unread is null or unread <> 1 then
    raise exception 'FAIL: expected unread_count 1 for bob, got %', unread;
  end if;

  -- Bob replies.
  insert into public.messages (conversation_id, sender_id, content)
  values (conversation, '22222222-2222-2222-2222-222222222222', 'hi alice')
  returning id into bob_message;

  -- Cannot edit or delete someone else's message.
  update public.messages set content = 'edited by bob' where id = alice_message;
  get diagnostics affected = row_count;
  if affected <> 0 then
    raise exception 'FAIL: bob edited alice''s message';
  end if;

  update public.messages set content = null, deleted_at = now() where id = alice_message;
  get diagnostics affected = row_count;
  if affected <> 0 then
    raise exception 'FAIL: bob deleted alice''s message';
  end if;

  -- Can edit and soft-delete his own message.
  update public.messages
     set content = 'hi alice!', edited_at = now(), updated_at = now()
   where id = bob_message;
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'FAIL: bob could not edit his own message';
  end if;

  update public.messages
     set content = null, deleted_at = now(), updated_at = now()
   where id = bob_message;
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'FAIL: bob could not soft-delete his own message';
  end if;

  if not exists (
    select 1 from public.messages where id = bob_message and deleted_at is not null
  ) then
    raise exception 'FAIL: soft delete did not persist';
  end if;

  -- A deleted message can no longer be edited.
  update public.messages set content = 'resurrected' where id = bob_message;
  get diagnostics affected = row_count;
  if affected <> 0 then
    raise exception 'FAIL: deleted message was editable again';
  end if;

  -- Read receipts: the RPC stamps the server clock on his own row only.
  if public.mark_conversation_read(conversation) is null then
    raise exception 'FAIL: bob could not mark his conversation read';
  end if;

  select unread_count into unread from public.conversation_summaries
   where conversation_id = conversation;
  if unread is null or unread <> 0 then
    raise exception 'FAIL: expected unread_count 0 for bob after marking read, got %', unread;
  end if;

  -- The column grant still exists for direct writes, but never on someone else's row.
  update public.conversation_participants
     set last_read_at = now() - interval '1 day'
   where conversation_id = conversation
     and user_id = '11111111-1111-1111-1111-111111111111';
  get diagnostics affected = row_count;
  if affected <> 0 then
    raise exception 'FAIL: bob changed alice''s read receipt';
  end if;

  -- Participants of the conversation are visible, including profiles.
  if (select count(*) from public.conversation_participants where conversation_id = conversation) <> 2 then
    raise exception 'FAIL: bob sees the wrong number of participants';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Carol: outsider isolation
-- ---------------------------------------------------------------------------
reset role;

select set_config(
  'rls_test.conversation',
  (select id::text from public.conversations
    where direct_key = '11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222'),
  true
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated","email":"rls-carol@example.test"}';

do $$
declare
  conversation uuid := current_setting('rls_test.conversation')::uuid;
  affected integer;
begin
  if exists (select 1 from public.conversations where id = conversation) then
    raise exception 'FAIL: carol can read a conversation she is not in';
  end if;

  if exists (select 1 from public.messages) then
    raise exception 'FAIL: carol can read messages of a conversation she is not in';
  end if;

  if exists (select 1 from public.conversation_summaries) then
    raise exception 'FAIL: carol has conversation summaries';
  end if;

  if public.is_conversation_participant('4a8c5a8a-0000-0000-0000-000000000000') then
    raise exception 'FAIL: membership helper returned true for a stranger';
  end if;

  -- She can start her own conversation with bob, but cannot inject into theirs.
  perform public.create_direct_conversation('22222222-2222-2222-2222-222222222222');

  begin
    insert into public.messages (conversation_id, sender_id, content)
    values (conversation, '33333333-3333-3333-3333-333333333333', 'intruder');
    raise exception 'FAIL: carol sent a message into alice/bob''s conversation';
  exception when insufficient_privilege then null;
  end;

  -- Nobody can read attachments she cannot see.
  if exists (select 1 from public.message_attachments) then
    raise exception 'FAIL: carol read attachments';
  end if;

  begin
    insert into public.message_attachments (message_id, storage_path, mime_type, size_bytes)
    values (gen_random_uuid(), 'x/y.png', 'image/png', 10);
    raise exception 'FAIL: attachments were writable';
  exception when insufficient_privilege then null;
  end;

  update public.conversation_participants
     set last_read_at = now()
   where conversation_id = '4a8c5a8a-0000-0000-0000-000000000000';
  get diagnostics affected = row_count;
  if affected <> 0 then
    raise exception 'FAIL: carol updated a stranger conversation';
  end if;

  -- The read RPC is scoped to the caller's own participant row.
  if public.mark_conversation_read(conversation) is not null then
    raise exception 'FAIL: carol marked a conversation she is not in as read';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Storage policies: insert/update checks.
-- Delete is covered by the live Storage API suite (scripts/verify-backend.mjs):
-- Supabase guards direct DELETE on storage tables with a trigger.
-- ---------------------------------------------------------------------------
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated","email":"rls-alice@example.test"}';

do $$
declare
  affected integer;
begin
  insert into storage.objects (bucket_id, name)
  values ('avatars', '11111111-1111-1111-1111-111111111111/avatar-test.webp');

  begin
    insert into storage.objects (bucket_id, name)
    values ('avatars', '22222222-2222-2222-2222-222222222222/avatar-evil.webp');
    raise exception 'FAIL: alice uploaded into bob''s avatar folder';
  exception when others then null;
  end;

  begin
    insert into storage.objects (bucket_id, name)
    values ('avatars', '11111111-1111-1111-1111-111111111111/avatar-test.exe');
    raise exception 'FAIL: non-image avatar extension was accepted';
  exception when others then null;
  end;

  begin
    insert into storage.objects (bucket_id, name)
    values ('other-bucket', '11111111-1111-1111-1111-111111111111/avatar-test.webp');
    raise exception 'FAIL: upload to a different bucket was accepted';
  exception when others then null;
  end;

  update storage.objects
     set name = '22222222-2222-2222-2222-222222222222/avatar-hijack.webp'
   where bucket_id = 'avatars'
     and name = '11111111-1111-1111-1111-111111111111/avatar-test.webp';
  get diagnostics affected = row_count;
  if affected <> 0 then
    raise exception 'FAIL: alice moved her avatar into bob''s folder';
  end if;
end $$;

reset role;

do $$
begin
  if not exists (
    select 1 from storage.objects
     where bucket_id = 'avatars'
       and name = '11111111-1111-1111-1111-111111111111/avatar-test.webp'
  ) then
    raise exception 'FAIL: alice''s own avatar row was not created';
  end if;

  if exists (
    select 1 from storage.objects
    where name like '%avatar-evil.webp'
       or name like '%avatar-hijack.webp'
       or name like '%avatar-test.exe'
  ) then
    raise exception 'FAIL: a forbidden avatar object was created';
  end if;
end $$;

select 'ALL RLS TESTS PASSED' as result;

rollback;
