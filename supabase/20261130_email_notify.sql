-- PART 20: email notifications.
-- Every in-app notification can also be emailed. The email is sent by /api/notify-email, which a
-- Supabase Database Webhook calls whenever a row is inserted into public.notifications.
-- Each person can switch it off for themselves on the Profile page.
alter table public.profiles add column if not exists email_notify boolean not null default true;
