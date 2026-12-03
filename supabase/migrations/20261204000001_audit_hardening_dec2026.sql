-- Dec 2026 Security & Health Audit Hardening
-- 1. Close unauthenticated (anon) SELECT exposure on public.classes and public.lessons.
-- 2. Enforce bs_is_self_banned() on public.support_prepare_windows(integer).
-- 3. Revoke any legacy public.is_admin() function from PUBLIC/anon/authenticated.

DROP POLICY IF EXISTS "classes read active" ON public.classes;
CREATE POLICY "classes read active"
  ON public.classes
  FOR SELECT
  TO authenticated
  USING (active = true);

DROP POLICY IF EXISTS "Read published lessons" ON public.lessons;
CREATE POLICY "Read published lessons"
  ON public.lessons
  FOR SELECT
  TO authenticated
  USING (published = true);

CREATE OR REPLACE FUNCTION public.support_prepare_windows(p_days integer DEFAULT 14)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  v_span integer := GREATEST(1, LEAST(COALESCE(p_days, 14), 21));
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501';
  END IF;
  IF auth.uid() IS NOT NULL AND public.bs_is_self_banned() THEN
    RAISE EXCEPTION 'Account is suspended' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.support_windows (teacher_id, starts_at, ends_at)
  SELECT
    t.user_id,
    (((v_today + d.offset_days) + time '15:00') AT TIME ZONE 'Asia/Tashkent')
      + make_interval(mins => slot.idx * 30) AS starts_at,
    (((v_today + d.offset_days) + time '15:00') AT TIME ZONE 'Asia/Tashkent')
      + make_interval(mins => (slot.idx + 1) * 30) AS ends_at
  FROM (
    SELECT DISTINCT ur.user_id
    FROM public.user_roles ur
    WHERE ur.role::text = 'support_teacher'
  ) t
  CROSS JOIN generate_series(0, v_span - 1) AS d(offset_days)
  CROSS JOIN generate_series(0, 7) AS slot(idx)
  WHERE EXTRACT(DOW FROM (v_today + d.offset_days)) <> 0
  ON CONFLICT (teacher_id, starts_at) DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.support_prepare_windows(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_prepare_windows(integer) TO authenticated, service_role;

DO $$
DECLARE
  v_sig text;
BEGIN
  FOR v_sig IN
    SELECT p.oid::regprocedure::text
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'is_admin'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_sig);
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
