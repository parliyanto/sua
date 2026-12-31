create table if not exists users (
  id text primary key,
  email text not null unique,
  name text not null,
  password_hash text not null,
  created_at timestamptz not null default now()
);
create table if not exists sessions (
  token_hash text primary key,
  user_id text not null references users(id) on delete cascade,
  expires_at timestamptz not null
);
create table if not exists meetings (
  code text primary key,
  host_id text not null references users(id) on delete cascade,
  title text not null,
  waiting_room boolean not null default true,
  locked boolean not null default false,
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create index if not exists meetings_host on meetings(host_id, created_at desc);
create table if not exists join_requests (
  id text primary key,
  meeting_code text not null references meetings(code) on delete cascade,
  name text not null,
  secret_hash text not null,
  status text not null check (status in ('waiting', 'admitted', 'denied', 'removed')),
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index if not exists join_requests_waiting on join_requests(meeting_code, status);
create table if not exists rate_limits (
  key text primary key,
  count integer not null,
  reset_at timestamptz not null
);
