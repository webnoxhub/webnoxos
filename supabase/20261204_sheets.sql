-- PART 26: Google Sheets linked into the workspace. Safe to run twice.
-- Nothing from the sheet itself is copied here: only its address, so the OS can open it. Who may see the
-- sheet is still decided by Google, by the account the person is signed in with.
create table if not exists public.sheets (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id),
  title        text not null,
  url          text not null,
  sheet_key    text not null,                 -- the long id in the link
  gid          text not null default '0',     -- which tab of the sheet
  note         text not null default '',
  added_by     uuid not null references public.profiles(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists sheets_ws_idx on public.sheets (workspace_id, title);
alter table public.sheets enable row level security;

drop policy if exists sheets_read on public.sheets;
create policy sheets_read on public.sheets for select to authenticated
  using (workspace_id = public.current_workspace());
drop policy if exists sheets_add on public.sheets;
create policy sheets_add on public.sheets for insert to authenticated
  with check (workspace_id = public.current_workspace() and added_by = auth.uid());
drop policy if exists sheets_edit on public.sheets;
create policy sheets_edit on public.sheets for update to authenticated
  using (workspace_id = public.current_workspace() and (public.is_manager() or added_by = auth.uid()))
  with check (workspace_id = public.current_workspace());
drop policy if exists sheets_remove on public.sheets;
create policy sheets_remove on public.sheets for delete to authenticated
  using (workspace_id = public.current_workspace() and (public.is_manager() or added_by = auth.uid()));

drop trigger if exists sheets_touch on public.sheets;
create trigger sheets_touch before update on public.sheets
  for each row execute function public.set_updated_at();
