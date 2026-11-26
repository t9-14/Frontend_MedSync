-- LOCAL DEVELOPMENT DATABASE ONLY. Run with psql as postgres using \set ON_ERROR_STOP on.
-- Test fixtures are rolled back. Never run this against production.
BEGIN;
CREATE TEMP TABLE test_ids (kind text PRIMARY KEY, id uuid NOT NULL);
GRANT SELECT ON test_ids TO authenticated;
INSERT INTO test_ids(kind,id) VALUES
 ('admin',gen_random_uuid()),('manager',gen_random_uuid()),('staff',gen_random_uuid()),('outsider',gen_random_uuid());
INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
SELECT id, '00000000-0000-0000-0000-000000000000'::uuid, 'authenticated', 'authenticated',
       kind || '-medsync-test@example.invalid', '', now(), now(), now()
FROM test_ids;
-- Bootstrap is a trusted migration-owner operation, NOT a user-callable RPC.
INSERT INTO public.system_administrators(user_id) SELECT id FROM test_ids WHERE kind='admin';

-- Simulate a signed-in admin using local JWT claims and the authenticated DB role.
SELECT set_config('request.jwt.claim.sub', (SELECT id::text FROM test_ids WHERE kind='admin'), true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE v_center uuid; v_manager uuid; v_staff uuid;
BEGIN
 SELECT id INTO v_manager FROM test_ids WHERE kind='manager';
 SELECT id INTO v_staff FROM test_ids WHERE kind='staff';
 v_center := public.create_health_center('Test Center A', 'Test Barangay A');
 PERFORM public.set_center_membership(v_center, v_manager, 'manager', 'active');
 PERFORM public.set_center_membership(v_center, v_staff, 'staff', 'active');
 IF NOT medsync_private.is_system_admin() THEN RAISE EXCEPTION 'Admin check failed'; END IF;
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', (SELECT id::text FROM test_ids WHERE kind='manager'), true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE v_center uuid; v_outsider uuid;
BEGIN
 SELECT id INTO v_center FROM public.health_centers WHERE name='Test Center A';
 SELECT id INTO v_outsider FROM test_ids WHERE kind='outsider';
 IF NOT medsync_private.has_center_role(v_center, 'manager') THEN RAISE EXCEPTION 'Manager check failed'; END IF;
 PERFORM public.set_center_membership(v_center, v_outsider, 'staff', 'active');
 BEGIN
   PERFORM public.set_center_membership(v_center, v_outsider, 'manager', 'active');
   RAISE EXCEPTION 'SECURITY FAILURE: manager escalated staff to manager';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
   INSERT INTO public.system_administrators(user_id) VALUES (v_outsider);
   RAISE EXCEPTION 'SECURITY FAILURE: manager inserted admin';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', (SELECT id::text FROM test_ids WHERE kind='staff'), true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE v_center uuid;
BEGIN
 SELECT id INTO v_center FROM public.health_centers WHERE name='Test Center A';
 IF NOT medsync_private.has_center_role(v_center, 'staff') THEN RAISE EXCEPTION 'Staff check failed'; END IF;
 IF medsync_private.is_system_admin() THEN RAISE EXCEPTION 'SECURITY FAILURE: staff admin'; END IF;
 BEGIN
   PERFORM public.create_health_center('Forbidden Center','Forbidden Barangay');
   RAISE EXCEPTION 'SECURITY FAILURE: staff created center';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
   UPDATE public.center_memberships SET role='manager' WHERE user_id=auth.uid();
   RAISE EXCEPTION 'SECURITY FAILURE: direct membership update';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', (SELECT id::text FROM test_ids WHERE kind='outsider'), true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM public.health_centers WHERE name='Test Center A') THEN
   RAISE EXCEPTION 'SECURITY FAILURE: outsider sees center';
 END IF;
 IF EXISTS (SELECT 1 FROM public.center_memberships WHERE role='manager') THEN
   RAISE EXCEPTION 'SECURITY FAILURE: outsider sees manager membership';
 END IF;
END $$;
RESET ROLE;
ROLLBACK;
