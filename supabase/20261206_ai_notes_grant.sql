-- PART 28: let an Admin actually save the assistant's notes. Safe to run twice.
-- PART 27 added the ai_notes column, but writes to app_settings are granted one column at a time, and the
-- new column was never named in a grant. So every Save came back as "You don't have permission to do that",
-- even for an Admin. This grants that one column. Who may write is still decided by the row policy
-- settings_admin_update, which is an Admin of this workspace and nobody else.
grant update (ai_notes) on public.app_settings to authenticated;
