-- PART 27: what the assistant should know about this business. Safe to run twice.
-- Plain words the Admin writes once: how we work, what to call things, what to always check. They go with
-- every question the assistant is asked, so it answers the way this business works.
alter table public.app_settings add column if not exists ai_notes text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'app_settings_ai_notes_chk') then
    alter table public.app_settings add constraint app_settings_ai_notes_chk check (length(ai_notes) <= 4000);
  end if;
end $$;
