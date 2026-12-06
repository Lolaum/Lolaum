-- Run before deploying the period-specific certification exclusion feature.
begin;

alter table public.challenge_periods
  add column if not exists excluded_dates date[];

-- Preserve the existing Chuseok rule only for rows not migrated yet.
-- Re-running this migration must not restore dates an admin has removed.
update public.challenge_periods as period
set excluded_dates = array(
  select holiday
  from unnest(array[date '2026-09-24', date '2026-09-25']) as holiday
  where holiday between period.start_date and period.end_date
  order by holiday
)
where excluded_dates is null;

alter table public.challenge_periods
  alter column excluded_dates set default '{}'::date[],
  alter column excluded_dates set not null;

alter table public.challenge_periods
  drop constraint if exists challenge_periods_excluded_dates_check;
alter table public.challenge_periods
  add constraint challenge_periods_excluded_dates_check check (
    array_position(excluded_dates, null) is null
    and start_date <= all(excluded_dates)
    and end_date >= all(excluded_dates)
  );

comment on column public.challenge_periods.excluded_dates is
  'Optional certification dates: excluded from required targets and misses; records count as makeup.';

notify pgrst, 'reload schema';
commit;
