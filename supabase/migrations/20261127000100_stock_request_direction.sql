-- Make redistribution requests originate at the center that needs stock.
BEGIN;

DROP POLICY profiles_read_center_manager ON public.profiles;
CREATE POLICY profiles_read_center_manager ON public.profiles FOR SELECT TO authenticated
USING (
  (SELECT medsync_private.is_system_admin())
  OR (account_status = 'active' AND medsync_private.has_any_center_role(ARRAY['manager']))
);

CREATE FUNCTION public.list_redistribution_stock(p_center_id uuid)
RETURNS TABLE(batch_id uuid, quantity integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT (
    medsync_private.is_system_admin()
    OR medsync_private.has_center_role(p_center_id, 'manager')
    OR medsync_private.has_center_role(p_center_id, 'staff')
    OR medsync_private.has_any_center_role(ARRAY['manager','staff'])
  ) THEN
    RAISE EXCEPTION 'Not authorized to view redistribution availability' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT s.batch_id, s.quantity
    FROM public.inventory_stocks s
    JOIN public.medicine_batches b ON b.id = s.batch_id
    JOIN public.health_centers c ON c.id = s.center_id
    WHERE s.center_id = p_center_id AND s.quantity > 0
      AND b.status = 'active' AND b.expiration_date > current_date AND c.status = 'active';
END;
$$;
REVOKE ALL ON FUNCTION public.list_redistribution_stock(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_redistribution_stock(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_redistribution_request(p_source_center_id uuid, p_destination_center_id uuid, p_note text, p_items jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_request_id uuid; v_item jsonb; v_batch_id uuid; v_quantity integer;
BEGIN
  IF NOT (
    medsync_private.is_system_admin()
    OR medsync_private.has_center_role(p_destination_center_id, 'manager')
    OR medsync_private.has_center_role(p_destination_center_id, 'staff')
  ) THEN
    RAISE EXCEPTION 'Not authorized for the requesting health center' USING ERRCODE = '42501';
  END IF;
  IF p_source_center_id = p_destination_center_id OR NOT EXISTS (
    SELECT 1 FROM public.health_centers WHERE id = p_source_center_id AND status = 'active'
  ) THEN RAISE EXCEPTION 'Choose a different active source center' USING ERRCODE = '22023'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one medicine batch is required' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.redistribution_requests(source_center_id, destination_center_id, requester_user_id, note)
    VALUES (p_source_center_id, p_destination_center_id, auth.uid(), nullif(btrim(p_note), '')) RETURNING id INTO v_request_id;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_batch_id := (v_item->>'batch_id')::uuid;
    v_quantity := (v_item->>'quantity')::integer;
    IF v_quantity IS NULL OR v_quantity <= 0 OR NOT EXISTS (
      SELECT 1 FROM public.inventory_stocks s JOIN public.medicine_batches b ON b.id = s.batch_id
      WHERE s.center_id = p_source_center_id AND s.batch_id = v_batch_id AND s.quantity >= v_quantity
        AND b.status = 'active' AND b.expiration_date > current_date
    ) THEN RAISE EXCEPTION 'A selected batch has insufficient available stock' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.redistribution_items(request_id, batch_id, quantity) VALUES (v_request_id, v_batch_id, v_quantity);
  END LOOP;
  RETURN v_request_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.transition_redistribution_request(p_request_id uuid, p_action text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_request public.redistribution_requests%ROWTYPE; v_item record; v_quantity integer;
BEGIN
  SELECT * INTO v_request FROM public.redistribution_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Redistribution request not found' USING ERRCODE = 'P0002'; END IF;
  IF p_action IN ('approve','reject') THEN
    IF NOT (medsync_private.is_system_admin() OR medsync_private.has_center_role(v_request.source_center_id, 'manager')) THEN
      RAISE EXCEPTION 'Only the source center manager can review this request' USING ERRCODE = '42501';
    END IF;
    IF v_request.status <> 'pending' THEN RAISE EXCEPTION 'Only pending requests can be reviewed' USING ERRCODE = '22023'; END IF;
    UPDATE public.redistribution_requests SET status = CASE p_action WHEN 'approve' THEN 'approved' ELSE 'rejected' END, reviewed_by = auth.uid(), reviewed_at = now() WHERE id = p_request_id;
  ELSIF p_action = 'cancel' THEN
    IF NOT (medsync_private.is_system_admin() OR v_request.requester_user_id = auth.uid() OR medsync_private.has_center_role(v_request.destination_center_id, 'manager')) THEN
      RAISE EXCEPTION 'Not authorized to cancel this request' USING ERRCODE = '42501';
    END IF;
    IF v_request.status <> 'pending' THEN RAISE EXCEPTION 'Only pending requests can be cancelled' USING ERRCODE = '22023'; END IF;
    UPDATE public.redistribution_requests SET status = 'cancelled' WHERE id = p_request_id;
  ELSIF p_action = 'fulfill' THEN
    IF NOT (medsync_private.is_system_admin() OR medsync_private.has_center_role(v_request.source_center_id, 'manager') OR medsync_private.has_center_role(v_request.source_center_id, 'staff')) THEN
      RAISE EXCEPTION 'Not authorized to send this redistribution' USING ERRCODE = '42501';
    END IF;
    IF v_request.status <> 'approved' THEN RAISE EXCEPTION 'Only approved requests can be fulfilled' USING ERRCODE = '22023'; END IF;
    FOR v_item IN SELECT batch_id, quantity FROM public.redistribution_items WHERE request_id = p_request_id ORDER BY batch_id LOOP
      IF NOT EXISTS (SELECT 1 FROM public.medicine_batches WHERE id = v_item.batch_id AND status = 'active' AND expiration_date > current_date) THEN
        RAISE EXCEPTION 'An expired or inactive batch cannot be transferred' USING ERRCODE = '22023';
      END IF;
      SELECT quantity INTO v_quantity FROM public.inventory_stocks WHERE center_id = v_request.source_center_id AND batch_id = v_item.batch_id FOR UPDATE;
      IF v_quantity IS NULL OR v_quantity < v_item.quantity THEN RAISE EXCEPTION 'Source stock is no longer sufficient to fulfill this request' USING ERRCODE = '22023'; END IF;
      UPDATE public.inventory_stocks SET quantity = quantity - v_item.quantity WHERE center_id = v_request.source_center_id AND batch_id = v_item.batch_id;
      INSERT INTO public.inventory_stocks(center_id, batch_id, quantity) VALUES (v_request.destination_center_id, v_item.batch_id, v_item.quantity)
        ON CONFLICT (center_id, batch_id) DO UPDATE SET quantity = public.inventory_stocks.quantity + EXCLUDED.quantity;
      INSERT INTO public.stock_transactions(center_id, batch_id, transaction_type, quantity, note, redistribution_request_id, created_by)
        VALUES (v_request.source_center_id, v_item.batch_id, 'transfer_out', v_item.quantity, 'Redistribution fulfilled', p_request_id, auth.uid()),
               (v_request.destination_center_id, v_item.batch_id, 'transfer_in', v_item.quantity, 'Redistribution received', p_request_id, auth.uid());
    END LOOP;
    UPDATE public.redistribution_requests SET status = 'fulfilled', reviewed_by = auth.uid(), reviewed_at = now() WHERE id = p_request_id;
  ELSE
    RAISE EXCEPTION 'Invalid redistribution action' USING ERRCODE = '22023';
  END IF;
END;
$$;

COMMIT;
