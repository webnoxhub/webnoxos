-- PART 24: cards attached to a planner entry. Safe to run twice.
-- A planner entry (an event or a dated task) can carry any number of ToDo cards, so a meeting can hold
-- the work that belongs to it. A card can be attached to more than one entry.

create table if not exists public.todo_planner_cards (
  workspace_id uuid   not null references public.workspaces(id) on delete cascade,
  planner_id   bigint not null references public.todo_planner(id) on delete cascade,
  card_id      bigint not null references public.todo_cards(id) on delete cascade,
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  primary key (planner_id, card_id)
);
create index if not exists todo_planner_cards_card_idx on public.todo_planner_cards (card_id);

-- the workspace always comes from the planner entry, and the card has to live in the same one
create or replace function public.todo_planner_card_fill() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ws uuid; v_card uuid;
begin
  select workspace_id into v_ws from public.todo_planner where id = new.planner_id;
  if v_ws is null then raise exception 'Planner entry not found'; end if;
  select workspace_id into v_card from public.todo_cards where id = new.card_id;
  if v_card is distinct from v_ws then raise exception 'That card belongs to another workspace'; end if;
  new.workspace_id := v_ws;
  return new;
end $$;
drop trigger if exists aa_planner_card_fill on public.todo_planner_cards;
create trigger aa_planner_card_fill before insert on public.todo_planner_cards
  for each row execute function public.todo_planner_card_fill();

alter table public.todo_planner_cards enable row level security;
drop policy if exists todo_planner_cards_read on public.todo_planner_cards;
create policy todo_planner_cards_read on public.todo_planner_cards for select to authenticated
  using ((public.todo_member() and workspace_id = public.current_workspace()) or public.master_can_read(workspace_id));
drop policy if exists todo_planner_cards_insert on public.todo_planner_cards;
create policy todo_planner_cards_insert on public.todo_planner_cards for insert to authenticated
  with check (public.todo_member() and workspace_id = public.current_workspace());
drop policy if exists todo_planner_cards_delete on public.todo_planner_cards;
create policy todo_planner_cards_delete on public.todo_planner_cards for delete to authenticated
  using (public.todo_member() and workspace_id = public.current_workspace());

revoke all on public.todo_planner_cards from anon, authenticated;
grant select, insert, delete on public.todo_planner_cards to authenticated;   -- nothing here is ever edited
