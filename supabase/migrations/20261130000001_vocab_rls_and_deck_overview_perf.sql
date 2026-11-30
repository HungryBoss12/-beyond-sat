-- Fix statement timeouts on /vocab/decks and /vocab caused by per-row RLS helper
-- evaluation (bs_is_self_banned / bs_is_staff / bs_is_admin) and unwrapped
-- auth.uid() joins forcing a full Seq Scan on user_card_states.
--
-- 1. Short-circuit role helpers on user_roles before checking ban/JWT freshness,
--    and wrap auth.uid() in (SELECT auth.uid()) inside each helper.
-- 2. Wrap the restrictive "banned accounts blocked" policy in an InitPlan
--    ((SELECT NOT public.bs_is_self_banned())) across all RLS-enabled tables.
-- 3. Wrap auth.uid() / bs_is_staff() / bs_is_admin() in (SELECT ...) across vocab
--    RLS policies and split FOR ALL write policies into INSERT/UPDATE/DELETE so
--    SELECT queries never evaluate write policies or call bs_is_staff() twice.
-- 4. Optimize vocab_deck_overview(), vocab_new_cards(), vocab_due_count(), and
--    vocab_creator_names() to evaluate caller identity/role once and use indexes.
-- 5. Add covering and ordering indexes on vocab_cards and user_card_states.

-- ---------------------------------------------------------------------------
-- 1. Role & ban helper optimizations (identical boolean semantics)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.bs_is_self_banned()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT (COALESCE(p.banned, false) OR p.deleted_at IS NOT NULL)
      FROM public.profiles p
      WHERE p.id = (SELECT auth.uid())
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.bs_is_self_banned() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bs_is_self_banned() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.bs_is_admin(_uid uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(_uid = (SELECT auth.uid()), false)
    AND EXISTS (
      SELECT 1 FROM public.user_roles r
      WHERE r.user_id = _uid AND r.role = 'admin'
    )
    AND NOT public.bs_is_self_banned()
    AND public.bs_admin_session_fresh();
$$;

REVOKE ALL ON FUNCTION public.bs_is_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bs_is_admin(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.bs_is_editor(_uid uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(_uid = (SELECT auth.uid()), false)
    AND EXISTS (
      SELECT 1 FROM public.user_roles r
      WHERE r.user_id = _uid AND r.role = 'editor'
    )
    AND NOT public.bs_is_self_banned()
    AND public.bs_admin_session_fresh();
$$;

REVOKE ALL ON FUNCTION public.bs_is_editor(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bs_is_editor(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.bs_is_staff(_uid uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(_uid = (SELECT auth.uid()), false)
    AND EXISTS (
      SELECT 1 FROM public.user_roles r
      WHERE r.user_id = _uid AND r.role IN ('admin', 'editor')
    )
    AND NOT public.bs_is_self_banned()
    AND public.bs_admin_session_fresh();
$$;

REVOKE ALL ON FUNCTION public.bs_is_staff(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bs_is_staff(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(_user_id = (SELECT auth.uid()), false)
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = _user_id AND role = _role
    )
    AND NOT public.bs_is_self_banned()
    AND (_role NOT IN ('admin', 'editor') OR public.bs_admin_session_fresh());
$$;

REVOKE ALL ON FUNCTION private.has_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.has_role(uuid, public.app_role) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Wrap "banned accounts blocked" restrictive policies in an InitPlan
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relrowsecurity
      AND c.relname <> 'profiles'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "banned accounts blocked" ON public.%I', r.relname);
    EXECUTE format(
      'CREATE POLICY "banned accounts blocked" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT NOT public.bs_is_self_banned())) WITH CHECK ((SELECT NOT public.bs_is_self_banned()))',
      r.relname
    );
  END LOOP;
END $$;

-- Profiles allows a banned/held caller to read only their own row so the UI can
-- show the suspension state; wrap the helper in an InitPlan as well.
DROP POLICY IF EXISTS "banned accounts blocked read" ON public.profiles;
CREATE POLICY "banned accounts blocked read" ON public.profiles
  AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING ((SELECT NOT public.bs_is_self_banned()) OR id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "banned accounts blocked insert" ON public.profiles;
DROP POLICY IF EXISTS "banned accounts blocked write" ON public.profiles;
CREATE POLICY "banned accounts blocked insert" ON public.profiles
  AS RESTRICTIVE
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT NOT public.bs_is_self_banned()));

DROP POLICY IF EXISTS "banned accounts blocked update" ON public.profiles;
CREATE POLICY "banned accounts blocked update" ON public.profiles
  AS RESTRICTIVE
  FOR UPDATE TO authenticated
  USING ((SELECT NOT public.bs_is_self_banned()))
  WITH CHECK ((SELECT NOT public.bs_is_self_banned()));

DROP POLICY IF EXISTS "banned accounts blocked delete" ON public.profiles;
CREATE POLICY "banned accounts blocked delete" ON public.profiles
  AS RESTRICTIVE
  FOR DELETE TO authenticated
  USING ((SELECT NOT public.bs_is_self_banned()));

-- ---------------------------------------------------------------------------
-- 3. Vocab RLS policies: InitPlan wrapping + split write policies off SELECT
-- ---------------------------------------------------------------------------

-- public.vocab_decks
DROP POLICY IF EXISTS "vocab_decks read visible" ON public.vocab_decks;
CREATE POLICY "vocab_decks read visible" ON public.vocab_decks
  FOR SELECT TO authenticated
  USING (
    visibility = 'published'
    OR owner_id = (SELECT auth.uid())
    OR (SELECT public.bs_is_staff())
  );

DROP POLICY IF EXISTS "vocab_decks staff write" ON public.vocab_decks;
DROP POLICY IF EXISTS "vocab_decks staff insert" ON public.vocab_decks;
DROP POLICY IF EXISTS "vocab_decks staff update" ON public.vocab_decks;
DROP POLICY IF EXISTS "vocab_decks staff delete" ON public.vocab_decks;

CREATE POLICY "vocab_decks staff insert" ON public.vocab_decks
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.bs_is_staff()));

CREATE POLICY "vocab_decks staff update" ON public.vocab_decks
  FOR UPDATE TO authenticated
  USING ((SELECT public.bs_is_staff()))
  WITH CHECK ((SELECT public.bs_is_staff()));

CREATE POLICY "vocab_decks staff delete" ON public.vocab_decks
  FOR DELETE TO authenticated
  USING ((SELECT public.bs_is_staff()));

DROP POLICY IF EXISTS "vocab_decks owner write" ON public.vocab_decks;
DROP POLICY IF EXISTS "vocab_decks owner insert" ON public.vocab_decks;
DROP POLICY IF EXISTS "vocab_decks owner update" ON public.vocab_decks;
DROP POLICY IF EXISTS "vocab_decks owner delete" ON public.vocab_decks;

CREATE POLICY "vocab_decks owner insert" ON public.vocab_decks
  FOR INSERT TO authenticated
  WITH CHECK (
    owner_id = (SELECT auth.uid())
    AND visibility IN ('private', 'pending')
  );

CREATE POLICY "vocab_decks owner update" ON public.vocab_decks
  FOR UPDATE TO authenticated
  USING (
    owner_id = (SELECT auth.uid())
    AND visibility IN ('private', 'pending')
  )
  WITH CHECK (
    owner_id = (SELECT auth.uid())
    AND visibility IN ('private', 'pending')
  );

CREATE POLICY "vocab_decks owner delete" ON public.vocab_decks
  FOR DELETE TO authenticated
  USING (
    owner_id = (SELECT auth.uid())
    AND visibility IN ('private', 'pending')
  );

-- public.vocab_cards
DROP POLICY IF EXISTS "vocab_cards read visible" ON public.vocab_cards;
CREATE POLICY "vocab_cards read visible" ON public.vocab_cards
  FOR SELECT TO authenticated
  USING (
    (SELECT public.bs_is_staff())
    OR deck_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.vocab_decks d
      WHERE d.id = vocab_cards.deck_id
        AND (d.visibility = 'published' OR d.owner_id = (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "vocab_cards staff write" ON public.vocab_cards;
DROP POLICY IF EXISTS "vocab_cards staff insert" ON public.vocab_cards;
DROP POLICY IF EXISTS "vocab_cards staff update" ON public.vocab_cards;
DROP POLICY IF EXISTS "vocab_cards staff delete" ON public.vocab_cards;

CREATE POLICY "vocab_cards staff insert" ON public.vocab_cards
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.bs_is_staff()));

CREATE POLICY "vocab_cards staff update" ON public.vocab_cards
  FOR UPDATE TO authenticated
  USING ((SELECT public.bs_is_staff()))
  WITH CHECK ((SELECT public.bs_is_staff()));

CREATE POLICY "vocab_cards staff delete" ON public.vocab_cards
  FOR DELETE TO authenticated
  USING ((SELECT public.bs_is_staff()));

DROP POLICY IF EXISTS "vocab_cards owner write" ON public.vocab_cards;
DROP POLICY IF EXISTS "vocab_cards owner insert" ON public.vocab_cards;
DROP POLICY IF EXISTS "vocab_cards owner update" ON public.vocab_cards;
DROP POLICY IF EXISTS "vocab_cards owner delete" ON public.vocab_cards;

CREATE POLICY "vocab_cards owner insert" ON public.vocab_cards
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.vocab_decks d
      WHERE d.id = vocab_cards.deck_id
        AND d.owner_id = (SELECT auth.uid())
        AND d.visibility IN ('private', 'pending')
    )
  );

CREATE POLICY "vocab_cards owner update" ON public.vocab_cards
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.vocab_decks d
      WHERE d.id = vocab_cards.deck_id
        AND d.owner_id = (SELECT auth.uid())
        AND d.visibility IN ('private', 'pending')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.vocab_decks d
      WHERE d.id = vocab_cards.deck_id
        AND d.owner_id = (SELECT auth.uid())
        AND d.visibility IN ('private', 'pending')
    )
  );

CREATE POLICY "vocab_cards owner delete" ON public.vocab_cards
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.vocab_decks d
      WHERE d.id = vocab_cards.deck_id
        AND d.owner_id = (SELECT auth.uid())
        AND d.visibility IN ('private', 'pending')
    )
  );

-- public.user_card_states
DROP POLICY IF EXISTS "user_card_states own" ON public.user_card_states;
CREATE POLICY "user_card_states own" ON public.user_card_states
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "admins read all user_card_states" ON public.user_card_states;
CREATE POLICY "admins read all user_card_states" ON public.user_card_states
  FOR SELECT TO authenticated
  USING ((SELECT public.bs_is_admin()));

-- public.vocab_quizzes
DROP POLICY IF EXISTS "vocab_quizzes read visible" ON public.vocab_quizzes;
CREATE POLICY "vocab_quizzes read visible" ON public.vocab_quizzes
  FOR SELECT TO authenticated
  USING (
    visibility = 'published'
    OR owner_id = (SELECT auth.uid())
    OR (SELECT public.bs_is_staff())
  );

DROP POLICY IF EXISTS "vocab_quizzes staff write" ON public.vocab_quizzes;
DROP POLICY IF EXISTS "vocab_quizzes staff insert" ON public.vocab_quizzes;
DROP POLICY IF EXISTS "vocab_quizzes staff update" ON public.vocab_quizzes;
DROP POLICY IF EXISTS "vocab_quizzes staff delete" ON public.vocab_quizzes;

CREATE POLICY "vocab_quizzes staff insert" ON public.vocab_quizzes
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.bs_is_staff()));

CREATE POLICY "vocab_quizzes staff update" ON public.vocab_quizzes
  FOR UPDATE TO authenticated
  USING ((SELECT public.bs_is_staff()))
  WITH CHECK ((SELECT public.bs_is_staff()));

CREATE POLICY "vocab_quizzes staff delete" ON public.vocab_quizzes
  FOR DELETE TO authenticated
  USING ((SELECT public.bs_is_staff()));

DROP POLICY IF EXISTS "vocab_quizzes owner write" ON public.vocab_quizzes;
DROP POLICY IF EXISTS "vocab_quizzes owner insert" ON public.vocab_quizzes;
DROP POLICY IF EXISTS "vocab_quizzes owner update" ON public.vocab_quizzes;
DROP POLICY IF EXISTS "vocab_quizzes owner delete" ON public.vocab_quizzes;

CREATE POLICY "vocab_quizzes owner insert" ON public.vocab_quizzes
  FOR INSERT TO authenticated
  WITH CHECK (
    owner_id = (SELECT auth.uid())
    AND visibility IN ('private', 'pending')
  );

CREATE POLICY "vocab_quizzes owner update" ON public.vocab_quizzes
  FOR UPDATE TO authenticated
  USING (
    owner_id = (SELECT auth.uid())
    AND visibility IN ('private', 'pending')
  )
  WITH CHECK (
    owner_id = (SELECT auth.uid())
    AND visibility IN ('private', 'pending')
  );

CREATE POLICY "vocab_quizzes owner delete" ON public.vocab_quizzes
  FOR DELETE TO authenticated
  USING (
    owner_id = (SELECT auth.uid())
    AND visibility IN ('private', 'pending')
  );

-- public.vocab_quiz_questions
DROP POLICY IF EXISTS "vocab_quiz_questions read visible" ON public.vocab_quiz_questions;
CREATE POLICY "vocab_quiz_questions read visible" ON public.vocab_quiz_questions
  FOR SELECT TO authenticated
  USING (
    (SELECT public.bs_is_staff())
    OR EXISTS (
      SELECT 1 FROM public.vocab_quizzes q
      WHERE q.id = vocab_quiz_questions.quiz_id
        AND (q.visibility = 'published' OR q.owner_id = (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "vocab_quiz_questions staff write" ON public.vocab_quiz_questions;
DROP POLICY IF EXISTS "vocab_quiz_questions staff insert" ON public.vocab_quiz_questions;
DROP POLICY IF EXISTS "vocab_quiz_questions staff update" ON public.vocab_quiz_questions;
DROP POLICY IF EXISTS "vocab_quiz_questions staff delete" ON public.vocab_quiz_questions;

CREATE POLICY "vocab_quiz_questions staff insert" ON public.vocab_quiz_questions
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.bs_is_staff()));

CREATE POLICY "vocab_quiz_questions staff update" ON public.vocab_quiz_questions
  FOR UPDATE TO authenticated
  USING ((SELECT public.bs_is_staff()))
  WITH CHECK ((SELECT public.bs_is_staff()));

CREATE POLICY "vocab_quiz_questions staff delete" ON public.vocab_quiz_questions
  FOR DELETE TO authenticated
  USING ((SELECT public.bs_is_staff()));

DROP POLICY IF EXISTS "vocab_quiz_questions owner write" ON public.vocab_quiz_questions;
DROP POLICY IF EXISTS "vocab_quiz_questions owner insert" ON public.vocab_quiz_questions;
DROP POLICY IF EXISTS "vocab_quiz_questions owner update" ON public.vocab_quiz_questions;
DROP POLICY IF EXISTS "vocab_quiz_questions owner delete" ON public.vocab_quiz_questions;

CREATE POLICY "vocab_quiz_questions owner insert" ON public.vocab_quiz_questions
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.vocab_quizzes q
      WHERE q.id = vocab_quiz_questions.quiz_id
        AND q.owner_id = (SELECT auth.uid())
        AND q.visibility IN ('private', 'pending')
    )
  );

CREATE POLICY "vocab_quiz_questions owner update" ON public.vocab_quiz_questions
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.vocab_quizzes q
      WHERE q.id = vocab_quiz_questions.quiz_id
        AND q.owner_id = (SELECT auth.uid())
        AND q.visibility IN ('private', 'pending')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.vocab_quizzes q
      WHERE q.id = vocab_quiz_questions.quiz_id
        AND q.owner_id = (SELECT auth.uid())
        AND q.visibility IN ('private', 'pending')
    )
  );

CREATE POLICY "vocab_quiz_questions owner delete" ON public.vocab_quiz_questions
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.vocab_quizzes q
      WHERE q.id = vocab_quiz_questions.quiz_id
        AND q.owner_id = (SELECT auth.uid())
        AND q.visibility IN ('private', 'pending')
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Optimize vocab RPCs (single-shot caller/role CTEs + index-friendly filters)
-- ---------------------------------------------------------------------------

-- Runs with caller's rights (SECURITY INVOKER) so private decks stay hidden by
-- RLS while my_states uses the (user_id, card_id) index via InitPlan.
CREATE OR REPLACE FUNCTION public.vocab_deck_overview()
RETURNS TABLE (
  deck_id uuid,
  new_count integer,
  learning_count integer,
  review_count integer,
  total_count integer,
  last_studied timestamptz
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH my_states AS (
    SELECT s.card_id, s.state, s.due, s.last_review
    FROM public.user_card_states s
    WHERE s.user_id = (SELECT auth.uid())
  )
  SELECT
    c.deck_id,
    count(*) FILTER (WHERE s.card_id IS NULL OR s.state = 0)::integer,
    count(*) FILTER (WHERE s.state IN (1, 3))::integer,
    count(*) FILTER (WHERE s.state = 2 AND s.due <= now())::integer,
    count(*)::integer,
    max(s.last_review)
  FROM public.vocab_cards c
  LEFT JOIN my_states s
    ON s.card_id = c.id
  WHERE c.deck_id IS NOT NULL
  GROUP BY c.deck_id;
$$;

REVOKE ALL ON FUNCTION public.vocab_deck_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vocab_deck_overview() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.vocab_new_cards(
  p_deck_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 20
)
RETURNS SETOF public.vocab_cards
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT c.*
  FROM public.vocab_cards c
  WHERE (p_deck_id IS NULL OR c.deck_id IN (SELECT public.vocab_deck_descendant_ids(p_deck_id)))
    AND NOT EXISTS (
      SELECT 1 FROM public.user_card_states s
      WHERE s.card_id = c.id AND s.user_id = (SELECT auth.uid())
    )
  ORDER BY c.created_at, c.id
  LIMIT greatest(0, least(coalesce(p_limit, 20), 100));
$$;

REVOKE ALL ON FUNCTION public.vocab_new_cards(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vocab_new_cards(uuid, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.vocab_due_count(
  p_user_id uuid DEFAULT auth.uid(),
  p_deck_id uuid DEFAULT NULL::uuid
)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH me AS (
    SELECT
      auth.uid() AS caller_id,
      public.bs_is_self_banned() AS is_banned,
      public.bs_is_staff() AS is_staff
  ),
  target AS (
    SELECT
      CASE WHEN me.is_staff THEN coalesce(p_user_id, me.caller_id) ELSE me.caller_id END AS uid,
      me.caller_id,
      me.is_banned,
      me.is_staff
    FROM me
  )
  SELECT count(*)::integer
  FROM target t
  JOIN public.user_card_states ucs ON ucs.user_id = t.uid
  JOIN public.vocab_cards c ON c.id = ucs.card_id
  LEFT JOIN public.vocab_decks d ON d.id = c.deck_id
  WHERE NOT t.is_banned
    AND t.uid IS NOT NULL
    AND ucs.due <= now()
    AND (
      c.deck_id IS NULL
      OR d.visibility = 'published'
      OR d.owner_id = t.caller_id
      OR t.is_staff
    )
    AND (
      p_deck_id IS NULL
      OR c.deck_id IN (SELECT public.vocab_deck_descendant_ids(p_deck_id))
    );
$$;

REVOKE ALL ON FUNCTION public.vocab_due_count(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vocab_due_count(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.vocab_creator_names(p_ids uuid[])
RETURNS TABLE (id uuid, username text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH me AS (
    SELECT
      auth.uid() AS caller_id,
      public.bs_is_self_banned() AS is_banned,
      public.bs_is_staff() AS is_staff
  )
  SELECT d.id, p.username
  FROM public.vocab_decks d
  CROSS JOIN me
  JOIN public.profiles p ON p.id = d.owner_id
  WHERE NOT me.is_banned
    AND d.id = ANY (p_ids)
    AND d.owner_id IS NOT NULL
    AND (
      d.visibility = 'published'
      OR d.owner_id = me.caller_id
      OR me.is_staff
    )
  UNION ALL
  SELECT q.id, p.username
  FROM public.vocab_quizzes q
  CROSS JOIN me
  JOIN public.profiles p ON p.id = q.owner_id
  WHERE NOT me.is_banned
    AND q.id = ANY (p_ids)
    AND q.owner_id IS NOT NULL
    AND (
      q.visibility = 'published'
      OR q.owner_id = me.caller_id
      OR me.is_staff
    );
$$;

REVOKE ALL ON FUNCTION public.vocab_creator_names(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vocab_creator_names(uuid[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Covering & ordering indexes for vocab_cards and user_card_states
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS vocab_cards_deck_id_id_idx
  ON public.vocab_cards (deck_id, id)
  WHERE deck_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS vocab_cards_deck_created_id_idx
  ON public.vocab_cards (deck_id, created_at, id);

CREATE INDEX IF NOT EXISTS vocab_cards_created_id_idx
  ON public.vocab_cards (created_at, id);

CREATE INDEX IF NOT EXISTS user_card_states_user_overview_idx
  ON public.user_card_states (user_id, card_id)
  INCLUDE (state, due, last_review);
