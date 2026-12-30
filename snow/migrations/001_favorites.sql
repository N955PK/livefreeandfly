-- Device secrets are capabilities. Only hashes live in this private schema.
begin;
create schema turbo_snow;
revoke all on schema turbo_snow from public, anon, authenticated;
create table turbo_snow.lists (
  id uuid primary key default gen_random_uuid(),
  mountains text[] not null default '{}',
  revision bigint not null default 0,
  invite bytea unique,
  expires timestamptz,
  pending boolean not null default true,
  source bytea
);
create table turbo_snow.devices (
  secret bytea primary key,
  list_id uuid not null references turbo_snow.lists on delete cascade
);
create index on turbo_snow.devices(list_id);
create index on turbo_snow.lists(expires) where pending;
alter table turbo_snow.lists enable row level security;
alter table turbo_snow.devices enable row level security;

create function public.snow_favorites(action text, device text, code text default null,
  items text[] default null, version bigint default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, turbo_snow as $$
declare
  k bytea := sha256(convert_to(device,'UTF8'));
  l turbo_snow.lists;
  ip bytea;
  ticket text;
  n integer;
begin
  if device is null or device !~ '^[0-9a-f]{64}$' then raise exception 'Invalid device'; end if;
  if action in ('invite','join','save') and (items is null or cardinality(items)>512
    or cardinality(items) <> (select count(distinct v) from unnest(items) v where v ~ '^[A-Za-z0-9_-]{1,80}$'))
    then raise exception 'Invalid favorites'; end if;

  select a.* into l from lists a join devices d on a.id=d.list_id where d.secret=k for update of a;
  if l.pending and l.expires <= now() then
    delete from lists where id=l.id;
    l := null;
  end if;
  if action='join' and l.id is null then
    if code is null or code !~ '^[0-9a-f]{16}$' then return '{"error":"code"}'; end if;
    -- Lock and consume together so a second scan cannot use the same ticket.
    select * into l from lists where invite=sha256(convert_to(code,'UTF8')) and expires>now() for update;
    if not found then return '{"error":"code"}'; end if;
    if (select count(*) from devices where list_id=l.id)>=12 then return '{"error":"limit"}'; end if;
    insert into devices values(k,l.id);
    update lists set pending=false,source=null,invite=null,expires=null,
      mountains=l.mountains || array(select v from unnest(items) v where not v=any(l.mountains)),
      revision=revision+1 where id=l.id returning * into l;
  elsif action='invite' then
    if l.id is null then
      -- Bound abandoned invitations. Do not retain the source after pairing.
      delete from lists where pending and expires<=now();
      ip := sha256(convert_to(coalesce(current_setting('request.headers',true)::jsonb->>'cf-connecting-ip',
        split_part(current_setting('request.headers',true)::jsonb->>'x-forwarded-for',',',1),'unknown'),'UTF8'));
      perform pg_advisory_xact_lock(hashtext(encode(ip,'hex')));
      if (select count(*) from lists where pending and source=ip)>=12 then return '{"error":"limit"}'; end if;
      insert into lists(mountains,source) values(items,ip) returning * into l;
      insert into devices values(k,l.id);
    end if;
    ticket := left(replace(gen_random_uuid()::text,'-',''),12) || right(gen_random_uuid()::text,4);
    update lists set invite=sha256(convert_to(ticket,'UTF8')),expires=now()+interval '5 minutes'
      where id=l.id returning * into l;
  elsif l.id is null then return '{"error":"gone"}';
  elsif action='leave' then
    delete from devices where secret=k;
    update lists set invite=null,expires=null where id=l.id;
    delete from lists where id=l.id and not exists(select from devices where list_id=l.id);
    return '{"left":true}';
  elsif action='save' and version=l.revision then
    update lists set mountains=items,revision=revision+1 where id=l.id returning * into l;
    return '{"saved":true}';
  end if;
  select count(*) into n from devices where list_id=l.id;
  return jsonb_build_object('items',l.mountains,'version',l.revision,'count',n,'code',ticket,
    'active',coalesce(l.expires>now(),false),'pending',l.pending);
end $$;
revoke all on function public.snow_favorites(text,text,text,text[],bigint) from public;
grant execute on function public.snow_favorites(text,text,text,text[],bigint) to anon;
notify pgrst,'reload schema';
commit;
