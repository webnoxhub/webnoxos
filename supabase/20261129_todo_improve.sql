-- ============================================================================
-- PART 19b — Planner: events that repeat (every day / week / month / year)
-- Safe to run more than once. Run this after 20261128_todo.sql.
-- ============================================================================
alter table public.todo_planner add column if not exists repeat text not null default 'none';
alter table public.todo_planner add column if not exists repeat_until date;

do $$ begin
  alter table public.todo_planner add constraint planner_repeat_values check (repeat in ('none', 'daily', 'weekly', 'monthly', 'yearly'));
exception when duplicate_object then null; end $$;
do $$ begin
  -- only events repeat; a repeating event may end on a date, never before it starts
  alter table public.todo_planner add constraint planner_repeat_ok check (repeat = 'none' or kind = 'event');
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.todo_planner add constraint planner_repeat_until_ok check (repeat_until is null or repeat_until >= plan_date);
exception when duplicate_object then null; end $$;

create index if not exists todo_planner_repeat_idx on public.todo_planner (workspace_id) where repeat <> 'none';
grant update (repeat, repeat_until) on public.todo_planner to authenticated;
