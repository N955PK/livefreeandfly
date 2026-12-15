-- Run after 20261120_guest_night_rates.sql. Keep past nights and any night
-- with a recorded guest payment at their original per-person rate.
begin;

-- The normal booking trigger preserves existing rates. Suspend it only
-- for this update, under the transaction's table lock.
alter table public.stays disable trigger stays_set_guest_rate;

update public.stays
set guest_fee_cents = public.cabin_guest_rate(night)
where night >= (now() at time zone 'America/Los_Angeles')::date
  and guests > 0
  and coalesce(cardinality(guest_paid), 0) = 0
  and guest_fee_cents is distinct from public.cabin_guest_rate(night);

alter table public.stays enable trigger stays_set_guest_rate;

commit;
