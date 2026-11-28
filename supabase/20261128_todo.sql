-- ============================================================================
-- PART 19 — ToDo (boards, lists, cards, checklists, comments, files) and the shared Planner
-- Safe to run more than once. Every active member of a workspace works in the same ToDo space.
-- ============================================================================

-- 19.1 Who may use it ---------------------------------------------------------------------------
create or replace function public.todo_member() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select status = 'active' and workspace_id is not null and not is_master
                   from public.profiles where id = auth.uid()), false)
$$;
revoke all on function public.todo_member() from public, anon;
grant execute on function public.todo_member() to authenticated;

-- 19.2 Tables -----------------------------------------------------------------------------------
create table if not exists public.todo_boards (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name         text not null check (length(btrim(name)) between 1 and 120),
  description  text,
  color        text not null default 'blue',
  archived     boolean not null default false,
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists todo_boards_ws_idx on public.todo_boards (workspace_id);

create table if not exists public.todo_lists (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  board_id     bigint not null references public.todo_boards(id) on delete cascade,
  name         text not null check (length(btrim(name)) between 1 and 120),
  pos          double precision not null default 0,
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now()
);
create index if not exists todo_lists_board_idx on public.todo_lists (board_id, pos);

create table if not exists public.todo_cards (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  board_id     bigint not null references public.todo_boards(id) on delete cascade,
  list_id      bigint not null references public.todo_lists(id) on delete cascade,
  title        text not null check (length(btrim(title)) between 1 and 300),
  description  text,
  priority     text not null default 'none' check (priority in ('none', 'low', 'medium', 'high', 'urgent')),
  labels       text[] not null default '{}',
  start_date   date,
  due_date     date,
  pos          double precision not null default 0,
  done         boolean not null default false,
  done_at      timestamptz,
  archived     boolean not null default false,
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists todo_cards_list_idx on public.todo_cards (list_id, pos);
create index if not exists todo_cards_board_idx on public.todo_cards (board_id);
create index if not exists todo_cards_due_idx on public.todo_cards (workspace_id, due_date) where due_date is not null;

create table if not exists public.todo_card_members (
  card_id      bigint not null references public.todo_cards(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  assigned_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  primary key (card_id, user_id)
);
create index if not exists todo_card_members_user_idx on public.todo_card_members (user_id);

create table if not exists public.todo_checklists (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  card_id      bigint not null references public.todo_cards(id) on delete cascade,
  title        text not null default 'Checklist' check (length(btrim(title)) between 1 and 120),
  pos          double precision not null default 0,
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now()
);
create index if not exists todo_checklists_card_idx on public.todo_checklists (card_id, pos);

create table if not exists public.todo_check_items (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  checklist_id bigint not null references public.todo_checklists(id) on delete cascade,
  card_id      bigint not null references public.todo_cards(id) on delete cascade,
  text         text not null check (length(btrim(text)) between 1 and 500),
  done         boolean not null default false,
  done_by      uuid references public.profiles(id) on delete set null,
  done_at      timestamptz,
  pos          double precision not null default 0,
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now()
);
create index if not exists todo_check_items_list_idx on public.todo_check_items (checklist_id, pos);
create index if not exists todo_check_items_card_idx on public.todo_check_items (card_id);

create table if not exists public.todo_comments (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  card_id      bigint not null references public.todo_cards(id) on delete cascade,
  body         text not null check (length(btrim(body)) between 1 and 4000),
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  edited_at    timestamptz
);
create index if not exists todo_comments_card_idx on public.todo_comments (card_id, created_at);

create table if not exists public.todo_files (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  card_id      bigint not null references public.todo_cards(id) on delete cascade,
  name         text not null,
  storage_path text not null unique,
  size_bytes   bigint,
  mime         text,
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now()
);
create index if not exists todo_files_card_idx on public.todo_files (card_id);

-- The shared Planner: events and quick tasks on a calendar, visible to the whole team.
create table if not exists public.todo_planner (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind         text not null default 'event' check (kind in ('event', 'task')),
  title        text not null check (length(btrim(title)) between 1 and 300),
  notes        text,
  plan_date    date not null,
  end_date     date,
  all_day      boolean not null default true,
  start_time   time,
  end_time     time,
  color        text not null default 'blue',
  members      uuid[] not null default '{}',
  done         boolean not null default false,
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint planner_dates_ok check (end_date is null or end_date >= plan_date)
);
create index if not exists todo_planner_ws_date_idx on public.todo_planner (workspace_id, plan_date);

-- 19.3 Triggers: workspace and board always come from the parent row, never from the client -------
create or replace function public.todo_fill_ws() returns trigger
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if tg_argv[0] = '' then
    v := public.current_workspace();
  else
    execute format('select workspace_id from public.%I where id = $1', tg_argv[0])
      into v using (to_jsonb(new) ->> tg_argv[1])::bigint;
  end if;
  if v is null then raise exception 'Parent record not found'; end if;
  new.workspace_id := v;
  return new;
end $$;

drop trigger if exists aa_ws_fill on public.todo_boards;
create trigger aa_ws_fill before insert on public.todo_boards
  for each row execute function public.todo_fill_ws('', '');
drop trigger if exists aa_ws_fill on public.todo_planner;
create trigger aa_ws_fill before insert on public.todo_planner
  for each row execute function public.todo_fill_ws('', '');
drop trigger if exists aa_ws_fill on public.todo_lists;
create trigger aa_ws_fill before insert on public.todo_lists
  for each row execute function public.todo_fill_ws('todo_boards', 'board_id');
drop trigger if exists aa_ws_fill on public.todo_card_members;
create trigger aa_ws_fill before insert on public.todo_card_members
  for each row execute function public.todo_fill_ws('todo_cards', 'card_id');
drop trigger if exists aa_ws_fill on public.todo_checklists;
create trigger aa_ws_fill before insert on public.todo_checklists
  for each row execute function public.todo_fill_ws('todo_cards', 'card_id');
drop trigger if exists aa_ws_fill on public.todo_comments;
create trigger aa_ws_fill before insert on public.todo_comments
  for each row execute function public.todo_fill_ws('todo_cards', 'card_id');
drop trigger if exists aa_ws_fill on public.todo_files;
create trigger aa_ws_fill before insert on public.todo_files
  for each row execute function public.todo_fill_ws('todo_cards', 'card_id');

-- A card takes its board and workspace from its list (also when it is moved to another list).
create or replace function public.todo_card_fill() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_board bigint; v_ws uuid;
begin
  select board_id, workspace_id into v_board, v_ws from public.todo_lists where id = new.list_id;
  if v_board is null then raise exception 'List not found'; end if;
  new.board_id := v_board;
  new.workspace_id := v_ws;
  if tg_op = 'UPDATE' and new.board_id <> old.board_id then
    raise exception 'A card cannot move to another board';
  end if;
  return new;
end $$;
drop trigger if exists aa_card_fill on public.todo_cards;
create trigger aa_card_fill before insert or update of list_id on public.todo_cards
  for each row execute function public.todo_card_fill();

-- A checklist item takes its card and workspace from its checklist.
create or replace function public.todo_item_fill() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_card bigint; v_ws uuid;
begin
  select card_id, workspace_id into v_card, v_ws from public.todo_checklists where id = new.checklist_id;
  if v_card is null then raise exception 'Checklist not found'; end if;
  new.card_id := v_card;
  new.workspace_id := v_ws;
  return new;
end $$;
drop trigger if exists aa_item_fill on public.todo_check_items;
create trigger aa_item_fill before insert on public.todo_check_items
  for each row execute function public.todo_item_fill();

-- Ticking things off records who and when.
create or replace function public.todo_done_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.done is distinct from old.done then
    new.done_at := case when new.done then now() else null end;
    if tg_table_name = 'todo_check_items' then new.done_by := case when new.done then auth.uid() else null end; end if;
  end if;
  return new;
end $$;
drop trigger if exists todo_done_stamp on public.todo_cards;
create trigger todo_done_stamp before update on public.todo_cards
  for each row execute function public.todo_done_stamp();
drop trigger if exists todo_done_stamp on public.todo_check_items;
create trigger todo_done_stamp before update on public.todo_check_items
  for each row execute function public.todo_done_stamp();

drop trigger if exists todo_touch on public.todo_boards;
create trigger todo_touch before update on public.todo_boards for each row execute function public.set_updated_at();
drop trigger if exists todo_touch on public.todo_cards;
create trigger todo_touch before update on public.todo_cards for each row execute function public.set_updated_at();
drop trigger if exists todo_touch on public.todo_planner;
create trigger todo_touch before update on public.todo_planner for each row execute function public.set_updated_at();

-- A person can only be assigned if they belong to the same workspace.
create or replace function public.todo_member_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles p where p.id = new.user_id and p.workspace_id = new.workspace_id and p.status = 'active') then
    raise exception 'That person is not an active member of this workspace';
  end if;
  return new;
end $$;
drop trigger if exists todo_member_guard on public.todo_card_members;
create trigger todo_member_guard before insert on public.todo_card_members
  for each row execute function public.todo_member_guard();

-- 19.4 Notifications ----------------------------------------------------------------------------
create or replace function public.todo_who(p_id uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), ''), name, 'Someone')
  from public.profiles where id = p_id
$$;
revoke all on function public.todo_who(uuid) from public, anon, authenticated;

create or replace function public.todo_notify_assign() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_title text;
begin
  if new.user_id is distinct from auth.uid() then
    select title into v_title from public.todo_cards where id = new.card_id;
    insert into public.notifications (workspace_id, user_id, text)
    values (new.workspace_id, new.user_id, public.todo_who(auth.uid()) || ' assigned you to "' || left(coalesce(v_title, 'a card'), 80) || '" in ToDo');
  end if;
  return new;
end $$;
drop trigger if exists todo_notify_assign on public.todo_card_members;
create trigger todo_notify_assign after insert on public.todo_card_members
  for each row execute function public.todo_notify_assign();

create or replace function public.todo_notify_planner() returns trigger
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  foreach u in array coalesce(new.members, '{}') loop
    if u is distinct from auth.uid() and (tg_op = 'INSERT' or not (u = any (coalesce(old.members, '{}')))) then
      insert into public.notifications (workspace_id, user_id, text)
      select new.workspace_id, p.id, public.todo_who(auth.uid()) || ' added you to "' || left(new.title, 80) || '" on ' || to_char(new.plan_date, 'DD Mon YYYY') || ' in the Planner'
      from public.profiles p where p.id = u and p.workspace_id = new.workspace_id and p.status = 'active';
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists todo_notify_planner on public.todo_planner;
create trigger todo_notify_planner after insert or update of members on public.todo_planner
  for each row execute function public.todo_notify_planner();

-- 19.5 Row level security -----------------------------------------------------------------------
alter table public.todo_boards        enable row level security;
alter table public.todo_lists         enable row level security;
alter table public.todo_cards         enable row level security;
alter table public.todo_card_members  enable row level security;
alter table public.todo_checklists    enable row level security;
alter table public.todo_check_items   enable row level security;
alter table public.todo_comments      enable row level security;
alter table public.todo_files         enable row level security;
alter table public.todo_planner       enable row level security;

do $$
declare t text;
begin
  -- everyone in the workspace reads, adds and edits; the Master reads only while full access is on
  foreach t in array array['todo_boards', 'todo_lists', 'todo_cards', 'todo_card_members', 'todo_checklists',
                           'todo_check_items', 'todo_comments', 'todo_files', 'todo_planner'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((public.todo_member() and workspace_id = public.current_workspace()) or public.master_can_read(workspace_id))', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.todo_member() and workspace_id = public.current_workspace())', t || '_insert', t);
  end loop;
  foreach t in array array['todo_boards', 'todo_lists', 'todo_cards', 'todo_checklists', 'todo_check_items', 'todo_planner'] loop
    execute format('drop policy if exists %I on public.%I', t || '_update', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.todo_member() and workspace_id = public.current_workspace()) with check (public.todo_member() and workspace_id = public.current_workspace())', t || '_update', t);
  end loop;
  -- unassigning, and removing checklists and their items: any member
  foreach t in array array['todo_card_members', 'todo_checklists', 'todo_check_items'] loop
    execute format('drop policy if exists %I on public.%I', t || '_delete', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.todo_member() and workspace_id = public.current_workspace())', t || '_delete', t);
  end loop;
  -- boards, lists, cards, comments, files, planner entries: the person who made them, or an Admin / Manager
  foreach t in array array['todo_boards', 'todo_lists', 'todo_cards', 'todo_comments', 'todo_files', 'todo_planner'] loop
    execute format('drop policy if exists %I on public.%I', t || '_delete', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.todo_member() and workspace_id = public.current_workspace() and (created_by = auth.uid() or public.is_manager()))', t || '_delete', t);
  end loop;
end $$;

-- a comment can be edited only by its author
drop policy if exists todo_comments_update on public.todo_comments;
create policy todo_comments_update on public.todo_comments for update to authenticated
  using (created_by = auth.uid() and workspace_id = public.current_workspace())
  with check (created_by = auth.uid() and workspace_id = public.current_workspace());

-- 19.6 Grants (workspace_id, board_id and created_by can never be changed by a client) ----------------
revoke all on public.todo_boards, public.todo_lists, public.todo_cards, public.todo_card_members, public.todo_checklists,
              public.todo_check_items, public.todo_comments, public.todo_files, public.todo_planner from anon, authenticated;
grant select, insert, delete on public.todo_boards, public.todo_lists, public.todo_cards, public.todo_card_members,
              public.todo_checklists, public.todo_check_items, public.todo_comments, public.todo_files, public.todo_planner to authenticated;
grant update (name, description, color, archived) on public.todo_boards to authenticated;
grant update (name, pos) on public.todo_lists to authenticated;
grant update (list_id, title, description, priority, labels, start_date, due_date, pos, done, archived) on public.todo_cards to authenticated;
grant update (title, pos) on public.todo_checklists to authenticated;
grant update (text, done, pos) on public.todo_check_items to authenticated;
grant update (body, edited_at) on public.todo_comments to authenticated;
grant update (kind, title, notes, plan_date, end_date, all_day, start_time, end_time, color, members, done) on public.todo_planner to authenticated;

-- 19.7 Files: one private bucket, <workspace>/<card>/<file> ----------------------------------------------
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('todo-files', 'todo-files', false, 20971520)
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;
    execute 'drop policy if exists "todo files read" on storage.objects';
    execute 'create policy "todo files read" on storage.objects for select to authenticated using (bucket_id = ''todo-files'' and public.todo_member() and (storage.foldername(name))[1] = public.current_workspace()::text)';
    execute 'drop policy if exists "todo files upload" on storage.objects';
    execute 'create policy "todo files upload" on storage.objects for insert to authenticated with check (bucket_id = ''todo-files'' and public.todo_member() and (storage.foldername(name))[1] = public.current_workspace()::text)';
    execute 'drop policy if exists "todo files delete" on storage.objects';
    execute 'create policy "todo files delete" on storage.objects for delete to authenticated using (bucket_id = ''todo-files'' and public.todo_member() and (storage.foldername(name))[1] = public.current_workspace()::text)';
  end if;
end $$;

-- 19.8 Live updates: the board and the planner refresh for everyone when something changes -------------
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['todo_cards', 'todo_lists', 'todo_card_members', 'todo_checklists', 'todo_check_items', 'todo_comments', 'todo_files', 'todo_planner'] loop
      begin
        execute format('alter publication supabase_realtime add table public.%I', t);
      exception when duplicate_object then null;
      end;
    end loop;
  end if;
end $$;
