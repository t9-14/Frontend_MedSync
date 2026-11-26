-- MedSync Migration 001: identity and organization only.
-- Run as migration owner (postgres). No inventory tables are created.
BEGIN;

CREATE SCHEMA IF NOT EXISTS medsync_private;
REVOKE ALL ON SCHEMA medsync_private FROM PUBLIC;
-- RLS policies need access to these helpers; the schema is not in the exposed API schemas.
GRANT USAGE ON SCHEMA medsync_private TO authenticated;

CREATE TABLE public.profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL DEFAULT '',
  account_status text NOT NULL DEFAULT 'active' CHECK (account_status IN ('active','suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_name_length CHECK (char_length(full_name) <= 150)
);

CREATE TABLE public.system_administrators (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  assigned_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.health_centers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  barangay text NOT NULL,
  contact_number text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT center_name_nonempty CHECK (char_length(btrim(name)) BETWEEN 2 AND 150),
  CONSTRAINT center_barangay_nonempty CHECK (char_length(btrim(barangay)) BETWEEN 1 AND 150),
  CONSTRAINT center_contact_length CHECK (contact_number IS NULL OR char_length(contact_number) <= 40)
);
CREATE UNIQUE INDEX health_centers_name_barangay_uq ON public.health_centers (lower(btrim(name)), lower(btrim(barangay)));

CREATE TABLE public.center_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  center_id uuid NOT NULL REFERENCES public.health_centers(id) ON DELETE RESTRICT,
  role text NOT NULL CHECK (role IN ('manager','staff')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  assigned_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, center_id)
);
CREATE INDEX center_memberships_center_status_idx ON public.center_memberships(center_id, status);
CREATE INDEX center_memberships_user_status_idx ON public.center_memberships(user_id, status);

CREATE FUNCTION medsync_private.is_active_user(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = p_user AND p.account_status = 'active');
$$;

CREATE FUNCTION medsync_private.is_system_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT auth.uid() IS NOT NULL
   AND medsync_private.is_active_user(auth.uid())
   AND EXISTS (SELECT 1 FROM public.system_administrators a WHERE a.user_id = auth.uid());
$$;

CREATE FUNCTION medsync_private.has_center_role(p_center uuid, p_role text DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT auth.uid() IS NOT NULL
   AND medsync_private.is_active_user(auth.uid())
   AND EXISTS (
      SELECT 1 FROM public.center_memberships m
      JOIN public.health_centers c ON c.id = m.center_id
      WHERE m.user_id = auth.uid() AND m.center_id = p_center
        AND m.status = 'active' AND c.status = 'active'
        AND (p_role IS NULL OR m.role = p_role)
   );
$$;

-- These functions are used by RLS and RPC; not exposed in Supabase's public API schema.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA medsync_private FROM PUBLIC;
GRANT EXECUTE ON FUNCTION medsync_private.is_active_user(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION medsync_private.is_system_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION medsync_private.has_center_role(uuid,text) TO authenticated;

CREATE FUNCTION medsync_private.on_auth_user_created()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 INSERT INTO public.profiles(user_id, full_name)
 VALUES (NEW.id, '') ON CONFLICT (user_id) DO NOTHING;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION medsync_private.on_auth_user_created() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER medsync_auth_user_created AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION medsync_private.on_auth_user_created();

-- Backfill existing Auth identities. No roles or memberships are granted.
INSERT INTO public.profiles(user_id) SELECT id FROM auth.users ON CONFLICT DO NOTHING;

CREATE FUNCTION medsync_private.touch_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END;
$$;
CREATE TRIGGER profiles_touch BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION medsync_private.touch_updated_at();
CREATE TRIGGER centers_touch BEFORE UPDATE ON public.health_centers
FOR EACH ROW EXECUTE FUNCTION medsync_private.touch_updated_at();
CREATE TRIGGER memberships_touch BEFORE UPDATE ON public.center_memberships
FOR EACH ROW EXECUTE FUNCTION medsync_private.touch_updated_at();

-- Explicit API privileges: SELECT via RLS only; no direct INSERT/UPDATE/DELETE.
REVOKE ALL ON public.profiles, public.system_administrators, public.health_centers, public.center_memberships FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.profiles, public.system_administrators, public.health_centers, public.center_memberships TO authenticated;
GRANT ALL ON public.profiles, public.system_administrators, public.health_centers, public.center_memberships TO service_role;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_administrators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_centers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.center_memberships ENABLE ROW LEVEL SECURITY;

CREATE POLICY profiles_read ON public.profiles FOR SELECT TO authenticated
USING ((user_id = (SELECT auth.uid()) AND (SELECT medsync_private.is_active_user(auth.uid()))) OR (SELECT medsync_private.is_system_admin()));

CREATE POLICY admin_assignments_read ON public.system_administrators FOR SELECT TO authenticated
USING ((user_id = (SELECT auth.uid()) AND (SELECT medsync_private.is_active_user(auth.uid()))) OR (SELECT medsync_private.is_system_admin()));

CREATE POLICY centers_read ON public.health_centers FOR SELECT TO authenticated
USING ((SELECT medsync_private.is_system_admin()) OR medsync_private.has_center_role(id, NULL));

CREATE POLICY memberships_read ON public.center_memberships FOR SELECT TO authenticated
USING (
  (user_id = (SELECT auth.uid()) AND (SELECT medsync_private.is_active_user(auth.uid())))
  OR (SELECT medsync_private.is_system_admin())
  OR medsync_private.has_center_role(center_id, 'manager')
);

-- Profile self-service: only a safe display field is mutable.
CREATE FUNCTION public.update_my_profile(p_full_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT medsync_private.is_active_user(auth.uid()) THEN
   RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
 END IF;
 IF p_full_name IS NULL OR char_length(btrim(p_full_name)) NOT BETWEEN 1 AND 150 THEN
   RAISE EXCEPTION 'Full name must be 1 to 150 characters' USING ERRCODE = '22023';
 END IF;
 UPDATE public.profiles SET full_name = btrim(p_full_name) WHERE user_id = auth.uid();
END;
$$;

CREATE FUNCTION public.create_health_center(p_name text, p_barangay text, p_contact_number text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
 IF NOT medsync_private.is_system_admin() THEN
   RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
 END IF;
 INSERT INTO public.health_centers(name, barangay, contact_number, created_by)
 VALUES (btrim(p_name), btrim(p_barangay), nullif(btrim(p_contact_number), ''), auth.uid())
 RETURNING id INTO v_id;
 RETURN v_id;
END;
$$;

CREATE FUNCTION public.set_health_center_status(p_center_id uuid, p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT medsync_private.is_system_admin() THEN
   RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
 END IF;
 IF p_status IS NULL OR p_status NOT IN ('active','inactive') THEN
   RAISE EXCEPTION 'Invalid center status' USING ERRCODE = '22023';
 END IF;
 UPDATE public.health_centers SET status = p_status WHERE id = p_center_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Center not found' USING ERRCODE = 'P0002'; END IF;
END;
$$;

-- Admin may assign manager/staff; center manager may assign or suspend staff only.
-- Re-activating an existing membership requires the same authority as assigning its target role.
CREATE FUNCTION public.set_center_membership(p_center_id uuid, p_user_id uuid, p_role text, p_status text DEFAULT 'active')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; v_existing_role text; v_admin boolean;
BEGIN
 v_admin := medsync_private.is_system_admin();
 IF NOT v_admin AND NOT medsync_private.has_center_role(p_center_id, 'manager') THEN
   RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
 END IF;
 IF p_role IS NULL OR p_role NOT IN ('manager','staff') OR p_status IS NULL OR p_status NOT IN ('active','suspended') THEN
   RAISE EXCEPTION 'Invalid membership role or status' USING ERRCODE = '22023';
 END IF;
 -- Serialize assignments for the same center; also block assignments to inactive centers.
 PERFORM 1 FROM public.health_centers WHERE id = p_center_id AND status = 'active' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active center not found' USING ERRCODE = 'P0002'; END IF;
 IF NOT v_admin AND NOT medsync_private.has_center_role(p_center_id, 'manager') THEN
   RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
 END IF;
 PERFORM 1 FROM public.profiles WHERE user_id = p_user_id AND account_status = 'active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Active user profile not found' USING ERRCODE = 'P0002'; END IF;
 SELECT role INTO v_existing_role FROM public.center_memberships
 WHERE center_id = p_center_id AND user_id = p_user_id FOR UPDATE;
 IF NOT v_admin AND (p_role <> 'staff' OR (v_existing_role IS NOT NULL AND v_existing_role <> 'staff')) THEN
   RAISE EXCEPTION 'Only administrators may manage manager memberships' USING ERRCODE = '42501';
 END IF;
 INSERT INTO public.center_memberships(user_id, center_id, role, status, assigned_by)
 VALUES (p_user_id, p_center_id, p_role, p_status, auth.uid())
 ON CONFLICT (user_id, center_id) DO UPDATE
 SET role = EXCLUDED.role, status = EXCLUDED.status, assigned_by = EXCLUDED.assigned_by
 RETURNING id INTO v_id;
 RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.update_my_profile(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_health_center(text,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_health_center_status(uuid,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_center_membership(uuid,uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_my_profile(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_health_center(text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_health_center_status(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_center_membership(uuid,uuid,text,text) TO authenticated;

COMMIT;
