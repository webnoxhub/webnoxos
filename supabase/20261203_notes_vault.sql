-- PART 23: Notepad and Credentials, both on the ToDo page. Safe to run twice.
--
-- Notes are plain text. A note is private to the person who wrote it until they share it with the team.
--
-- Credentials are sealed in the browser before they ever leave it: the password and the private notes are
-- encrypted with a key worked out from a passphrase that is never sent anywhere. The database only ever holds
-- the sealed text, so nobody with database access, this app's servers included, can read a stored password.
-- Losing the passphrase means losing the contents; there is no way back in from this side.

-- ---------- Notepad ----------
create table if not exists public.notes (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id),
  user_id      uuid not null references public.profiles(id) on delete cascade,
  title        text not null default '',
  body         text not null default '',
  shared       boolean not null default false,   -- true: everyone in the workspace can read it
  pinned       boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists notes_mine_idx on public.notes (user_id, updated_at desc);
create index if not exists notes_shared_idx on public.notes (workspace_id, updated_at desc) where shared;
alter table public.notes enable row level security;

drop policy if exists notes_read on public.notes;
create policy notes_read on public.notes for select to authenticated
  using (user_id = auth.uid() or (shared and workspace_id = public.current_workspace()));
drop policy if exists notes_write on public.notes;
create policy notes_write on public.notes for insert to authenticated
  with check (user_id = auth.uid() and workspace_id = public.current_workspace());
drop policy if exists notes_edit on public.notes;
create policy notes_edit on public.notes for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists notes_remove on public.notes;
create policy notes_remove on public.notes for delete to authenticated
  using (user_id = auth.uid());

drop trigger if exists notes_touch on public.notes;
create trigger notes_touch before update on public.notes
  for each row execute function public.set_updated_at();

-- ---------- Credentials ----------
-- One passphrase per workspace. `verifier` is a known phrase sealed with the key, so the app can tell a
-- wrong passphrase from a right one without ever learning the passphrase itself.
create table if not exists public.vault_meta (
  workspace_id uuid primary key references public.workspaces(id),
  salt         text not null,
  verifier     text not null,
  iterations   int  not null default 250000,
  created_by   uuid references public.profiles(id),
  created_at   timestamptz not null default now()
);
alter table public.vault_meta enable row level security;
drop policy if exists vault_meta_read on public.vault_meta;
create policy vault_meta_read on public.vault_meta for select to authenticated
  using (workspace_id = public.current_workspace());
drop policy if exists vault_meta_write on public.vault_meta;
create policy vault_meta_write on public.vault_meta for insert to authenticated
  with check (workspace_id = public.current_workspace() and public.is_manager());

create table if not exists public.vault_items (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id),
  title        text not null,
  username     text not null default '',
  url          text not null default '',
  sealed       text not null,                  -- the password and private notes, encrypted in the browser
  everyone     boolean not null default false, -- false: only Admins and Managers can read it
  created_by   uuid not null references public.profiles(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists vault_items_ws_idx on public.vault_items (workspace_id, title);
alter table public.vault_items enable row level security;

drop policy if exists vault_items_read on public.vault_items;
create policy vault_items_read on public.vault_items for select to authenticated
  using (workspace_id = public.current_workspace() and (everyone or public.is_manager() or created_by = auth.uid()));
drop policy if exists vault_items_write on public.vault_items;
create policy vault_items_write on public.vault_items for insert to authenticated
  with check (workspace_id = public.current_workspace() and created_by = auth.uid()
              and (public.is_manager() or exists (select 1 from vault_meta m where m.workspace_id = workspace_id)));
drop policy if exists vault_items_edit on public.vault_items;
create policy vault_items_edit on public.vault_items for update to authenticated
  using (workspace_id = public.current_workspace() and (public.is_manager() or created_by = auth.uid()))
  with check (workspace_id = public.current_workspace());
drop policy if exists vault_items_remove on public.vault_items;
create policy vault_items_remove on public.vault_items for delete to authenticated
  using (workspace_id = public.current_workspace() and (public.is_manager() or created_by = auth.uid()));

drop trigger if exists vault_items_touch on public.vault_items;
create trigger vault_items_touch before update on public.vault_items
  for each row execute function public.set_updated_at();
