-- 0004: server-authoritative read receipts.
--
-- last_read_at was previously written from the client clock. Clock skew between
-- the browser and Postgres can leave already-seen messages counted as unread.
-- This RPC stamps the mark with the database clock instead. It is SECURITY
-- INVOKER, so RLS and the column-level UPDATE grant still apply: a caller can
-- only ever touch their own participant row.

create or replace function public.mark_conversation_read(p_conversation_id uuid)
returns timestamptz
language sql
security invoker
set search_path = ''
as $$
  update public.conversation_participants
     set last_read_at = now()
   where conversation_id = p_conversation_id
     and user_id = (select auth.uid())
  returning last_read_at;
$$;

comment on function public.mark_conversation_read(uuid) is
  'Marks the caller''s participant row as read using the database clock. Returns the new last_read_at, or null if the caller is not a participant.';

revoke execute on function public.mark_conversation_read(uuid) from public;
revoke execute on function public.mark_conversation_read(uuid) from anon;
grant execute on function public.mark_conversation_read(uuid) to authenticated;
