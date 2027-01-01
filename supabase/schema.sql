-- رِفـاق: migration for the existing project (the five base tables already exist)
-- Run this once in Supabase SQL Editor.

alter table public.profiles
  add column if not exists is_active boolean not null default true;

create unique index if not exists profiles_username_lower_unique
  on public.profiles (lower(username)) where username is not null;

create index if not exists tasks_assigned_to_idx on public.tasks(assigned_to);
create index if not exists tasks_due_at_idx on public.tasks(due_at);
create index if not exists messages_recipient_created_idx on public.messages(recipient_id, created_at desc);
create index if not exists points_member_created_idx on public.point_transactions(member_id, created_at desc);

-- Keep the existing manager account active.
update public.profiles set is_active = true where role = 'admin';

-- Members may see only their own profile; admins can see all profiles.
-- Existing policies from the initial setup are retained. These policies add
-- self-read access for active users and do not grant clients elevated writes.
drop policy if exists "Active users can read own profile" on public.profiles;
create policy "Active users can read own profile"
on public.profiles for select to authenticated
using (id = (select auth.uid()) and is_active = true);

-- Members can read their own permissions; admins retain full management.
-- The initial schema already defines this policy; this statement is safe to rerun.

-- Realtime publication (safe if the tables are already published).
do $$ begin
  alter publication supabase_realtime add table public.tasks;
exception when duplicate_object then null; when others then
  if sqlerrm not ilike '%already member%' then raise; end if;
end $$;

do $$ begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null; when others then
  if sqlerrm not ilike '%already member%' then raise; end if;
end $$;

-- Ensure the task completion RPC is executable only by signed-in users.
revoke all on function public.complete_task(uuid) from public;
grant execute on function public.complete_task(uuid) to authenticated;
