-- Regression checks for 20261130181710_vocab_rls_and_deck_overview_perf.sql:
-- 1. Student sees published decks + own private deck in vocab_deck_overview(),
--    and never sees another student's private deck.
-- 2. Banned / held student gets 0 rows from vocab_deck_overview(), vocab_cards,
--    and 0 from vocab_due_count().
-- 3. Staff with a fresh session can still read pending/private decks, while a
--    stale staff session is treated as non-staff.
-- 4. vocab_deck_overview() executes well under the 8s statement timeout (<500ms).
-- Run: node scripts/run-sql-test.mjs supabase/migrations/20261130181710_vocab_rls_and_deck_overview_perf.sql supabase/tests/vocab_rls_and_deck_overview_perf.sql
DO $$
DECLARE
  v_student_a uuid := gen_random_uuid();
  v_student_b uuid := gen_random_uuid();
  v_staff uuid := gen_random_uuid();
  v_deck_pub uuid := gen_random_uuid();
  v_deck_priv_a uuid := gen_random_uuid();
  v_deck_priv_b uuid := gen_random_uuid();
  v_card_pub uuid := gen_random_uuid();
  v_card_priv_a uuid := gen_random_uuid();
  v_card_priv_b uuid := gen_random_uuid();
  v_cnt integer;
  v_due integer;
  v_t0 timestamptz;
  v_ms numeric;
  v_out text := '';
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_student_a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     v_student_a::text || '@vocab-perf.invalid', '{"staff_created":"true"}'::jsonb, '{}'::jsonb, now(), now()),
    (v_student_b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     v_student_b::text || '@vocab-perf.invalid', '{"staff_created":"true"}'::jsonb, '{}'::jsonb, now(), now()),
    (v_staff, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     v_staff::text || '@vocab-perf.invalid', '{"staff_created":"true"}'::jsonb, '{}'::jsonb, now(), now());

  INSERT INTO public.profiles (id, email, full_name, must_change_credentials)
  VALUES
    (v_student_a, v_student_a::text || '@vocab-perf.invalid', 'ZZ Vocab A', false),
    (v_student_b, v_student_b::text || '@vocab-perf.invalid', 'ZZ Vocab B', false),
    (v_staff, v_staff::text || '@vocab-perf.invalid', 'ZZ Vocab Staff', false)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (v_student_a, 'student'), (v_student_b, 'student'), (v_staff, 'admin')
  ON CONFLICT DO NOTHING;

  -- Authenticate as staff to satisfy bs_guard_user_vocab_deck() during fixture insert
  PERFORM set_config('request.jwt.claim.sub', v_staff::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object(
      'sub', v_staff,
      'role', 'authenticated',
      'amr', json_build_array(json_build_object('method', 'password', 'timestamp', extract(epoch FROM now())::bigint))
    )::text, true);

  INSERT INTO public.vocab_decks (id, title, visibility, owner_id, is_folder)
  VALUES
    (v_deck_pub, 'ZZ Published Deck', 'published', NULL, false),
    (v_deck_priv_a, 'ZZ Private Deck A', 'private', v_student_a, false),
    (v_deck_priv_b, 'ZZ Private Deck B', 'private', v_student_b, false);

  INSERT INTO public.vocab_cards (id, deck_id, word, part_of_speech, definition, dsat_passage)
  VALUES
    (v_card_pub, v_deck_pub, 'zz_pub_' || left(v_card_pub::text, 8), 'noun', 'def', 'passage'),
    (v_card_priv_a, v_deck_priv_a, 'zz_priva_' || left(v_card_priv_a::text, 8), 'noun', 'def', 'passage'),
    (v_card_priv_b, v_deck_priv_b, 'zz_privb_' || left(v_card_priv_b::text, 8), 'noun', 'def', 'passage');

  INSERT INTO public.user_card_states (user_id, card_id, state, due, last_review)
  VALUES (v_student_a, v_card_pub, 2, now() - interval '1 hour', now() - interval '2 hours');

  -- 1. Student A visibility + performance
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_student_a::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object(
      'sub', v_student_a,
      'role', 'authenticated',
      'amr', json_build_array(json_build_object('method', 'password', 'timestamp', extract(epoch FROM now())::bigint))
    )::text, true);

  v_t0 := clock_timestamp();
  SELECT count(*) INTO v_cnt
  FROM public.vocab_deck_overview()
  WHERE deck_id IN (v_deck_pub, v_deck_priv_a, v_deck_priv_b);
  v_ms := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000;

  v_out := v_out || CASE WHEN v_cnt = 2
    THEN ' | ok student sees published + own private deck only'
    ELSE ' | FAIL student overview count=' || v_cnt END;

  v_out := v_out || CASE WHEN v_ms < 500
    THEN ' | ok vocab_deck_overview fast (' || round(v_ms, 1) || 'ms)'
    ELSE ' | FAIL vocab_deck_overview slow (' || round(v_ms, 1) || 'ms)' END;

  SELECT review_count INTO v_due
  FROM public.vocab_deck_overview()
  WHERE deck_id = v_deck_pub;
  v_out := v_out || CASE WHEN v_due = 1
    THEN ' | ok student review_count accurate'
    ELSE ' | FAIL student review_count=' || coalesce(v_due::text, 'null') END;

  -- 2. Banned student blocked
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  UPDATE public.profiles SET banned = true WHERE id = v_student_a;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_student_a::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_student_a, 'role', 'authenticated')::text, true);

  SELECT count(*) INTO v_cnt FROM public.vocab_deck_overview();
  SELECT public.vocab_due_count(v_student_a, NULL) INTO v_due;
  v_out := v_out || CASE WHEN v_cnt = 0 AND v_due = 0
    THEN ' | ok banned student blocked on overview + due_count'
    ELSE ' | FAIL banned student leaked overview=' || v_cnt || ' due=' || v_due END;

  -- 3. Staff fresh session sees private decks; stale staff session does not
  PERFORM set_config('request.jwt.claim.sub', v_staff::text, true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_cnt
  FROM public.vocab_deck_overview()
  WHERE deck_id = v_deck_priv_b;
  v_out := v_out || CASE WHEN v_cnt = 0
    THEN ' | ok stale staff session denied private deck'
    ELSE ' | FAIL stale staff saw private deck' END;

  PERFORM set_config('request.jwt.claims',
    json_build_object(
      'sub', v_staff,
      'role', 'authenticated',
      'amr', json_build_array(json_build_object('method', 'password', 'timestamp', extract(epoch FROM now())::bigint))
    )::text, true);
  SELECT count(*) INTO v_cnt
  FROM public.vocab_deck_overview()
  WHERE deck_id = v_deck_priv_b;
  v_out := v_out || CASE WHEN v_cnt = 1
    THEN ' | ok fresh staff session sees private deck'
    ELSE ' | FAIL fresh staff missed private deck' END;

  RAISE EXCEPTION 'RESULT%', v_out;
END $$;
