-- ---------------------------------------------------------------------
-- SEED_EXAM_DATES.sql  —  official 2026-2027 & anticipated 2027-2028 SAT dates
-- ---------------------------------------------------------------------
-- Verified against College Board SAT Suite Test Dates & Deadlines
-- (https://satsuite.collegeboard.org/sat/dates-deadlines).
-- Running it twice is harmless.

insert into public.exam_dates (exam_date, label, active) values
  ('2026-12-05', 'December 2026',  true),
  ('2027-03-06', 'March 2027',     true),
  ('2027-05-01', 'May 2027',       true),
  ('2027-06-05', 'June 2027',      true),
  ('2027-08-28', 'August 2027',    true),
  ('2027-09-18', 'September 2027', true),
  ('2027-10-09', 'October 2027',   true),
  ('2027-11-06', 'November 2027',  true),
  ('2027-12-04', 'December 2027',  true),
  ('2028-03-04', 'March 2028',     true),
  ('2028-05-06', 'May 2028',       true),
  ('2028-06-03', 'June 2028',      true)
on conflict (exam_date) do update
  set label = excluded.label,
      active = true;

-- Verify — should list every future date as active.
select exam_date, label, active
  from public.exam_dates
 order by exam_date;
