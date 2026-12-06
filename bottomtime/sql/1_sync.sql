-- Bottom Time cloud sync. Run this once in the Supabase project's SQL editor. It is safe to run again.
--
-- Then run the one line at the bottom, with your own Google email, to say who may save dives here.
-- That line is deliberately not in this file: the repo is public, and the list of who may save lives only
-- in the database.
--
-- Nothing here is reachable through the table API. The tables sit in their own schema with no grants, and the
-- page talks to three small functions that check who is signed in, so a signed-in stranger can neither read nor
-- write anything, and the account you allow can only ever see its own rows.

create schema if not exists bottomtime;
revoke all on schema bottomtime from public;

-- Who may save. Compared case-insensitively with the email on the Google sign-in.
create table if not exists bottomtime.allowed_emails (
  email text primary key
);

-- One row per dive or gear item. `data` is the item exactly as the page keeps it. `u` is the page's own
-- last-edited time in milliseconds, so the newer edit wins when two devices disagree. `synced_at` is the
-- server's clock and is what a device asks "anything since?" against. Deleted items stay as `deleted` rows
-- so other devices hear about the deletion.
create table if not exists bottomtime.items (
  user_id   uuid        not null,
  kind      text        not null check (kind in ('dive', 'gear')),
  id        text        not null,
  data      jsonb,
  u         bigint      not null,
  deleted   boolean     not null default false,
  synced_at timestamptz not null default clock_timestamp(),
  primary key (user_id, kind, id)
);
create index if not exists items_user_synced on bottomtime.items (user_id, synced_at);

alter table bottomtime.allowed_emails enable row level security;
alter table bottomtime.items          enable row level security;
revoke all on bottomtime.allowed_emails from public, anon, authenticated;
revoke all on bottomtime.items          from public, anon, authenticated;

-- Is the signed-in account on the list? Every function below starts with this.
create or replace function bottomtime.is_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
     and exists (select 1 from bottomtime.allowed_emails a
                 where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;
revoke all on function bottomtime.is_allowed() from public, anon, authenticated;

-- Can this account save? The page asks once after sign-in so it can say so plainly.
create or replace function public.bottomtime_me() returns boolean
language sql stable security definer set search_path = '' as $$
  select bottomtime.is_allowed();
$$;

-- Everything changed since a point in time (null for everything).
create or replace function public.bottomtime_pull(p_since timestamptz default null)
returns table (kind text, id text, data jsonb, u bigint, deleted boolean, synced_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not bottomtime.is_allowed() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select i.kind, i.id, i.data, i.u, i.deleted, i.synced_at
    from bottomtime.items i
    where i.user_id = auth.uid() and (p_since is null or i.synced_at > p_since)
    order by i.synced_at;
end $$;

-- Save a batch: [{"kind":"dive","id":"…","u":1700000000000,"deleted":false,"data":{…}}, …].
-- An item only replaces what is stored if its `u` is newer. Returns how many were stored.
create or replace function public.bottomtime_push(p_items jsonb)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  if not bottomtime.is_allowed() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 200 then
    raise exception 'bad batch' using errcode = '22023';
  end if;
  with incoming as (
    select x.kind, x.id, x.data, x.u, coalesce(x.deleted, false) as deleted
    from jsonb_to_recordset(p_items) as x(kind text, id text, data jsonb, u bigint, deleted boolean)
    where x.kind in ('dive', 'gear') and x.id is not null and x.u is not null
  ), up as (
    insert into bottomtime.items as t (user_id, kind, id, data, u, deleted, synced_at)
    select auth.uid(), i.kind, i.id, case when i.deleted then null else i.data end, i.u, i.deleted, clock_timestamp()
    from incoming i
    on conflict (user_id, kind, id) do update
      set data = excluded.data, u = excluded.u, deleted = excluded.deleted, synced_at = excluded.synced_at
      where excluded.u > t.u
    returning 1
  )
  select count(*) into n from up;
  return n;
end $$;

revoke all on function public.bottomtime_me()                from public, anon;
revoke all on function public.bottomtime_pull(timestamptz)   from public, anon;
revoke all on function public.bottomtime_push(jsonb)         from public, anon;
grant execute on function public.bottomtime_me()              to authenticated;
grant execute on function public.bottomtime_pull(timestamptz) to authenticated;
grant execute on function public.bottomtime_push(jsonb)       to authenticated;

-- Last step, run on its own with your own Google address (this is the only place it is ever written down):
--
--   insert into bottomtime.allowed_emails (email) values ('you@example.com') on conflict do nothing;
