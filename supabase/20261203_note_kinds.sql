-- PART 25: a note can now be written with formatting, or drawn. Safe to run twice.
--   text  older notes, plain writing
--   rich  `body` holds formatted text (HTML the browser cleans before it is ever shown)
--   draw  `body` holds the strokes of a drawing, as JSON
alter table public.notes add column if not exists kind text not null default 'text';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'notes_kind_chk') then
    alter table public.notes add constraint notes_kind_chk check (kind in ('text', 'rich', 'draw'));
  end if;
end $$;
