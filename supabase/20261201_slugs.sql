-- PART 21: workspace slugs are web addresses (webnoxos.vercel.app/<slug>), so a few names are reserved
-- for the site's own pages. Only a NEW or CHANGED slug is checked; existing workspaces are not touched.
-- Keep the list in step with lib/slug-rules.js.
create or replace function public.slug_normalise() returns trigger
language plpgsql as $$
begin
  new.slug := regexp_replace(lower(btrim(new.slug)), '\s+', '-', 'g');
  new.slug := regexp_replace(new.slug, '[^a-z0-9-]', '', 'g');
  new.slug := btrim(regexp_replace(new.slug, '-{2,}', '-', 'g'), '-');
  if new.slug = '' then raise exception 'Workspace slug cannot be empty'; end if;
  if (tg_op = 'INSERT' or new.slug is distinct from old.slug) and new.slug = any (array[
    'login','logout','signin','sign-in','signup','sign-up','register','join','app','api','css','js','img','assets','static',
    'master','master-login','master-signin','admin','administrator','root','www','mail','email',
    'set-password','reset-password','forgot-password','password','lead-form','form','forms','index','home','about',
    'contact','help','support','docs','pricing','terms','privacy','status','billing','settings','dashboard','team',
    'favicon','logo','robots','sitemap','apple-touch-icon','manifest','workspace','workspaces','new','null','undefined'
  ]) then
    raise exception 'That slug is reserved for the site. Choose another one.';
  end if;
  new.short_code := upper(btrim(new.short_code));
  return new;
end $$;
