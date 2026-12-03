-- Update SAT Weekend exam_dates to the official 2026-2027 College Board schedule
-- and anticipated 2027-2028 SAT Weekend dates.

-- 1. Deactivate past Fall 2026 dates so students cannot pick expired test days.
UPDATE public.exam_dates
SET active = false
WHERE exam_date < DATE '2026-12-05';

-- 2. Correct the inaccurate 2027-03-13 seed to the official College Board date 2027-03-06.
INSERT INTO public.exam_dates (exam_date, label, active)
VALUES (DATE '2027-03-06', 'March 2027', true)
ON CONFLICT (exam_date) DO UPDATE
  SET label = EXCLUDED.label,
      active = true;

UPDATE public.student_profiles
SET exam_date = DATE '2027-03-06'
WHERE exam_date = DATE '2027-03-13';

DELETE FROM public.exam_dates
WHERE exam_date = DATE '2027-03-13';

-- 3. Upsert official 2026-2027 and College Board-anticipated 2027-2028 SAT Weekend dates.
INSERT INTO public.exam_dates (exam_date, label, active) VALUES
  (DATE '2026-12-05', 'December 2026',  true),
  (DATE '2027-03-06', 'March 2027',     true),
  (DATE '2027-05-01', 'May 2027',       true),
  (DATE '2027-06-05', 'June 2027',      true),
  (DATE '2027-08-28', 'August 2027',    true),
  (DATE '2027-09-18', 'September 2027', true),
  (DATE '2027-10-09', 'October 2027',   true),
  (DATE '2027-11-06', 'November 2027',  true),
  (DATE '2027-12-04', 'December 2027',  true),
  (DATE '2028-03-04', 'March 2028',     true),
  (DATE '2028-05-06', 'May 2028',       true),
  (DATE '2028-06-03', 'June 2028',      true)
ON CONFLICT (exam_date) DO UPDATE
  SET label = EXCLUDED.label,
      active = true;
