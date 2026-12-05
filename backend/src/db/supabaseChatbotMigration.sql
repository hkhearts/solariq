-- =============================================================================
-- VIRYA TECH / SOLARIQ — SUPABASE CHATBOT SCHEMA & ROW LEVEL SECURITY (RLS)
-- Permanent storage for profiles, user sessions, conversations, and messages.
-- Users authenticate via Supabase Auth (auth.users); zero passwords in custom tables.
-- =============================================================================

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_profiles_email on public.profiles (email);

create table if not exists public.user_sessions (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  session_identifier text not null unique,
  created_at timestamptz not null default now(),
  last_active_at timestamptz not null default now(),
  expires_at timestamptz not null,
  status text not null default 'active' check (status in ('active', 'expired', 'revoked'))
);

create index if not exists idx_user_sessions_user_id on public.user_sessions (user_id, last_active_at desc);
create index if not exists idx_user_sessions_identifier on public.user_sessions (session_identifier);

create table if not exists public.conversations (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New Solar Analysis Chat',
  bound_project_id text,
  status text not null default 'active' check (status in ('active', 'archived', 'cleared')),
  context_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_conversations_user_updated on public.conversations (user_id, updated_at desc);

create table if not exists public.messages (
  id text primary key,
  conversation_id text not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  intent text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_conversation_created on public.messages (conversation_id, created_at asc);
create index if not exists idx_messages_user_id on public.messages (user_id, created_at desc);

-- =============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- Enforce strict per-user isolation: users can only access their own records.
-- =============================================================================

alter table public.profiles enable row level security;
alter table public.user_sessions enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

-- Profiles policies
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated
  with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- User sessions policies
drop policy if exists "sessions_select_own" on public.user_sessions;
create policy "sessions_select_own" on public.user_sessions
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "sessions_insert_own" on public.user_sessions;
create policy "sessions_insert_own" on public.user_sessions
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "sessions_update_own" on public.user_sessions;
create policy "sessions_update_own" on public.user_sessions
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "sessions_delete_own" on public.user_sessions;
create policy "sessions_delete_own" on public.user_sessions
  for delete to authenticated
  using (auth.uid() = user_id);

-- Conversations policies
drop policy if exists "conversations_select_own" on public.conversations;
create policy "conversations_select_own" on public.conversations
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "conversations_insert_own" on public.conversations;
create policy "conversations_insert_own" on public.conversations
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "conversations_update_own" on public.conversations;
create policy "conversations_update_own" on public.conversations
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "conversations_delete_own" on public.conversations;
create policy "conversations_delete_own" on public.conversations
  for delete to authenticated
  using (auth.uid() = user_id);

-- Messages policies
drop policy if exists "messages_select_own" on public.messages;
create policy "messages_select_own" on public.messages
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "messages_insert_own" on public.messages;
create policy "messages_insert_own" on public.messages
  for insert to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.conversations c
      where c.id = conversation_id and c.user_id = auth.uid()
    )
  );

drop policy if exists "messages_delete_own" on public.messages;
create policy "messages_delete_own" on public.messages
  for delete to authenticated
  using (auth.uid() = user_id);
