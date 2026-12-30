-- Keep the previous RPC available to cached clients. The existing version check
-- serializes edits to both the favorites list and preferences in one transaction.
begin;
alter table turbo_snow.lists add column settings jsonb not null default '{}';
create function public.snow_sync(action text, device text, code text default null,
  items text[] default null, version bigint default null, preferences jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = pg_catalog, turbo_snow as $$
declare
  result jsonb;
  current_settings jsonb;
  group_id uuid;
begin
  if preferences is null or jsonb_typeof(preferences)<>'object' or length(preferences::text)>4096
     or exists(select from jsonb_each_text(preferences) p where p.value is null
       or p.key !~ '^(units|clock|labels|shields|finger|accent|area_[a-z0-9_-]{1,40})$'
       or p.value !~ '^[a-z0-9_-]{1,40}$') then raise exception 'Invalid settings'; end if;
  result := public.snow_favorites(action,device,code,items,version);
  if result ? 'error' or result ? 'left' then return result; end if;
  select list_id into group_id from devices where secret=sha256(convert_to(device,'UTF8'));
  if result ? 'saved' or (action='invite' and result->>'pending'='true') then
    update lists set settings=settings || preferences where id=group_id;
  end if;
  select settings into current_settings from lists where id=group_id;
  return result || jsonb_build_object('settings',current_settings);
end $$;
revoke all on function public.snow_sync(text,text,text,text[],bigint,jsonb) from public;
grant execute on function public.snow_sync(text,text,text,text[],bigint,jsonb) to anon;
notify pgrst,'reload schema';
commit;
