-- Cabin's displayed holidays and the weekend rate are based on the morning after the stay.
create or replace function public.cabin_guest_rate(night date) returns integer
language plpgsql immutable strict set search_path = public as $$
declare
  next_day date := night + 1;
  y int := extract(year from next_day);
  m int := extract(month from next_day);
  d int := extract(day from next_day);
  weekday int := extract(isodow from next_day);
  -- Gregorian Easter calculation, matching holidaysOf in the Cabin calendar.
  a int := y % 19;
  b int := y / 100;
  c int := y % 100;
  h int := (19 * a + b - b / 4 - (b - (b + 8) / 25 + 1) / 3 + 15) % 30;
  l int := (32 + 2 * (b % 4) + 2 * (c / 4) - h - (c % 4)) % 7;
  easter_day int := h + l - 7 * ((a + 11 * h + 22 * l) / 451) + 114;
begin
  if weekday in (6, 7)
    or (m * 100 + d) in (101, 214, 317, 505, 1224, 1225, 1231)
    or (weekday = 1 and m in (1, 2) and d between 15 and 21)
    or (weekday = 1 and m = 5 and d >= 25)
    or (weekday = 4 and m = 11 and d between 22 and 28)
    or next_day = make_date(y, easter_day / 31, easter_day % 31 + 1) - 47
  then
    return 7000;
  end if;
  return 4000;
end $$;

create or replace function public.stays_set_guest_rate() returns trigger
language plpgsql set search_path = public as $$
begin
  if coalesce(new.guests, 0) > 0 then
    if tg_op = 'UPDATE' and new.night = old.night
       and coalesce(old.guests, 0) > 0 and old.guest_fee_cents is not null then
      new.guest_fee_cents := old.guest_fee_cents;
    else
      new.guest_fee_cents := public.cabin_guest_rate(new.night);
    end if;
  end if;
  return new;
end $$;

-- PostgreSQL runs triggers for the same event in name order. Apply pricing after stays_guard.
drop trigger if exists stays_set_guest_rate on public.stays;
create trigger stays_set_guest_rate before insert or update on public.stays
  for each row execute function public.stays_set_guest_rate();
