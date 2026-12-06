-- Allow certification dated 2026-12-24 only for Mara's verified account.
-- Preserve the period's excluded_dates: this remains optional makeup credit.
-- The database constraint also covers direct client inserts and date/owner edits.
begin;

do $$
begin
  if not exists (
    select 1 from public.profiles
    where id = '011eae3a-6527-4508-b9fa-d9d08acc01c0'::uuid
  ) then
    raise exception 'The verified Mara account does not exist in this database.';
  end if;
end $$;

alter table public.ritual_records
  drop constraint if exists ritual_records_20261224_mara_only;
alter table public.ritual_records
  add constraint ritual_records_20261224_mara_only check (
    record_date <> date '2026-12-24'
    or user_id = '011eae3a-6527-4508-b9fa-d9d08acc01c0'::uuid
  );

comment on constraint ritual_records_20261224_mara_only on public.ritual_records is
  '2026-12-24: only the verified Mara account may certify; all other dates retain existing access.';

commit;
