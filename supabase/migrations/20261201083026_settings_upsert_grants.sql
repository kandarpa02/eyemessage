-- 0006: allow a settings owner to insert a complete preference row.
--
-- The settings form normally updates existing preferences and only inserts when
-- the signup trigger never created the row (a self-heal path). authenticated
-- previously had INSERT on user_id only, so that insert was rejected. The
-- existing INSERT policy still restricts the row to auth.uid(), so these column
-- grants cannot create settings for another user. UPDATE already covers the
-- preference columns and deliberately excludes user_id/created_at.

grant insert (
  user_id,
  theme,
  notifications_enabled,
  notification_sound,
  show_online_presence,
  read_receipts_enabled,
  updated_at
) on public.user_settings to authenticated;
