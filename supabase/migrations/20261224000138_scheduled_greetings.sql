-- Update 138: greeting emails scheduled for later (sent by the daily 08:00 job).
create table if not exists public.scheduled_greetings (
  id uuid primary key default gen_random_uuid(),
  send_on date not null,
  audience text not null default 'portal' check (audience in ('portal', 'all')),
  subject text not null,
  body text not null,
  theme text,
  from_email text,
  sender_name text,
  status text not null default 'pending' check (status in ('pending', 'sent', 'cancelled')),
  sent_count int not null default 0,
  failed_count int not null default 0,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
alter table public.scheduled_greetings enable row level security;
drop policy if exists scheduled_greetings_admin on public.scheduled_greetings;
create policy scheduled_greetings_admin on public.scheduled_greetings for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
grant select, insert, update on public.scheduled_greetings to authenticated;
notify pgrst, 'reload schema';
