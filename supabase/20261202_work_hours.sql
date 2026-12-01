-- PART 22: daily work target. Safe to run twice.
-- "Worked" is the person's ACTIVE time in the app (activity_intervals, state 'active'), counted once even when
-- they are signed in on two devices. It stops at sign out and while idle. The day is the workspace's own
-- calendar day (app_settings.timezone). Admins are not held to the target; everyone else gets daily_target_minutes.

alter table public.app_settings add column if not exists daily_target_minutes int not null default 120;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'app_settings_daily_target_chk') then
    alter table public.app_settings add constraint app_settings_daily_target_chk check (daily_target_minutes between 0 and 1440);
  end if;
end $$;

-- the final result of every finished day, kept for good (the report and the export read from here and from live data)
create table if not exists public.work_day_results (
  workspace_id   uuid not null references public.workspaces(id),
  user_id        uuid not null references public.profiles(id) on delete cascade,
  day            date not null,
  worked_seconds int  not null,
  target_seconds int  not null,
  created_at     timestamptz not null default now(),
  primary key (user_id, day)
);
create index if not exists work_day_results_ws_idx on public.work_day_results (workspace_id, day desc);
alter table public.work_day_results enable row level security;
drop policy if exists work_day_results_read on public.work_day_results;
create policy work_day_results_read on public.work_day_results for select to authenticated
  using (user_id = auth.uid() or (workspace_id = public.current_workspace() and public.is_manager()));

-- how far each workspace's daily check has got
create table if not exists public.work_sweeps (
  workspace_id    uuid primary key references public.workspaces(id) on delete cascade,
  checked_through date not null
);
alter table public.work_sweeps enable row level security;   -- no policies: only the functions below touch it

-- Active seconds of one person between two moments, overlapping intervals counted once.
-- p_live: an interval that is still open runs to now(); otherwise to the session's last heartbeat (what the reports use).
create or replace function public.work_active_seconds(p_user uuid, p_start timestamptz, p_end timestamptz, p_live boolean default false)
returns int language plpgsql stable security definer set search_path = public as $$
declare v_now timestamptz := now(); v_secs numeric;
begin
  select coalesce(sum(extract(epoch from upper(r) - lower(r))), 0) into v_secs
    from (
      select unnest(range_agg(tstzrange(a, b))) as r
        from (
          select greatest(i.started_at, p_start) as a,
                 least(coalesce(i.ended_at, case when p_live then v_now else s.last_seen_at end), p_end) as b
            from activity_intervals i join user_sessions s on s.id = i.session_id
           where i.user_id = p_user and i.state = 'active'
             and i.started_at < p_end
        ) x
       where b > a
    ) y;
  return round(v_secs)::int;
end $$;
revoke all on function public.work_active_seconds(uuid, timestamptz, timestamptz, boolean) from public, anon, authenticated;

-- The small clock in the top bar.
create or replace function public.my_work_today() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := assert_active(); v_ws uuid := current_workspace(); v_tz text := app_tz();
  v_day date; v_ds timestamptz; v_de timestamptz; v_target int; v_type text; v_active boolean;
begin
  v_day := (now() at time zone v_tz)::date;
  v_ds := v_day::timestamp at time zone v_tz;
  v_de := (v_day + 1)::timestamp at time zone v_tz;
  select account_type into v_type from profiles where id = v_uid;
  select daily_target_minutes * 60 into v_target from app_settings where workspace_id = v_ws;
  v_active := exists (select 1 from activity_intervals i join user_sessions s on s.id = i.session_id
                       where i.user_id = v_uid and i.ended_at is null and i.state = 'active'
                         and s.ended_at is null and s.last_seen_at > now() - interval '3 minutes');
  return jsonb_build_object(
    'day', v_day,
    'seconds', work_active_seconds(v_uid, v_ds, v_de, true),
    'target', case when v_type = 'admin' then 0 else coalesce(v_target, 7200) end,
    'active', v_active,
    'day_end', v_de,
    'server_now', now());
end $$;
grant execute on function public.my_work_today() to authenticated;

-- Checks every finished day that has not been checked yet (at most the last 7), for the caller's workspace.
-- Each person who did less than the target gets an English notice to the workspace's Admins and Managers
-- (which also sends the email) and a line in the activity log. Safe to call as often as you like.
create or replace function public.work_sweep() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ws uuid := current_workspace(); v_tz text; v_target int; v_through date; v_yday date; v_day date;
  v_start timestamptz; v_end timestamptz; m record; v_secs int; v_label text; v_worked text; v_goal text;
begin
  if v_ws is null then return; end if;
  select timezone, daily_target_minutes * 60 into v_tz, v_target from app_settings where workspace_id = v_ws;
  if v_tz is null then return; end if;
  v_yday := (now() at time zone v_tz)::date - 1;
  select checked_through into v_through from work_sweeps where workspace_id = v_ws;
  if v_through is not null and v_through >= v_yday then return; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('work_sweep:' || v_ws::text, 0)) then return; end if;
  select checked_through into v_through from work_sweeps where workspace_id = v_ws;   -- again, now that we hold the lock
  if v_through is not null and v_through >= v_yday then return; end if;

  if v_target > 0 then
    for v_day in select g::date from generate_series(greatest(coalesce(v_through + 1, v_yday), v_yday - 6)::timestamp, v_yday::timestamp, interval '1 day') g loop
      v_start := v_day::timestamp at time zone v_tz;
      v_end := (v_day + 1)::timestamp at time zone v_tz;
      v_label := to_char(v_day, 'FMDD Mon YYYY');
      for m in select id, name from profiles
                where workspace_id = v_ws and status = 'active' and account_type <> 'admin' and created_at < v_start loop
        v_secs := work_active_seconds(m.id, v_start, v_end, false);
        insert into work_day_results (workspace_id, user_id, day, worked_seconds, target_seconds)
        values (v_ws, m.id, v_day, v_secs, v_target) on conflict (user_id, day) do nothing;
        if found and v_secs < v_target then
          v_worked := (v_secs / 3600) || 'h ' || ((v_secs % 3600) / 60) || 'm';
          v_goal := (v_target / 3600) || 'h' || case when v_target % 3600 >= 60 then ' ' || ((v_target % 3600) / 60) || 'm' else '' end;
          perform notify_ws_admins(v_ws, 'work_target',
            coalesce(m.name, 'A team member') || ' did not complete the daily work target',
            coalesce(m.name, 'A team member') || ' worked ' || v_worked || ' of the ' || v_goal || ' target on ' || v_label || '.',
            '#/tracking?member=' || m.id::text);
          perform log_event('work_target_missed', 'member', m.id::text,
            coalesce(m.name, 'A team member') || ' worked ' || v_worked || ' of the ' || v_goal || ' target on ' || v_label,
            jsonb_build_object('day', v_day, 'worked_seconds', v_secs, 'target_seconds', v_target), m.id, m.id);
        end if;
      end loop;
    end loop;
  end if;

  insert into work_sweeps (workspace_id, checked_through) values (v_ws, v_yday)
  on conflict (workspace_id) do update set checked_through = excluded.checked_through;
end $$;
grant execute on function public.work_sweep() to authenticated;
