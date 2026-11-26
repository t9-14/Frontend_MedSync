CREATE FUNCTION public.admin_update_profile_name(p_user_id uuid, p_full_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT medsync_private.is_system_admin() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_full_name IS NULL OR char_length(btrim(p_full_name)) NOT BETWEEN 1 AND 150 THEN
    RAISE EXCEPTION 'Full name must be 1 to 150 characters' USING ERRCODE = '22023';
  END IF;
  UPDATE public.profiles SET full_name = btrim(p_full_name) WHERE user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profile not found' USING ERRCODE = 'P0002'; END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_profile_name(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_profile_name(uuid,text) TO authenticated;
